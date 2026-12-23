// What people type when they look for something they know: made from the names of popular tracks, artists and albums.
import { random } from "./corpus.ts"

export type Query = { kind: string, text: string, target: number }

const NEIGHBOURS: Record<string, string> = {
	a: "qsz", b: "vgn", c: "xdv", d: "sfe", e: "wrd", f: "dgr", g: "fht", h: "gjy", i: "uok", j: "hku", k: "jli", l: "kop", m: "nj",
	n: "bmh", o: "ipl", p: "ol", q: "wa", r: "etf", s: "adw", t: "ryg", u: "yij", v: "cbf", w: "qes", x: "zcs", y: "tuh", z: "xas",
}
const SOUNDS: [RegExp, string][] = [
	[/ck/, "k"], [/ph/, "f"], [/([b-df-hj-np-tv-z])\1/, "$1"], [/ie/, "ei"], [/ei/, "ie"], [/ea/, "ee"], [/ou/, "u"], [/y/, "i"],
	[/c(?=[aou])/, "k"], [/tion/, "sion"], [/oo/, "u"], [/er\b/, "a"], [/z/, "s"], [/([aeiou])([lnt])([aeiou])/, "$1$2$2$3"],
]

/** Words as typed on a phone: no accents, no punctuation. */
const simple = (text: string) => text
	.normalize("NFKD").replace(/\p{Diacritic}|['’‘]/gu, "").toLowerCase()
	.replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim()

/** Without what is after a dash or in brackets, such as `Remastered 2009`. */
const main = (name: string) => name.replace(/\s+-\s.*$|\s*[([].*$/, "").trim() || name

function typo(word: string, rand: () => number): string {
	const i = 1 + Math.floor(rand() * (word.length - 1))
	const c = word[i]!
	switch (Math.floor(rand() * 4)) {
		case 0: return word.slice(0, i) + word.slice(i + 1)
		case 1: return word.slice(0, i) + c + word.slice(i)
		case 2: return i + 1 < word.length ? word.slice(0, i) + word[i + 1] + c + word.slice(i + 2) : word.slice(0, i - 1) + c + word[i - 1]
		default: {
			const near = NEIGHBOURS[c] ?? "e"
			return word.slice(0, i) + near[Math.floor(rand() * near.length)] + word.slice(i + 1)
		}
	}
}

/** A mistake in the longest word, if that has at least five letters. */
function misspell(text: string, rand: () => number, change = typo): string | undefined {
	const words = text.split(" ")
	const longest = words.reduce((a, b) => b.length > a.length ? b : a)
	if (longest.length < 5 || !/^[a-z]+$/.test(longest)) return
	const changed = change(longest, rand)
	return changed === longest ? undefined : words.map(word => word === longest ? changed : word).join(" ")
}

function mishear(word: string, rand: () => number): string {
	const possible = SOUNDS.filter(([from]) => from.test(word))
	if (!possible.length) return word
	const [from, to] = possible[Math.floor(rand() * possible.length)]!
	return word.replace(from, to)
}

type Maker = (title: string, by: string, rand: () => number) => string | undefined

const two = (text: string) => text.includes(" ")

export const TRACK_KINDS: Record<string, Maker> = {
	"title": title => simple(title),
	"title artist": (title, by) => `${simple(title)} ${simple(by)}`,
	"artist title": (title, by) => `${simple(by)} ${simple(title)}`,
	"half typed": (title, by, rand) => {
		const text = `${simple(title)} ${simple(by)}`
		return text.slice(0, Math.max(4, Math.ceil(text.length * (0.4 + rand() * 0.4)))).trim()
	},
	"starts of words": (title, by) => {
		const words = `${simple(by).split(" ")[0]} ${simple(title)}`.split(" ")
		return words.length > 1 ? words.slice(0, 3).map(word => word.slice(0, 4)).join(" ") : undefined
	},
	"typo": (title, by, rand) => misspell(simple(title), rand),
	"typo, with artist": (title, by, rand) => misspell(`${simple(title)} ${simple(by)}`, rand),
	"typos in both": (title, by, rand) => {
		const [a, b] = [misspell(simple(title), rand), misspell(simple(by), rand)]
		return a && b && `${a} ${b}`
	},
	"misheard": (title, by, rand) => misspell(`${simple(title)} ${simple(by)}`, rand, mishear),
	"word missing": (title, by, rand) => {
		const words = simple(title).split(" ")
		if (words.length < 3) return
		words.splice(Math.floor(rand() * words.length), 1)
		return words.join(" ")
	},
	"words swapped": title => {
		const words = simple(title).split(" ")
		return words.length < 3 ? undefined : [...words.slice(2), ...words.slice(0, 2)].join(" ")
	},
	"no spaces": title => two(simple(title)) ? simple(title).replaceAll(" ", "") : undefined,
}

export const NAME_KINDS: Record<string, Maker> = {
	"name": name => simple(name),
	"half typed": (name, by, rand) => {
		const text = simple(name)
		return text.length < 5 ? undefined : text.slice(0, Math.max(3, Math.ceil(text.length * (0.4 + rand() * 0.4)))).trim()
	},
	"typo": (name, by, rand) => misspell(simple(name), rand),
	"half typed, typo": (name, by, rand) => {
		const text = misspell(simple(name), rand)
		return text && text.length > 7 ? text.slice(0, Math.ceil(text.length * 0.7)) : undefined
	},
	"misheard": (name, by, rand) => misspell(simple(name), rand, mishear),
	"no spaces": name => two(simple(name)) ? simple(name).replaceAll(" ", "") : undefined,
	"one word": (name, by, rand) => {
		const words = simple(name).split(" ").filter(word => word.length > 3)
		return words.length < 2 ? undefined : words[Math.floor(rand() * words.length)]
	},
}

type Item = { name: string, popularity: number, artists?: { name: string }[] }

/** What counts as the same result: there are many releases of a track. */
export const identity = (item: Item) => `${simple(main(item.name))}\0${simple(item.artists?.[0]?.name ?? "")}`

/** Popular items are looked for more often. */
export function makeQueries(items: Item[], kinds: Record<string, Maker>, each: number, seed: number): Query[] {
	const rand = random(seed)
	const popular = items.map((_, i) => i).sort((a, b) => items[b]!.popularity - items[a]!.popularity || a - b)
	const queries: Query[] = []
	for (const [kind, make] of Object.entries(kinds)) {
		let made = 0
		for (let tries = 0; made < each && tries < each * 100; tries++) {
			const target = popular[Math.floor(rand() ** 2.5 * popular.length)]!
			const item = items[target]!
			const text = make(main(item.name), item.artists?.[0]?.name ?? "", rand)
			if (!text || text.length < 2) continue
			queries.push({ kind, text, target })
			made++
		}
	}
	return queries
}
