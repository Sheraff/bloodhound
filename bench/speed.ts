// How long a search takes, and how much memory a list: node bench/speed.ts [ENGINE...]
//
// Each engine has a process and a core of its own.
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { loadCorpus } from "./corpus.ts"
import { engines } from "./engines.ts"
import { extract } from "../js/text.ts"

const QUERIES = ["creep", "radiohead creep", "bohemain rhapsody", "let me down slowly"]
const KEYS = ["name", "artists.name", "album.name"]
const [, script, ...args] = process.argv

if (args[0] === "--one") {
	const { tracks } = await loadCorpus()
	// Node does not count the memory of WebAssembly, so keep an eye on it.
	const instances: WebAssembly.Instance[] = []
	const Instance = WebAssembly.Instance
	WebAssembly.Instance = class extends Instance {
		constructor(...args: ConstructorParameters<typeof Instance>) {
			super(...args)
			instances.push(this)
		}
	}
	const wasm = (instance?: WebAssembly.Instance) => (instance?.exports.memory as WebAssembly.Memory | undefined)?.buffer.byteLength ?? 0
	const heap = () => {
		for (let i = 0; i < 3; i++) globalThis.gc!()
		const { heapUsed, external } = process.memoryUsage()
		return heapUsed + external
	}
	await engines[args[1]!]!(tracks.slice(0, 100), KEYS, 12)
	instances.length = 0
	const before = heap()
	let start = performance.now()
	const search = await engines[args[1]!]!(tracks, KEYS, 12)
	const build = performance.now() - start
	const kept = heap() - before
	// Memory of WebAssembly never shrinks, so this is the most that there was: what is kept, and what was only for preparing.
	const peak = instances.reduce((sum, instance) => sum + wasm(instance), 0)
	const times = QUERIES.map(query => {
		const each: number[] = []
		const from = performance.now()
		while (each.length < 3 || (each.length < 100 && performance.now() - from < 1000)) {
			// Something else in between, as some remember the last search.
			if (each.length) search("zq")
			start = performance.now()
			search(query)
			each.push(performance.now() - start)
		}
		return each.sort((a, b) => a - b)[each.length >> 1]!
	})
	const withoutText = heap()
	const { parts } = extract(tracks, { keys: KEYS })
	// Searching for something makes a string that was put together from others a real one.
	for (const part of parts) part.indexOf("\0")
	const text = parts.length && heap() - withoutText
	console.log(JSON.stringify({ build, peak, text, kept: kept + wasm(instances.at(-1)), times }))
} else {
	const names = args.length ? args : Object.keys(engines)
	const notes: string[] = []
	const rows = await Promise.all(names.map(async name => {
		const { stdout } = await promisify(execFile)(process.execPath, ["--expose-gc", script!, "--one", name])
		const { build, peak, text, kept, times } = JSON.parse(stdout) as Record<"build" | "peak" | "text" | "kept", number> & { times: number[] }
		const ms = (time: number) => `${time < 10 ? time.toFixed(1) : Math.round(time)} ms`
		const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`
		if (peak) notes.push(`While it prepares, ${name} has up to ${mb(peak)} of WebAssembly memory and ${mb(text)} of text.`)
		return `| ${[name, ...times.map(ms), ms(build), mb(kept)].join(" | ")} |`
	}))
	console.log(`| | ${QUERIES.join(" | ")} | to prepare | memory after that |\n|---|${"---|".repeat(QUERIES.length + 2)}\n${rows.join("\n")}\n\n${notes.join("\n")}`)
}
