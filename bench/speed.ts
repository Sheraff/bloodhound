// How long a search takes, and how much memory a list: node bench/speed.ts [ENGINE...]
//
// Each engine has a process and a core of its own.
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { loadCorpus } from "./corpus.ts"
import { engines } from "./engines.ts"
import { createMatcher } from "../js/index.ts"

const QUERIES = ["creep", "radiohead creep", "bohemain rhapsody", "let me down slowly"]
const KEYS = ["name", "artists.name", "album.name"]
const [, script, ...args] = process.argv

if (args[0] === "--one") {
	const { tracks } = await loadCorpus()
	const memory = () => {
		for (let i = 0; i < 3; i++) globalThis.gc!()
		const { heapUsed, external } = process.memoryUsage()
		return heapUsed + external
	}
	await engines[args[1]!]!(tracks.slice(0, 100), KEYS, 12)
	const before = memory()
	let start = performance.now()
	const search = await engines[args[1]!]!(tracks, KEYS, 12)
	const build = performance.now() - start
	let used = memory() - before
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
	if (args[1] === "bloodhound") {
		// Node does not count the memory of WebAssembly.
		const matcher = await createMatcher(tracks, { keys: KEYS })
		for (const query of QUERIES) matcher.search(query)
		used = matcher.size
	}
	console.log(JSON.stringify({ build, used, times }))
} else {
	const names = args.length ? args : Object.keys(engines)
	const rows = await Promise.all(names.map(async name => {
		const { stdout } = await promisify(execFile)(process.execPath, ["--expose-gc", script!, "--one", name])
		const { build, used, times } = JSON.parse(stdout) as { build: number, used: number, times: number[] }
		const ms = (time: number) => `${time < 10 ? time.toFixed(1) : Math.round(time)} ms`
		return `| ${[name, ...times.map(ms), ms(build), `${(used / 1e6).toFixed(1)} MB`].join(" | ")} |`
	}))
	console.log(`| | ${QUERIES.join(" | ")} | to prepare | memory |\n|---|${"---|".repeat(QUERIES.length + 2)}\n${rows.join("\n")}`)
}
