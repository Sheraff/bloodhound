// About 90,000 tracks, from a public dataset that is downloaded once.
// https://huggingface.co/datasets/maharshipandya/spotify-tracks-dataset
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"

const URL_ = "https://huggingface.co/datasets/maharshipandya/spotify-tracks-dataset/resolve/main/dataset.csv"
const FILE = new URL("./data/spotify.csv", import.meta.url)

export type Track = { name: string, artists: { name: string }[], album: { name: string }, popularity: number }
export type Named = { name: string, popularity: number }

function parseCsv(text: string): string[][] {
	const rows: string[][] = []
	let row: string[] = []
	let field = ""
	let quoted = false
	for (let i = 0; i < text.length; i++) {
		const c = text[i]!
		if (quoted) {
			if (c !== "\"") field += c
			else if (text[i + 1] === "\"") field += text[++i]
			else quoted = false
		} else if (c === "\"") quoted = true
		else if (c === ",") { row.push(field); field = "" }
		else if (c === "\n") { row.push(field); rows.push(row); row = []; field = "" }
		else if (c !== "\r") field += c
	}
	return rows
}

/** Numbers that look random and are the same every time. */
export function random(seed: number) {
	return () => {
		seed = (seed + 0x6D2B79F5) | 0
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

export function shuffle<T>(list: T[], rand: () => number): T[] {
	for (let i = list.length - 1; i > 0; i--) {
		const j = Math.floor(rand() * (i + 1))
		;[list[i], list[j]] = [list[j]!, list[i]!]
	}
	return list
}

export async function loadCorpus() {
	if (!existsSync(FILE)) {
		mkdirSync(new URL(".", FILE), { recursive: true })
		const response = await fetch(URL_)
		if (!response.ok) throw new Error(`${response.status} for ${URL_}`)
		writeFileSync(FILE, Buffer.from(await response.arrayBuffer()))
	}
	const tracks = new Map<string, Track>()
	const artists = new Map<string, Named>()
	const albums = new Map<string, Named & { artists: { name: string }[] }>()
	for (const [, , by, album, name, pop] of parseCsv(readFileSync(FILE, "utf8")).slice(1)) {
		if (!name || !by || !album) continue
		const popularity = Number(pop)
		const names = by.split(";").map(name => ({ name }))
		const add = <T extends { popularity: number }>(map: Map<string, T>, key: string, value: T) => {
			const known = map.get(key)
			if (!known) map.set(key, value)
			else known.popularity = Math.max(known.popularity, popularity)
		}
		add(tracks, `${name}\0${by}\0${album}`, { name, artists: names, album: { name: album }, popularity })
		add(albums, `${album}\0${names[0]!.name}`, { name: album, artists: names.slice(0, 1), popularity })
		for (const { name } of names) add(artists, name, { name, popularity })
	}
	// Like data from a server: strings that were put together from pieces are slower to read.
	const plain = <T>(map: Map<string, T>): T[] => JSON.parse(JSON.stringify([...map.values()]))
	const rand = random(1)
	return {
		tracks: shuffle(plain(tracks), rand),
		artists: shuffle(plain(artists), rand),
		albums: shuffle(plain(albums), rand),
	}
}
