# Bloodhound

Search for lists of short texts, such as the tracks, artists and albums of a music library. It forgives typos, missing accents,
missing spaces, and words in any order. The engine is written in [Blood](https://blood-lang.org) and is 12 kB of WebAssembly
(compressed); with the JavaScript around it, it is 19 kB.

```ts
import { createMatcher } from "@sheraff/bloodhound"

const matcher = await createMatcher(tracks, { keys: ["name", "artists.name", "album.name"] })
const found = matcher.search("radiohed crep").map(match => tracks[match.index])
// Creep, Radiohead, Pablo Honey
```

In a worker, which all lists share:

```ts
import { createWorkerMatcher } from "@sheraff/bloodhound/worker"

const matcher = createWorkerMatcher(tracks, { keys: ["name", "artists.name", "album.name"] })
input.addEventListener("input", async () => {
	const matches = await matcher.search(input.value)
	if (matches) show(matches.map(match => tracks[match.index])) // undefined if there is a newer search
})
// matcher.close() frees the memory
```

| Option | |
|---|---|
| `keys` | Paths, which can go through arrays, or functions that return text. `{ key, weight }` makes a field count less, with a weight from 0 to 1. Not needed for a list of strings |
| `limit` | The most results, 12 by default |
| `threshold` | The lowest score of a result, 0.2 by default |
| `boost` | A function that returns how much an item is preferred, from 0 to 1, such as how popular or recent it is |

A score is 1 if a field is the same as the query, apart from case, accents and punctuation, however long it is. Anything else has
less. The weight of a field limits its score: the same text in one with a weight of 0.6 has 0.6. Weights have six decimals.

A boost decides between items that match about as well, and is not part of the score. It counts for 4% at most, which is not
enough to get before a field that is the same as the query. `boost: track => track.playcount / most` is a good start.

If the worker cannot start or crashes, searches are rejected. A new matcher gets a new worker.

A list cannot be changed, only made again. Browsers need WebAssembly SIMD: Chrome 91, Firefox 89, Safari 16.4.

## Results

How often the right item comes first, and how often it is in the first 12, for queries made from the names of popular items:
whole, half typed, with typos, misheard, without spaces, with words missing or swapped (`bench/queries.ts`). These are 1,040
queries in lists of 10,000 items, in %. They were not used for tuning.

| | Tracks | Albums | Artists |
|---|---|---|---|
| **Bloodhound** | **95** / 99.6 | **80** / 97.1 | **90.4** / 99.6 |
| With `boost` for popularity | 96.3 / 99.6 | 80.7 / 97.5 | 91.1 / 98.9 |
| Before (longest common substring, then edit distance) | 72.1 / 90.6 | 57.1 / 81.8 | 82.5 / 98.2 |
| Fuse.js 7.5 | 57.1 / 84.2 | 67.5 / 90.7 | 85 / 97.5 |
| Fuse.js 7.5, extended search | 85.2 / 96.5 | 70 / 90.7 | 80.7 / 96.8 |
| uFuzzy 1.0 | 81.9 / 85.8 | 61.8 / 78.9 | 74.6 / 81.8 |
| MiniSearch 7.2 | 82.9 / 90.8 | 58.9 / 77.1 | 72.5 / 82.1 |

The queries are synthetic, and written by the author of the thing they measure. Many have more than one right answer, such as
two artists with a track of the same name, so nothing can get to 100%. The others were used with few changes to their defaults
(`bench/engines.ts`) and may do better with more. The queries are mostly for popular items, which helps a boost for those.

What is left is mostly not known from the query: a single word of an album's name has that album first in 30%, and in the first
12 in 83%. `pnpm quality` shows all kinds.

## Speed

89,379 tracks with artists and albums, on a Ryzen 9 9955HX, in Node 26:

| | creep | radiohead creep | bohemain rhapsody | let me down slowly | To prepare | Memory after that |
|---|---|---|---|---|---|---|
| **Bloodhound** | 1.0 ms | 1.6 ms | 1.0 ms | 2.9 ms | 131 ms | 5.2 MB |
| Before | 500 ms | 1420 ms | 1541 ms | 1661 ms | 64 ms | 8.0 MB |
| Fuse.js | 620 ms | 2215 ms | 2624 ms | 2685 ms | 76 ms | 57 MB |
| Fuse.js, extended search | 364 ms | 611 ms | 496 ms | 445 ms | 104 ms | 39 MB |
| uFuzzy | 4.3 ms | 5.7 ms | 3.9 ms | 5.2 ms | 93 ms | 8.0 MB |
| MiniSearch | 0.2 ms | 1.2 ms | 1.5 ms | 9.8 ms | 949 ms | 106 MB |

While Bloodhound prepares, it has up to 10.7 MB of WebAssembly memory, and 10.9 MB of text taken from the list. Those of the
others were not measured.

In Chrome, preparing that list in a worker keeps the page busy for about 35 ms, the first answer comes after about 110 ms, and those while
typing take 1 to 4 ms.

## How it works

**Every word once.** Those tracks have 844,000 words, but only 77,000 different ones. The index has the text of each of
those once, and the records are lists of 16-bit numbers (`src/build.blood`).

**Edits are counted 64 at a time.** Each word of the query is compared with all different words, in a single pass over their
letters that gives the edit distance to the word, that to its start, and whether it is inside (`src/match.blood`). Most words
are skipped, 16 at a time, because a set of their letters shows that too many are missing.

**Only new words are compared.** While someone types, the grades of the words before the last are still there from the last search.

**Most records are not looked at.** One pass goes over 16 entries at a time until a word matters. Once there are enough good
records, words that cannot get another one among them no longer matter: `me` alone is not enough for `let me down slowly`. Only
the best are kept, so nothing is sorted but those (`src/rank.blood`).

Only the first 16 words of a query are looked for. The others matter for text that is the same.

The score of a record is how well each word of the query is matched, wherever that is. A word that is in the query three times
has to be there three times. Longer words count more. It is a bit
better if the words are in the same order, at the start, or all there is in a field. If several records are equally good, the
shortest is first, and then the first in the list.

## Native

`List` in `src/list.blood` is the same for Blood programs. There is also a command, for which tabs separate fields:

```sh
$ bloodhound -n 1 "radiohed crep" tracks.tsv
Creep	Radiohead	Pablo Honey
```

It only knows the accents of Latin, Greek and Cyrillic letters. JavaScript has all of Unicode.

## Build

Needs Blood 0.0.20, Node 24 or later, and Clang 19 or later with `wasm-ld` (`$BLOOD_CC` and `$BLOOD_WASM_LD` if they are not on
`PATH`).

```sh
pnpm install
pnpm build                    # dist/
pnpm check && pnpm test
blood build -o bloodhound     # the command

pnpm quality                  # about a minute, then seconds: answers of the others are kept
pnpm speed
```

`blood test` has the test suites of [damlev](https://github.com/microsoft/damlev) and
[javascript-algorithms](https://github.com/trekhleb/javascript-algorithms), and compares the engine with slow and simple versions
of the same. Edit distance is the restricted kind: two swapped letters cannot have another between them.
