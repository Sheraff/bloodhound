import engine from "./engine.ts"
import { fold, foldQuery, PERFECT, type Source } from "./text.ts"

export type Match = {
	/** The place of the item in the list. */
	index: number
	/** From 0 to 1. */
	score: number
}

type Exports = {
	memory: WebAssembly.Memory
	bh_build(...slices: number[]): number
	bh_count_words(...query: Slice): number
	bh_search(...slices: number[]): number
}

// As in the engine.
const MAX_TOKENS = 16
const TOKEN_BYTES = 128
const TOKEN_JOINS = 64 * 3
/** Words come in blocks. */
const BLOCK = 16

const PAGE = 65536
/** Enough for 16 long words, which is all that counts if it is not the same as something in the list. */
const QUERY_BYTES = 2048

const encoder = new TextEncoder()

let compiled: Promise<WebAssembly.Module> | undefined

/** The engine, which is compiled only once. */
export function compile(): Promise<WebAssembly.Module> {
	return compiled ??= WebAssembly.compile(Uint8Array.from(atob(engine), c => c.charCodeAt(0)))
}

/** The memory of an instance, from which parts can be taken but not given back. */
class Memory {
	readonly exports: Exports
	#end: number

	constructor(module: WebAssembly.Module) {
		this.exports = new WebAssembly.Instance(module).exports as Exports
		this.#end = this.size
	}

	get size(): number {
		return this.exports.memory.buffer.byteLength
	}

	/** The address of zeroed memory for a number of bytes, right after what was taken before. */
	take(bytes: number): number {
		const at = this.#end
		this.#end += Math.ceil(bytes / 8) * 8
		const missing = this.#end - this.size
		if (missing > 0) this.exports.memory.grow(Math.ceil(missing / PAGE))
		return at
	}

	/** Valid until memory is taken again. */
	bytes(at: number, length: number): Uint8Array<ArrayBuffer> {
		return new Uint8Array(this.exports.memory.buffer as ArrayBuffer, at, length)
	}
}

/** An address and a number of elements: how the engine gets its slices. */
type Slice = readonly [at: number, length: number]

/** Memory for a number of elements of a size in bytes. */
const slice = (memory: Memory, length: number, size = 1): Slice => [memory.take(length * size), length]

/** The parts of an index, with the size of their elements. */
type Index = { parts: [part: Slice, size: number][], longest: number, longestBytes: number }

/**
 * Makes an index in memory that is only for this, a part of the text at a time. Nothing is returned if there is not enough room:
 * for the words, of which there can be three quarters of `slots`, or for the text of a part.
 */
function build(work: Memory, parts: string[], slots: number, room: number): Index | undefined {
	const words = slots / 4 * 3
	const source = work.take(room)
	const done = slice(work, 5, 4)
	const text = slice(work, words * 10)
	const sizes = slice(work, words)
	const letters = slice(work, words, 4)
	const table = slice(work, slots, 4)
	const starts = slice(work, words, 4)
	// Last in memory, to grow with each part.
	const records = work.take(0)
	let entries = 0
	for (const part of parts) {
		const folded = fold(part)
		const { read, written } = encoder.encodeInto(folded, work.bytes(source, room))
		if (read < folded.length) return
		const [, , used] = new Uint32Array(work.exports.memory.buffer, ...done)
		const missing = used! + written * 2 + 2 - entries
		if (missing > 0) {
			work.take(missing * 2)
			entries += missing
		}
		if (!work.exports.bh_build(source, written, ...done, ...text, ...sizes, ...letters, records, entries, ...table, ...starts)) return
	}
	const [count, textBytes, used, longest, longestBytes] = new Uint32Array(work.exports.memory.buffer, ...done)
	const padded = Math.ceil(count! / BLOCK) * BLOCK
	return {
		parts: [[[text[0], textBytes!], 1], [[sizes[0], padded], 1], [[letters[0], padded], 4], [[records, used!], 2]],
		longest: longest!,
		longestBytes: longestBytes!,
	}
}

/** Searches a list, without keeping it. */
export class Matcher {
	#memory: Memory
	/** Everything that does not change between searches, in the order of the engine's parameters. */
	#fixed: number[]
	#words: number
	#query: Slice
	/** What the engine remembers of the last search. */
	#state: number[]
	/** For the words of a query after the first ones. */
	#rest: Slice
	#best: Slice
	/** Last in memory, to have it grow with the number of words in a query. */
	#grades: number
	#room = 0
	#threshold: number

	constructor(module: WebAssembly.Module, source: Source) {
		// Most lists have few different words. If this one has more, it needs another try with more room.
		let slots = 4096
		while (slots < source.parts.reduce((sum, part) => sum + part.length, 0) / 48) slots *= 2
		// UTF-8 takes at most three bytes for each unit of UTF-16. Very few characters become more than one when they are folded.
		let room = source.parts.reduce((most, part) => Math.max(most, part.length), 0) * 3
		let work = new Memory(module)
		let index = build(work, source.parts, slots, room)
		while (!index) {
			slots *= 2
			room *= 2
			work = new Memory(module)
			index = build(work, source.parts, slots, room)
		}
		// Building takes more memory than searching, and memory cannot be given back, so only the result moves to a new one.
		const memory = this.#memory = new Memory(module)
		const parts = index.parts.map(([[at, length], size]) => {
			const part = slice(memory, length, size)
			memory.bytes(part[0], length * size).set(work.bytes(at, length * size))
			return part
		})
		const weights = slice(memory, source.weights.length, 4)
		const boosts = slice(memory, source.boosts?.length ?? 0)
		if (source.boosts) memory.bytes(...boosts).set(source.boosts)
		new Uint32Array(memory.exports.memory.buffer, ...weights).set(source.weights)
		this.#fixed = [...parts, weights, boosts].flat()
		this.#words = parts[1]![1]
		// Any text of the list fits as a whole, to find out that it is the same.
		this.#query = slice(memory, Math.max(QUERY_BYTES, index.longestBytes))
		this.#state = [...slice(memory, MAX_TOKENS * TOKEN_BYTES), ...slice(memory, MAX_TOKENS * TOKEN_JOINS, 8)]
		this.#rest = slice(memory, Math.max(0, index.longest - MAX_TOKENS), 4)
		this.#best = slice(memory, source.limit, 8)
		this.#grades = memory.take(0)
		this.#threshold = source.threshold
	}

	/** How much memory this uses, in bytes. */
	get size(): number {
		return this.#memory.size
	}

	/** The best matches, the best first. */
	search(query: string): Match[] {
		const folded = foldQuery(query)
		const { read, written } = encoder.encodeInto(folded, this.#memory.bytes(...this.#query))
		const [at] = this.#query
		const words = this.#memory.exports.bh_count_words(at, written)
		if (words > this.#room) {
			this.#memory.take((words - this.#room) * this.#words * 2)
			this.#room = words
		}
		const found = this.#memory.exports.bh_search(
			...this.#fixed, at, written, read === folded.length ? 1 : 0, this.#threshold,
			...this.#state, this.#grades, this.#room * this.#words, ...this.#rest, ...this.#best,
		)
		// Each result is a number of 64 bits, with the place in the low half and the score in the high one.
		const best = new Uint32Array(this.#memory.exports.memory.buffer, this.#best[0], found * 2)
		const matches: Match[] = []
		for (let i = 0; i < best.length; i += 2) {
			matches.push({ index: best[i]!, score: best[i + 1]! / PERFECT })
		}
		return matches
	}
}
