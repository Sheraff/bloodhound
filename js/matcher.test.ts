import assert from "node:assert/strict"
import { test } from "node:test"
import { Worker as Thread } from "node:worker_threads"
import { createMatcher, type Options } from "./index.ts"

const songs = [
	{ name: "High and Dry", artists: [{ name: "Radiohead" }], album: { name: "The Bends" } },
	{ name: "Creep", artists: [{ name: "Stone Temple Pilots" }], album: { name: "Core" } },
	{ name: "Creep", artists: [{ name: "Radiohead" }], album: { name: "Pablo Honey" } },
	{ name: "Empire State of Mind", artists: [{ name: "JAY-Z" }, { name: "Alicia Keys" }], album: { name: "The Blueprint 3" } },
	{ name: "Jóga", artists: [{ name: "Björk" }], album: { name: "Homogenic" } },
	{ name: "First Love", artists: [{ name: "宇多田ヒカル" }], album: null },
	{ name: "Perfect", artists: [{ name: "Ed Sheeran" }], album: { name: "÷ (Deluxe)" } },
]
const options: Options<(typeof songs)[number]> = { keys: ["name", "artists.name", "album.name"] }

test("finds what was meant", async () => {
	const matcher = await createMatcher(songs, options)
	for (const [query, index] of [
		["radiohead creep", 2], ["Radiohaed crepe", 2], ["high n dry", 0], ["jay z", 3], ["jayz", 3], ["alicia", 3], ["empire of state", 3],
		["bjork", 4], ["BJÖRK", 4], ["joga", 4], ["ヒカル", 5], ["宇多田", 5], ["ed", 6], ["blueprint", 3], ["blue´print", 3],
	] as const) {
		assert.equal(matcher.search(query)[0]?.index, index, query)
	}
})

test("scores go down, from 1", async () => {
	const matcher = await createMatcher(songs, options)
	const scores = matcher.search("creep radiohead").map(match => match.score)
	assert.ok(scores.length > 1 && scores[0]! <= 1 && scores.at(-1)! >= 0.2)
	assert.deepEqual(scores, scores.toSorted((a, b) => b - a))
	assert.deepEqual(matcher.search("xyz"), [])
	assert.deepEqual(matcher.search(""), [])
	assert.deepEqual(matcher.search(" ♥ "), [])
})

test("weights", async () => {
	const items = [{ a: "blue", b: "green" }, { a: "green", b: "blue" }]
	const first = async (a: number, b: number) =>
		(await createMatcher(items, { keys: [{ key: "a", weight: a }, { key: "b", weight: b }] })).search("green")[0]!.index
	assert.equal(await first(1, 0.5), 1)
	assert.equal(await first(0.5, 1), 0)
})

test("keys can be functions, and items strings or numbers", async () => {
	const matcher = await createMatcher([{ x: 1 }, { x: 2 }], { keys: [item => [`item${item.x}`, "both"]] })
	assert.equal(matcher.search("item2")[0]!.index, 1)
	assert.equal(matcher.search("both").length, 2)
	assert.equal((await createMatcher(["one", "two\x1ethree", "four"])).search("four")[0]!.index, 2)
	assert.equal((await createMatcher(new Set([1984, 2001]))).search("2001")[0]!.index, 1)
})

test("limits", async () => {
	const items = Array.from({ length: 100 }, (_, i) => `song ${i}`)
	assert.equal((await createMatcher(items)).search("song").length, 12)
	assert.equal((await createMatcher(items, { limit: 3 })).search("song").length, 3)
	assert.equal((await createMatcher(items, { limit: Infinity })).search("song").length, 100)
	assert.equal((await createMatcher([])).search("song").length, 0)
	assert.equal((await createMatcher(["", " "])).search("song").length, 0)
	await assert.rejects(createMatcher(items, { limit: 0 }), RangeError)
	await assert.rejects(createMatcher(items, { keys: [] }), RangeError)
})

test("queries of any length and content", async () => {
	const matcher = await createMatcher(songs, options)
	matcher.search("word ".repeat(5000))
	matcher.search("x".repeat(5000))
	matcher.search("宇".repeat(5000))
	matcher.search("&".repeat(500))
	matcher.search("\x1d\x1e\x1f\0\ud800")
	assert.equal(matcher.search("radiohead creep")[0]!.index, 2)
})

test("more different words than there is room for at first", async () => {
	const items = Array.from({ length: 70000 }, (_, i) => `${i.toString(36)}q`)
	const matcher = await createMatcher(items)
	for (const index of [0, 61439, 61440, 65535, 69999]) assert.equal(matcher.search(items[index]!)[0]!.index, index)
})

test("in a worker", async t => {
	// Node has no web workers, but its own are close enough.
	const threads = new Set<Thread>()
	class FakeWorker {
		onmessage?: (event: { data: unknown }) => void
		#thread: Thread
		constructor(url: URL) {
			const code = `const { parentPort } = require("node:worker_threads")
				globalThis.self = globalThis
				globalThis.postMessage = data => parentPort.postMessage(data)
				const ready = import(${JSON.stringify(String(url).replace(/\.js$/, ".ts"))})
				parentPort.on("message", async data => { await ready; onmessage({ data }) })`
			this.#thread = new Thread(code, { eval: true })
			this.#thread.on("message", data => this.onmessage?.({ data }))
			threads.add(this.#thread)
		}
		postMessage(data: unknown) { this.#thread.postMessage(data) }
		terminate() { threads.delete(this.#thread); this.#thread.terminate() }
	}
	Object.assign(globalThis, { Worker: FakeWorker })
	const { createWorkerMatcher } = await import("./client.ts")
	const matcher = createWorkerMatcher(songs, options)
	const words = createWorkerMatcher(["alpha", "beta"])
	assert.equal(threads.size, 1)

	const typed = await Promise.all(["r", "ra", "radiohead creep"].map(query => matcher.search(query)))
	assert.deepEqual(typed.map(matches => matches?.[0]?.index), [undefined, undefined, 2])
	assert.equal(typed[0], undefined)
	assert.equal((await words.search("beta"))?.[0]?.index, 1)

	const unfinished = matcher.search("creep")
	matcher.close()
	assert.equal(await unfinished, undefined)
	assert.equal(await matcher.search("creep"), undefined)
	assert.equal((await words.search("alpha"))?.[0]?.index, 0)
	words.close()
	assert.equal(threads.size, 0)
})
