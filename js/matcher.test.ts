import assert from "node:assert/strict"
import { test } from "node:test"
import { Worker as Thread } from "node:worker_threads"
import { random } from "../bench/corpus.ts"
import { createMatcher, type Options } from "./index.ts"
import { fold as foldForeign } from "./text.ts"

const fold = (text: string) => foldForeign(text).toLowerCase().replace(/[^a-z ]/g, "")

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

test("the score is 1 if a field is the same as the query, and only then", async () => {
	const score = async (item: string, query: string) => (await createMatcher([item])).search(query)[0]?.score ?? 0
	for (const text of ["creep", "AC/DC", "Go Go Go", "Simon & Garfunkel", "!!!", "宇多田ヒカル", "a b c d e f g h i j k l m n o p"]) {
		assert.equal(await score(text, text), 1, text)
	}
	assert.equal(await score("Beyoncé", "BEYONCE"), 1)
	for (const [item, query] of [
		["creeps", "creep"], ["creep", "crep"], ["creep live", "creep"], ["creep", "creep live"], ["Bang Bang Bang Bang", "bang bang"],
		["Bang Bang", "bang bang bang"], ["b a", "a b"], ["a b c d e f g h i j k l m n o p", "a b c d e f g h i j k l m n o p q"],
	] as const) {
		const less = await score(item, query)
		assert.ok(less > 0.2 && less < 0.97, `${query} in ${item}: ${less}`)
	}
	const matcher = await createMatcher(songs, { ...options, threshold: 1 })
	assert.deepEqual(matcher.search("creep").map(match => match.index), [2, 1])
	assert.deepEqual(matcher.search("cree"), [])
	const weighted = await createMatcher(songs, { keys: [{ key: "name", weight: 0.6 }] })
	assert.ok(Math.abs(weighted.search("creep")[0]!.score - 0.6) < 0.001)
})

