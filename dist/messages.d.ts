import type { Match } from "./matcher.js";
import type { Source } from "./text.js";
/** What the page sends to the worker. Each list has an `id`. */
export type Request = {
    type: "list";
    id: number;
    source: Source;
} | {
    type: "search";
    id: number;
    search: number;
    query: string;
} | {
    type: "close";
    id: number;
};
/** The answer to a search, which only comes if there was no newer one before it had its turn. */
export type Response = {
    id: number;
    search: number;
    matches?: Match[];
    error?: string;
};
