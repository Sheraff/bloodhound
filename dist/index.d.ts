import { Matcher, type Match } from "./matcher.js";
import { type Key, type Options } from "./text.js";
export type { Key, Match, Matcher, Options };
/** Prepares a list for searching. Later changes to the list are not seen. */
export declare function createMatcher<T>(list: Iterable<T>, options?: Options<T>): Promise<Matcher>;