test("the same text is found however long it is", async () => {
	const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i % 7}x${i}`)
	const texts = [
		words(16).join(" "), words(17).join(" "), words(40).join(" and "), words(3000).join(" "), "x".repeat(64), "x".repeat(65), "x".repeat(119),
		"x".repeat(120), "x".repeat(121), "x".repeat(5000), "宇".repeat(64), "宇".repeat(65), "宇".repeat(300), "& and ".repeat(20),
	]
	// With what is almost the same.
	const items = texts.flatMap(text => [text, `${text}y`, text.slice(0, -1), `y ${text}`, `${text} y`])
	const matcher = await createMatcher(items, { limit: Infinity })
	const normal = (text: string) => text.trim().replaceAll("&", "and").replace(/ +/g, " ")
	for (const item of items) {
		const matches = matcher.search(item)
		const same = items.flatMap((other, i) => normal(other) === normal(item) ? [i] : [])
		assert.deepEqual(matches.filter(match => match.score === 1).map(match => match.index).sort((a, b) => a - b), same, item.slice(0, 80))
		assert.ok(same.includes(matches[0]!.index))
	}
	// More than any text of the list, but the start of it is one.
	assert.ok(matcher.search(`${words(3000).join(" ")} ${"more ".repeat(5000)}`).every(match => match.score < 1))
})

test("the weight of a field is the score of the same text", async () => {
	for (const weight of [0.2, 0.25, 1 / 3, 0.5, 0.6, 0.75, 0.999, 1]) {
		for (const threshold of [weight, 0.2]) {
			const matcher = await createMatcher(["creep"], { keys: [{ key: "", weight }], threshold })
			const [match] = matcher.search("creep")
			assert.ok(match && Math.abs(match.score - weight) < 1e-6, `${weight}: ${match?.score}`)
			if (weight !== 1 / 3) assert.equal(match.score, weight)
		}
	}
	for (const weight of [-1, 1.1, NaN]) await assert.rejects(createMatcher(["a"], { keys: [{ key: "", weight }] }), RangeError)
})

test("a limit does not change what is best", async () => {
	const rand = random(7)
	const words = ["a", "a", "the", "the", "me", "them", "love", "lover", "clover", "low", "slowly", "x", "axe", "&"]
	const some = (most: number) => Array.from({ length: 1 + Math.floor(rand() * most) }, () => words[Math.floor(rand() * words.length)]).join(" ")
	const items = Array.from({ length: 8000 }, () => ({ a: some(4), b: some(6) }))
	const options: Options<(typeof items)[number]> = { keys: [{ key: "a", weight: 0.8 }, "b"], threshold: 0.3 }
	const all = await createMatcher(items, { ...options, limit: Infinity })
	const few = await createMatcher(items, { ...options, limit: 5 })
	for (let i = 0; i < 40; i++) {
		const query = some(4)
		assert.deepEqual(few.search(query), all.search(query).slice(0, 5), query)
	}
})

test("what is least different can fill up the results", async () => {
	const genres = ["rock", "indie rock", "hip hop", "death metal", "jazz", "electronic", "folk", "ambient", "", "techno"]
	const plain = await createMatcher(genres, { limit: 8 })
	const filled = await createMatcher(genres, { limit: 8, fill: true })
	const all = await createMatcher(genres, { limit: Infinity, fill: true })
	for (const query of ["rokc", "metal", "elektro", "radiohead", "hip hop", "zzqqxxjj", "x", "宇多田", "!!"]) {
		const matches = plain.search(query)
		const more = filled.search(query)
		// Matches are the same, and first. The rest can be told by the score.
		assert.deepEqual(more.slice(0, matches.length), matches, query)
		assert.equal(more.length, 8)
		assert.ok(more.slice(matches.length).every(match => match.score < 0.2))
		assert.deepEqual(all.search(query).map(match => match.index).sort((a, b) => a - b), genres.map((_, i) => i))
		// It leaves nothing behind for the next search.
		assert.deepEqual(filled.search("rokc"), (await createMatcher(genres, { limit: 8, fill: true })).search("rokc"))
	}
	assert.equal(genres[filled.search("mettle")[0]!.index], "death metal")
	assert.equal(genres[filled.search("qqqjaqqq")[0]!.index], "jazz")
	// Nothing was asked for.
	assert.deepEqual(filled.search(""), [])
	assert.deepEqual(filled.search("  "), [])
	assert.deepEqual((await createMatcher([], { fill: true })).search("a"), [])
	assert.equal((await createMatcher(["a", "b"], { fill: true, threshold: 0 })).search("a").length, 2)
})

test("each word of a query needs one of its own", async () => {
	for (const [query, ...items] of [
		["go go go", "Go Go", "Go", "Go Go Go", "Go Go Go Go"], ["la la land", "La Land", "Land", "La La Land"],
		["run run run", "Run Run", "Run Rufus Run", "Run Run Run"], ["bang bang", "Bang", "Bang Bang Bang Bang", "Bang Bang"],
		["new york new york", "New York", "York New", "New York, New York"],
	]) {
		assert.equal((await createMatcher(items)).search(query!)[0]!.index, items.findIndex(item => fold(item) === query), query)
	}
	// Those can also be in other fields.
	const items = [["Aces High", "Iron Maiden", "Powerslave"], ["Iron Maiden", "Iron Maiden", "Iron Maiden"], ["Prowler", "Iron Maiden", "Iron Maiden"]]
	const keys = [1, 0.9, 0.7].map((weight, i) => ({ key: (item: string[]) => item[i], weight }))
	const matcher = await createMatcher(items, { keys })
	assert.deepEqual(matcher.search("iron maiden iron maiden").map(match => match.index), [1, 2, 0])
})

test("searches do not depend on earlier ones", async () => {
	const long = "x".repeat(116)
	const pieces = [
		"alpha", "beta", "a", "&", "゠", "﹘", "\u0e5a", "ⅷ", "①", "\ue000", "💿", " ", " ", "-", "'", "´", "$", "!", "\x1d", "\x1f", "\0", "\ud800", "é",
		"宇多田", "ﷺ", long, `${long}y`,
	]
	const rand = random(4)
	const text = (most: number) => Array.from({ length: 1 + rand() * most }, () => pieces[Math.floor(rand() * pieces.length)]).join("")
	const items = Array.from({ length: 300 }, () => text(6))
	const used = await createMatcher(items)
	for (let i = 0; i < 300; i++) {
		const query = text(i % 2 ? 4 : 30)
		assert.deepEqual(used.search(query), (await createMatcher(items)).search(query), JSON.stringify(query))
	}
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

test("values are separate even with missing or empty fields", async () => {
	const items = [{ a: ["", "one", "", "two"] }, { b: "one two" }, { a: ["one two"] }]
	const matcher = await createMatcher(items, { keys: ["a", { key: "b", weight: 0.6 }], threshold: 1 })
	assert.deepEqual(matcher.search("one two"), [{ index: 2, score: 1 }])
	assert.deepEqual(matcher.search("two"), [{ index: 0, score: 1 }])
})

test("more different words than there is room for at first", async () => {
	const pairs = Array.from({ length: 3000 }, (_, i) => `x${i} y${i}`)
	const retried = await createMatcher(pairs)
	assert.equal(retried.search("x2999 y2999")[0]!.index, 2999)
})

test("word numbers that take two entries", async () => {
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

test("an answer that comes after a newer search is not used", async () => {
	const sent: { type: string, id: number, search: number }[] = []
	let worker: { onmessage?: (event: { data: unknown }) => void } = {}
	Object.assign(globalThis, {
		Worker: class {
			onmessage?: (event: { data: unknown }) => void
			constructor() { worker = this }
			postMessage(data: (typeof sent)[number]) { sent.push(data) }
			terminate() {}
		},
	})
	const { createWorkerMatcher } = await import("./client.ts")
	const matcher = createWorkerMatcher(["alpha", "beta"])
	const older = matcher.search("a")
	const newer = matcher.search("al")
	const [first, second] = sent.filter(message => message.type === "search")
	const answer = (to: typeof first, index: number) => worker.onmessage!({ data: { ...to, matches: [{ index, score: 1 }] } })
	answer(first, 1)
	answer(second, 0)
	assert.equal(await older, undefined)
	assert.equal((await newer)?.[0]?.index, 0)
	matcher.close()
})

test("a worker that fails", async () => {
	const workers: { onerror?: (event: { message: string }) => void, onmessage?: (event: { data: unknown }) => void, sent: any[], done?: boolean }[] = []
	Object.assign(globalThis, {
		Worker: class {
			sent: unknown[] = []
			done = false
			constructor() { workers.push(this) }
			postMessage(data: unknown) { this.sent.push(data) }
			terminate() { this.done = true }
		},
	})
	const { createWorkerMatcher } = await import("./client.ts")
	const [a, b] = [createWorkerMatcher(["alpha"]), createWorkerMatcher(["beta"])]
	const waiting = a.search("al")
	workers[0]!.onerror!({ message: "no such file" })
	await assert.rejects(waiting, /no such file/)
	await assert.rejects(a.search("alp"), /no such file/)
	await assert.rejects(b.search("be"), /no such file/)
	assert.equal(workers[0]!.done, true)

	const c = createWorkerMatcher(["gamma"])
	assert.equal(workers.length, 2)
	// Closing what failed leaves the new worker alone.
	a.close()
	b.close()
	assert.equal(await a.search("al"), undefined)
	const found = c.search("ga")
	const { id, search } = workers[1]!.sent.at(-1)
	workers[1]!.onmessage!({ data: { id, search, matches: [{ index: 0, score: 1 }] } })
	assert.equal((await found)?.[0]?.index, 0)
	assert.equal(workers[1]!.done, false)
	c.close()
	assert.equal(workers[1]!.done, true)
})

test("a search that fails in the worker", async () => {
	const answers: any[] = []
	let wake = () => {}
	const self = { postMessage(data: unknown) { answers.push(data); wake() }, onmessage: (_: { data: unknown }) => {} }
	Object.assign(globalThis, { self })
	await import("./worker.ts")
	const { extract } = await import("./text.ts")
	const ask = (data: object) => new Promise<any>(resolve => {
		wake = () => resolve(answers.at(-1))
		self.onmessage({ data })
	})
	self.onmessage({ data: { type: "list", id: 1, source: extract(songs, options) } })
	assert.equal((await ask({ type: "search", id: 1, search: 1, query: "creep" })).matches[0].index, 2)

	// Each word of a query needs some memory the first time. These need more than there is.
	const { grow } = WebAssembly.Memory.prototype
	const query = "one two three four five six seven eight nine ten eleven twelve radiohead creep"
	const big = extract(Array.from({ length: 20000 }, (_, i) => `radiohead creep ${i}`), {})
	self.onmessage({ data: { type: "list", id: 2, source: big } })
	assert.equal((await ask({ type: "search", id: 2, search: 1, query: "creep 7" })).matches[0].index, 7)
	WebAssembly.Memory.prototype.grow = () => { throw new RangeError("out of memory") }
	try {
		for (const search of [2, 3]) {
			const failed = await ask({ type: "search", id: 2, search, query })
			assert.equal(failed.search, search)
			assert.match(failed.error, /out of memory/)
		}
	} finally {
		WebAssembly.Memory.prototype.grow = grow
	}
	// With memory again, everything is as if nothing had happened.
	const fresh = await createMatcher(Array.from({ length: 20000 }, (_, i) => `radiohead creep ${i}`))
	assert.deepEqual((await ask({ type: "search", id: 2, search: 4, query })).matches, fresh.search(query))
})

test("memory that there was not enough of is not counted", async () => {
	const items = Array.from({ length: 20000 }, (_, i) => `radiohead creep ${i}`)
	const query = "one two three four five six seven eight nine ten eleven twelve radiohead creep"
	const [matcher, fresh] = [await createMatcher(items), await createMatcher(items)]
	const { grow } = WebAssembly.Memory.prototype
	WebAssembly.Memory.prototype.grow = () => { throw new RangeError("out of memory") }
	try {
		for (let i = 0; i < 5; i++) assert.throws(() => matcher.search(query), /out of memory/)
	} finally {
		WebAssembly.Memory.prototype.grow = grow
	}
	assert.deepEqual(matcher.search(query), fresh.search(query))
	assert.equal(matcher.size, fresh.size)
})

test("a search after the engine failed", async () => {
	const items = Array.from({ length: 200 }, (_, i) => `radiohead creep ${i}`)
	const fresh = await createMatcher(items)
	const { Instance } = WebAssembly
	const instances: WebAssembly.Instance[] = []
	WebAssembly.Instance = class extends Instance {
		constructor(...args: ConstructorParameters<typeof Instance>) {
			super(...args)
			instances.push(this)
		}
	}
	try {
		const matcher = await createMatcher(items)
		for (const query of ["radiohed 7", "creep 12"]) {
			// Nothing is known to make the engine fail, except for an address outside of its memory.
			const { bh_count_words } = instances.at(-1)!.exports as Record<string, (...args: number[]) => number>
			assert.throws(() => bh_count_words!(0xffffff00, 100), WebAssembly.RuntimeError)
			assert.throws(() => matcher.search(query), WebAssembly.RuntimeError)
			assert.deepEqual(matcher.search(query), fresh.search(query))
			assert.equal(matcher.size, fresh.size)
		}
	} finally {
		WebAssembly.Instance = Instance
	}
})

test("what does not count in a query can be of any length", async () => {
	const long = Array.from({ length: 400 }, (_, i) => `ab${i}`).join(" ")
	const amps = "a&b".repeat(900)
	const items = [long, amps, "x".repeat(2399), "+ -", "creep"]
	const matcher = await createMatcher(items)
	for (const [i, item] of items.entries()) {
		for (const query of [item, `${item} `, ` ${item}`, " ".repeat(5000) + item, `${item}${" -".repeat(9000)} `, item.replaceAll(" ", "  ,  ")]) {
			// Where there is nothing but punctuation, it does count.
			if (item === "+ -" && /- -|,/.test(query)) continue
			const [first] = matcher.search(query)
			assert.deepEqual([first?.index, first?.score], [i, 1], `${i}: ${query.length} characters`)
		}
		assert.ok(!matcher.search(`${item}${" ".repeat(5000)}more`).some(match => match.score === 1))
	}
})

test("filling up tells a word from one that it is the start of", async () => {
	// `slowly` matches two words of the query, as `slow` is not the same word again. Together those count more than the third.
	const matcher = await createMatcher(["zebrafish", "slowly"], { threshold: 1, fill: true })
	assert.deepEqual(matcher.search("slowly slow zebrafish").map(match => match.index), [1, 0])
})
