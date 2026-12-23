import { compile, Matcher } from "./matcher.ts"
import type { Request, Response } from "./messages.ts"

// The types of the page and of workers do not go together.
const scope = self as unknown as { postMessage(message: Response): void, onmessage: (event: MessageEvent<Request>) => void }

const matchers = new Map<number, Promise<Matcher>>()
/** The last search for each list, if it has not had its turn yet. */
const waiting = new Map<number, { search: number, query: string }>()

const answer = (response: Response) => scope.postMessage(response)

async function run(id: number) {
	const matcher = matchers.get(id)
	try {
		await matcher
		// Let the messages in that have arrived since, one of which may be a newer search.
		await new Promise(resolve => setTimeout(resolve))
		const last = waiting.get(id)
		if (!last || !matcher) return
		waiting.delete(id)
		answer({ id, search: last.search, matches: (await matcher).search(last.query) })
	} catch (error) {
		const last = waiting.get(id)
		waiting.delete(id)
		if (last) answer({ id, search: last.search, error: String(error) })
	}
}

scope.onmessage = ({ data }) => {
	const { id } = data
	if (data.type === "list") {
		const matcher = compile().then(module => new Matcher(module, data.source))
		// Whoever searches gets to know.
		matcher.catch(() => {})
		matchers.set(id, matcher)
	} else if (data.type === "close") {
		matchers.delete(id)
		waiting.delete(id)
	} else {
		const { search, query } = data
		const older = waiting.get(id)
		waiting.set(id, { search, query })
		if (older) answer({ id, search: older.search })
		else run(id)
	}
}
