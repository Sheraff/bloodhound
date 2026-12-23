import { compile, Matcher, type Match } from "./matcher.ts"
import { extract, type Key, type Options } from "./text.ts"

export type { Key, Match, Matcher, Options }

/** Prepares a list for searching. Later changes to the list are not seen. */
export async function createMatcher<T>(list: Iterable<T>, options: Options<T> = {}): Promise<Matcher> {
	return new Matcher(await compile(), extract(list, options))
}
