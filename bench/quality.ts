// How often what was looked for is found: node bench/quality.ts [--seed N] [--each N] [--items N] [--misses] [ENGINE...]
//
// What other engines answer is kept in bench/data, until the queries or the code in bench change.
import { createHash } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { parseArgs } from "node:util"
import { isMainThread, parentPort, Worker } from "node:worker_threads"
import { loadCorpus } from "./corpus.ts"
import { engines } from "./engines.ts"
import { identity, makeQueries, NAME_KINDS, TRACK_KINDS, type Query } from "./queries.ts"

const LISTS = [
	{ name: "tracks", keys: ["name", "artists.name", "album.name"], kinds: TRACK_KINDS, size: 12 },
	{ name: "albums", keys: ["name", "artists.name"], kinds: NAME_KINDS, size: 12 },
	{ name: "artists", keys: ["name"], kinds: NAME_KINDS, size: 12 },
] as const

type Task = { id: number, list: number, engine: string, queries: Query[], items: number }

const load = async (list: number, items: number) => (await loadCorpus())[LISTS[list]!.name].slice(0, items)

if (!isMainThread) {
	const corpus = loadCorpus()
	const ready = new Map<string, (query: string) => number[]>()
	parentPort!.on("message", async ({ id, list, engine, queries, items }: Task) => {
		const all = (await corpus)[LISTS[list]!.name].slice(0, items)
		const key = `${engine} ${list}`
		if (!ready.has(key)) ready.set(key, await engines[engine]!(all, [...LISTS[list]!.keys], LISTS[list]!.size))
		// The rank of what was looked for, from 1, or 0.
		const ranks = queries.map(({ text, target }) => {
			const wanted = identity(all[target]!)
			return ready.get(key)!(text).findIndex(i => identity(all[i]!) === wanted) + 1
		})
		parentPort!.postMessage({ id, ranks })
	})
} else {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			seed: { type: "string", default: "1" }, each: { type: "string", default: "40" }, items: { type: "string", default: "10000" },
			misses: { type: "boolean" },
		},
	})
	const names = positionals.length ? positionals : Object.keys(engines)
	const items = Number(values.items)
	const code = ["corpus.ts", "queries.ts", "engines.ts", "legacy/index.ts", "legacy/lcs.ts", "legacy/damLev.ts", "../pnpm-lock.yaml"]
		.map(file => readFileSync(new URL(file, import.meta.url), "utf8")).join("\0")

	const queries = await Promise.all(LISTS.map(async ({ kinds }, list) =>
		makeQueries(await load(list, items), kinds, Number(values.each), Number(values.seed))))
	const tasks: Task[] = []
	const finish: ((ranks: number[]) => void)[] = []
	const answers = names.map(engine => queries.map(async (queries, list) => {
		const hash = createHash("sha256").update(JSON.stringify([code, engine, items, queries])).digest("hex").slice(0, 16)
		const file = new URL(`./data/ranks-${hash}.json`, import.meta.url)
		if (!engine.startsWith("bloodhound") && existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as number[]
		const parts: Promise<number[]>[] = []
		const size = engine.startsWith("bloodhound") ? queries.length : 20
		for (let i = 0; i < queries.length; i += size) {
			parts.push(new Promise(resolve => {
				tasks.push({ id: finish.push(resolve) - 1, list, engine, queries: queries.slice(i, i + size), items })
			}))
		}
		const ranks = (await Promise.all(parts)).flat()
		if (!engine.startsWith("bloodhound")) writeFileSync(file, JSON.stringify(ranks))
		return ranks
	}))

	const count = Math.min(tasks.length, Math.max(1, availableParallelism() - 8))
	for (let i = 0; i < count; i++) {
		const worker = new Worker(new URL(import.meta.url))
		const next = () => {
			const task = tasks.shift()
			if (task) worker.postMessage(task)
			else worker.terminate()
		}
		worker.on("message", ({ id, ranks }) => { finish[id]!(ranks); next() })
		worker.on("error", error => { throw error })
		next()
	}

	for (const [list, { name, kinds, size }] of LISTS.entries()) {
		const results = await Promise.all(answers.map(answer => answer[list]!))
		console.log(`\n${name}: ${(await load(list, items)).length}, first / in the first ${size}, in %\n`)
		console.log(`| | ${names.join(" | ")} |\n|---|${names.map(() => "---").join("|")}|`)
		const row = (label: string, wanted: (query: Query) => boolean) => {
			const cells = results.map(ranks => {
				const some = ranks.filter((_, i) => wanted(queries[list]![i]!))
				const share = (test: (rank: number) => boolean) => Math.round(some.filter(test).length / some.length * 1000) / 10
				return `${share(rank => rank === 1)} / ${share(rank => rank > 0)}`
			})
			console.log(`| ${label} | ${cells.join(" | ")} |`)
		}
		for (const kind of Object.keys(kinds)) row(kind, query => query.kind === kind)
		row("**all**", () => true)
		if (values.misses) {
			const all = await load(list, items)
			queries[list]!.forEach(({ kind, text, target }, i) => {
				const rank = results[0]![i]
				if (rank !== 1) console.log(`${rank}\t${kind}\t${text}\t<- ${identity(all[target]!).replace("\0", " | ")}`)
			})
		}
	}
}
