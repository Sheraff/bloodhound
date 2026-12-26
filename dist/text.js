// As in the engine.
export const PERFECT = 1_000_000;
const VALUE_END = "\x1d";
const RECORD_END = "\x1e";
const FIELD_END = "\x1f";
const CONTROLS = /[\x1d-\x1f]/;
const CONTROLS_ALL = /[\x1d-\x1f]/g;
/** Adds what is at a path to `text`, with a `VALUE_END` between values. */
function read(value, path, at, text) {
    for (; typeof value === "object" && value !== null; at++) {
        if (Array.isArray(value)) {
            for (const each of value)
                text = read(each, path, at, text);
            return text;
        }
        if (at === path.length)
            return text;
        value = value[path[at]];
    }
    if (at < path.length || (typeof value !== "string" && typeof value !== "number"))
        return text;
    const string = typeof value === "string" ? value : String(value);
    const clean = CONTROLS.test(string) ? string.replaceAll(CONTROLS_ALL, " ") : string;
    return text ? text + VALUE_END + clean : clean;
}
export function extract(list, { keys = [""], limit = 12, threshold = 0.2, fill = false }) {
    if (!keys.length || keys.length > 255)
        throw new RangeError("There have to be between 1 and 255 keys");
    if (!(limit > 0))
        throw new RangeError("The limit has to be more than 0");
    const fields = keys.map(field => {
        const { key, weight } = typeof field === "object" ? field : { key: field, weight: 1 };
        if (!(weight >= 0 && weight <= 1))
            throw new RangeError("Weights have to be from 0 to 1");
        return { get: typeof key === "function" ? key : undefined, path: typeof key === "string" ? key.split(".").filter(Boolean) : [], weight };
    });
    const parts = [];
    const chunk = [];
    let length = 0;
    let count = 0;
    for (const item of list) {
        let record = "";
        for (let i = 0; i < fields.length; i++) {
            const { get, path } = fields[i];
            if (i > 0)
                record += FIELD_END;
            record += read(get ? get(item) : item, path, 0, "");
        }
        record += RECORD_END;
        chunk.push(record);
        length += record.length;
        count++;
        if (length > 1 << 16) {
            parts.push(chunk.join(""));
            chunk.length = 0;
            length = 0;
        }
    }
    parts.push(chunk.join(""));
    return {
        parts,
        count,
        weights: fields.map(field => Math.round(field.weight * PERFECT)),
        threshold: Math.max(1, Math.round(threshold * PERFECT)),
        limit: Math.max(1, Math.min(Math.ceil(limit), count)),
        fill,
    };
}
const FOREIGN = /[^\0-\x7f]+/g;
const DIACRITIC = /\p{Diacritic}/gu;
/**
 * Text without what people leave out when they type: diacritics, case, and variants such as `ﬁ` and `Ａ`.
 *
 * The engine does the rest: case of ASCII, punctuation, and letters like `ø` that Unicode does not decompose.
 */
export function fold(text, cache) {
    // An acute accent on its own is a mistyped apostrophe, and would become a space.
    return text.replace(FOREIGN, run => {
        let folded = cache?.get(run);
        if (folded === undefined) {
            folded = run.replaceAll("´", "'").normalize("NFKD").replace(DIACRITIC, "").toLowerCase();
            cache?.set(run, folded);
        }
        return folded;
    });
}
/** A query, folded and without what separates values. */
export function foldQuery(query) {
    return fold(CONTROLS.test(query) ? query.replaceAll(CONTROLS_ALL, " ") : query);
}
