import { compile, Matcher } from "./matcher.js";
import { extract } from "./text.js";
/** Prepares a list for searching. Later changes to the list are not seen. */
export async function createMatcher(list, options = {}) {
    return new Matcher(await compile(), extract(list, options));
}
