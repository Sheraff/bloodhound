import uFuzzy from "@leeoniya/ufuzzy"
import Fuse from "fuse.js"
import MiniSearch from "minisearch"
import { createMatcher, type Options } from "../js/index.ts"
import { legacySearch, textbookDistance } from "./legacy/index.ts"

type Item = { name: string, popularity?: number, artists?: { name: string }[], album?: { name: string } }
type Search = (query: string) => number[]
type Engine = (items: Item[], keys: string[], size: number) => Search | Promise<Search>

const values = (item: any, key: string): string => key.split(".").reduce(
	(at: any, part) => Array.isArray(at) ? at.map(each => each[part]).join(" ") : at[part], item)
const flat = (items: Item[], keys: string[]) => items.map(item => keys.map(key => values(item, key)).join(" ").toLowerCase())

export const engines: Record<string, Engine> = {
	"bloodhound": async (items, keys, limit) => {
		const matcher = await createMatcher<Item>(items, { keys, limit } as Options<Item>)
		return query => matcher.search(query).map(match => match.index)
	},
	"bloodhound, popular first": async (items, keys, limit) => {
		const matcher = await createMatcher<Item>(items, { keys, limit, boost: item => (item.popularity ?? 0) / 100 })
		return query => matcher.search(query).map(match => match.index)
	},
	"current": (items, keys, size) => {
		const names = flat(items, keys)
		return query => legacySearch(names, query, size)
	},
	"current, distance fixed": (items, keys, size) => {
		const names = flat(items, keys)
		return query => legacySearch(names, query, size, textbookDistance)
	},
	"Fuse.js": (items, keys, limit) => {
		const fuse = new Fuse(items, { keys, ignoreLocation: true, ignoreDiacritics: true })
		return query => fuse.search(query, { limit }).map(result => result.refIndex)
	},
	"Fuse.js, by word": (items, keys, limit) => {
		// Its extended syntax: every word has to match somewhere, in any order.
		const joined = flat(items, keys).map(name => ({ name }))
		const fuse = new Fuse(joined, { keys: ["name"], ignoreLocation: true, ignoreDiacritics: true, useExtendedSearch: true })
		return query => fuse.search(query, { limit }).map(result => result.refIndex)
	},
	"uFuzzy": (items, keys, limit) => {
		const names = uFuzzy.latinize(flat(items, keys))
		const fuzzy = new uFuzzy({ intraMode: 1 })
		return query => {
			const [ids, info, order] = fuzzy.search(names, uFuzzy.latinize(query), 5, 1e5)
			return (info && order ? order.map(i => info.idx[i]!) : ids ?? []).slice(0, limit)
		}
	},
	"MiniSearch": (items, keys, limit) => {
		const mini = new MiniSearch({
			fields: keys,
			extractField: (item: any, key) => key === "id" ? item.id : values(item, key),
			processTerm: term => term.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase(),
			searchOptions: { prefix: true, fuzzy: 0.2 },
		})
		mini.addAll(items.map((item, id) => ({ ...item, id })))
		return query => mini.search(query).slice(0, limit).map(result => result.id as number)
	},
}
