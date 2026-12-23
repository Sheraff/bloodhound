import type { Match } from "./matcher.ts"
import type { Request, Response } from "./messages.ts"
import { extract, type Key, type Options } from "./text.ts"

export type { Key, Match, Options }

export type WorkerMatcher = {
	/** The best matches, the best first. Nothing if there was a newer search, or if this was closed, before it was done. */
	search(query: string): Promise<Match[] | undefined>
	/** Frees the memory of the list. */
	close(): void
}

type Waiting = { resolve(matches: Match[] | undefined): void, reject(error: Error): void }

let shared: { worker: Worker, lists: Map<number, Map<number, Waiting>> } | undefined
let lastId = 0

/** All lists have the same worker, which goes away with the last of them. */
function connect() {
	if (shared) return shared
	const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" })
	const lists: Map<number, Map<number, Waiting>> = new Map()
	worker.onmessage = ({ data: { id, search, matches, error } }: MessageEvent<Response>) => {
		const waiting = lists.get(id)?.get(search)
		lists.get(id)?.delete(search)
		if (error === undefined) waiting?.resolve(matches)
		else waiting?.reject(new Error(error))
	}
	worker.onerror = event => {
		for (const searches of lists.values()) {
			for (const { reject } of searches.values()) reject(new Error(event.message || "The worker could not start"))
			searches.clear()
		}
	}
	return shared = { worker, lists }
}

/** Like `createMatcher`, in a worker. Only getting the text out of the list happens here. */
export function createWorkerMatcher<T>(list: Iterable<T>, options: Options<T> = {}): WorkerMatcher {
	const source = extract(list, options)
	const { worker, lists } = connect()
	const id = ++lastId
	const searches = new Map<number, Waiting>()
	lists.set(id, searches)
	const send = (request: Request) => worker.postMessage(request)
	send({ type: "list", id, source })
	let last = 0
	return {
		search(query) {
			if (!lists.has(id)) return Promise.resolve(undefined)
			return new Promise((resolve, reject) => {
				searches.set(++last, { resolve, reject })
				send({ type: "search", id, search: last, query })
			})
		},
		close() {
			if (!lists.delete(id)) return
			for (const { resolve } of searches.values()) resolve(undefined)
			send({ type: "close", id })
			if (!lists.size) {
				worker.terminate()
				shared = undefined
			}
		},
	}
}
