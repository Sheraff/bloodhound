// The search this project replaces, from soft-serve-tunes (src/components/Header/Search), without the worker around it.
import longestCommonSubstring from "./lcs.ts"
import damLev from "./damLev.ts"

type Distance = (a: string, b: string) => number

function cleanupString(str: string) {
	return str.normalize("NFD").replace(/\p{Diacritic}/gu, "")
}

export function legacySearch(names: string[], rawInput: string, size: number, distance: Distance = damLev): number[] {
	const input = cleanupString(rawInput.trim().toLowerCase())
	return names
		.map((name, id) => {
			const cleaned = cleanupString(name)
			return {
				id,
				cleaned,
				equal: cleaned === input,
				start: cleaned.startsWith(input),
				lcs: undefined as number | undefined,
				levenshtein: undefined as number | undefined,
			}
		})
		.sort((a, b) => {
			if (a.equal !== b.equal) return a.equal ? -1 : 1
			if (a.equal) return 0
			a.lcs ??= (input.length - longestCommonSubstring(input, a.cleaned).length) / input.length
			b.lcs ??= (input.length - longestCommonSubstring(input, b.cleaned).length) / input.length
			if (a.lcs !== b.lcs) return a.lcs - b.lcs
			if (a.start !== b.start) return a.start ? -1 : 1
			a.levenshtein ??= distance(input, a.cleaned) / Math.max(input.length, a.cleaned.length)
			b.levenshtein ??= distance(input, b.cleaned) / Math.max(input.length, b.cleaned.length)
			return a.levenshtein - b.levenshtein
		})
		.slice(0, size)
		.map(item => item.id)
}

/** Damerau-Levenshtein as published. The app has a copy of damlev, where rows overlap when the target is the longer string. */
export function textbookDistance(a: string, b: string): number {
	const width = b.length + 2
	const inf = a.length + b.length
	const d = new Int32Array((a.length + 2) * width)
	const last = new Map<string, number>()
	d[0] = inf
	for (let i = 0; i <= a.length; i++) {
		d[(i + 1) * width] = inf
		d[(i + 1) * width + 1] = i
	}
	for (let j = 0; j <= b.length; j++) {
		d[j + 1] = inf
		d[width + j + 1] = j
	}
	for (let i = 1; i <= a.length; i++) {
		let db = 0
		for (let j = 1; j <= b.length; j++) {
			const k = last.get(b[j - 1]!) ?? 0
			const l = db
			const same = a[i - 1] === b[j - 1]
			if (same) db = j
			d[(i + 1) * width + j + 1] = Math.min(
				d[i * width + j]! + (same ? 0 : 1),
				d[(i + 1) * width + j]! + 1,
				d[i * width + j + 1]! + 1,
				d[k * width + l]! + (i - k - 1) + 1 + (j - l - 1),
			)
		}
		last.set(a[i - 1]!, i)
	}
	return d[(a.length + 1) * width + b.length + 1]!
}
