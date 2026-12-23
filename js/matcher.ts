import engine from "./engine.ts"
import { fold, type Source } from "./text.ts"

export type Match = {
	/** The place of the item in the list. */
	index: number
	/** From 0 to 1. */
	score: number
}

type Exports = {
	memory: WebAssembly.Memory
	bh_build(...slices: number[]): number
	bh_search(...slices: number[]): number
}

// As in the engine.
const MAX_TOKENS = 16
const TOKEN_BYTES = 128
const TOKEN_JOINS = 64 * 3
const PERFECT = 38224

const PAGE = 65536
/** Enough for 16 long words. */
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

	/** Where the next part starts. */
	get end(): number {
		return this.#end
	}

	get size(): number {
		return this.exports.memory.buffer.byteLength
	}

	/** The address of zeroed memory for a number of bytes, right after what was taken before. */
	take(bytes: number): number {
		const at = this.#end
		this.#end += Math.max(0, Math.ceil(bytes / 8) * 8)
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
type Index = [part: Slice, size: number][]

function build(work: Memory, { parts, count }: Source): Index {
	const source = work.take(0)
	let bytes = 0
	for (const part of parts) {
		const folded = fold(part)
		// A unit of UTF-16 takes at most three bytes in UTF-8. What is left over is used by the next part.
		work.take(folded.length * 3 - (work.end - source - bytes))
		bytes += encoder.encodeInto(folded, work.bytes(source + bytes, folded.length * 3)).written
	}

	const built = slice(work, 4, 4)
	// Most lists have few different words. If this one has more, it needs another try with more room.
	let slots = 4096
	while (slots < bytes / 32) slots *= 2
	for (;; slots *= 2) {
		const words = slots / 4 * 3
		const text = slice(work, words * 10)
		const sizes = slice(work, words)
		const letters = slice(work, words, 4)
		const records = slice(work, Math.ceil(bytes / 2) + count * 2 + words, 2)
		const table = slice(work, slots, 4)
		const starts = slice(work, words, 4)
		if (work.exports.bh_build(source, bytes, ...text, ...sizes, ...letters, ...records, ...table, ...starts, ...built)) {
			const [words, textBytes, entries] = new Uint32Array(work.exports.memory.buffer, ...built)
			return [[[text[0], textBytes!], 1], [[sizes[0], words!], 1], [[letters[0], words!], 4], [[records[0], entries!], 2]]
		}
	}
}

/** Searches a list, without keeping it. */
export class Matcher {
	#memory: Memory
	/** Everything that does not change between searches, in the order of the engine's parameters. */
	#fixed: number[]
	#words: number
	#query: number
	/** What the engine remembers of the last search. */
	#state: number[]
	#best: Slice
	/** Last in memory, to have it grow with the number of words in a query. */
	#grades: number
	#room = 0
	#threshold: number

	constructor(module: WebAssembly.Module, source: Source) {
		const work = new Memory(module)
		const index = build(work, source)
		// Building takes more memory than searching, and memory cannot be given back, so only the result moves to a new one.
		const memory = this.#memory = new Memory(module)
		const parts = index.map(([[at, length], size]) => {
			const part = slice(memory, length, size)
			memory.bytes(part[0], length * size).set(work.bytes(at, length * size))
			return part
		})
		const weights = slice(memory, source.weights.length)
		memory.bytes(...weights).set(source.weights.map(weight => Math.round(Math.min(Math.max(weight, 0), 1) * 255)))
		this.#fixed = [...parts, weights].flat()
		this.#words = parts[1]![1]
		this.#query = memory.take(QUERY_BYTES)
		this.#state = [...slice(memory, MAX_TOKENS * TOKEN_BYTES), ...slice(memory, MAX_TOKENS * TOKEN_JOINS, 8)]
		this.#best = slice(memory, source.limit, 8)
		this.#grades = memory.take(0)
		this.#threshold = Math.ceil(Math.max(source.threshold, 0) * PERFECT)
	}

	/** How much memory this uses, in bytes. */
	get size(): number {
		return this.#memory.size
	}

	/** The best matches, the best first. */
	search(query: string): Match[] {
		const folded = fold(query)
		// At least as many as the engine will find: punctuation can separate words, and `&` is one.
		const tokens = Math.min(folded.split(/[^\p{L}\p{N}]+/u).length + folded.split("&").length - 1, MAX_TOKENS)
		if (tokens > this.#room) {
			this.#memory.take((tokens - this.#room) * this.#words * 2)
			this.#room = tokens
		}
		const { written } = encoder.encodeInto(folded, this.#memory.bytes(this.#query, QUERY_BYTES))
		const found = this.#memory.exports.bh_search(
			...this.#fixed, this.#query, written, this.#threshold, ...this.#state, this.#grades, this.#room * this.#words, ...this.#best,
		)
		// Each result is a number of 64 bits, with the place in the low half and the score in the high one.
		const best = new Uint32Array(this.#memory.exports.memory.buffer, this.#best[0], found * 2)
		const matches: Match[] = []
		for (let i = 0; i < best.length; i += 2) {
			matches.push({ index: best[i]!, score: Math.min(best[i + 1]! / PERFECT, 1) })
		}
		return matches
	}
}
