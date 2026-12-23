import type { Match } from "./matcher.ts"
import type { Source } from "./text.ts"

/** What the page sends to the worker. Each list has an `id`. */
export type Request =
	| { type: "list", id: number, source: Source }
	| { type: "search", id: number, search: number, query: string }
	| { type: "close", id: number }

/** The answer to a search. Without `matches`, there was a newer one before this had its turn. */
export type Response = { id: number, search: number, matches?: Match[], error?: string }
