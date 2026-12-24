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

/** The search of a list that has no answer yet. */
type List = { search: number, waiting?: Waiting }

let shared: { worker: Worker, lists: Map<number, List> } | undefined
let lastId = 0

/** All lists have the same worker, which goes away with the last of them. */
function connect() {
	if (shared) return shared
	const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" })
	const lists = new Map<number, List>()
	worker.onmessage = ({ data: { id, search, matches, error } }: MessageEvent<Response>) => {
		const list = lists.get(id)
		// An older search may have been running already when the newer one was sent.
		if (!list?.waiting || list.search !== search) return
		const { resolve, reject } = list.waiting
		list.waiting = undefined
		if (matches) resolve(matches)
		else reject(new Error(error))
	}
	worker.onerror = event => {
		for (const list of lists.values()) {
			list.waiting?.reject(new Error(event.message || "The worker could not start"))
			list.waiting = undefined
		}
	}
	return shared = { worker, lists }
}

/** Like `createMatcher`, in a worker. Only getting the text out of the list happens here. */
export function createWorkerMatcher<T>(list: Iterable<T>, options: Options<T> = {}): WorkerMatcher {
	const source = extract(list, options)
	const { worker, lists } = connect()
	const id = ++lastId
	const own: List = { search: 0 }
	lists.set(id, own)
	const send = (request: Request) => worker.postMessage(request)
	send({ type: "list", id, source })
	return {
		search(query) {
			if (!lists.has(id)) return Promise.resolve(undefined)
			own.waiting?.resolve(undefined)
			return new Promise((resolve, reject) => {
				own.waiting = { resolve, reject }
				send({ type: "search", id, search: ++own.search, query })
			})
		},
		close() {
			if (!lists.delete(id)) return
			own.waiting?.resolve(undefined)
			send({ type: "close", id })
			if (!lists.size) {
				worker.terminate()
				shared = undefined
			}
		},
	}
}
