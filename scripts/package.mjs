// Writes what others install to a folder: node scripts/package.mjs FOLDER. Needs dist/.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"

const folder = process.argv[2]
if (!folder) throw new Error("usage: node scripts/package.mjs FOLDER")
const root = new URL("..", import.meta.url).pathname
mkdirSync(folder, { recursive: true })
for (const file of ["dist", "README.md", "LICENSE.md"]) cpSync(root + file, `${folder}/${file}`, { recursive: true })
// If there is a `build` script, npm takes this for source code, and would need Blood to install it.
const { scripts, devDependencies, private: _, ...manifest } = JSON.parse(readFileSync(`${root}package.json`, "utf8"))
writeFileSync(`${folder}/package.json`, `${JSON.stringify(manifest, null, "\t")}\n`)
