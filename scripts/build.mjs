// Compiles the engine to WebAssembly and puts it into a module, then the package into dist/.
//
// Needs `blood`, and Clang and wasm-ld (`$BLOOD_CC` and `$BLOOD_WASM_LD` if they are not on `PATH`).
import { execFileSync } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { gzipSync } from "node:zlib"

const root = new URL("..", import.meta.url).pathname
// Each list has an instance with a stack of its own. The engine uses up to 69 KiB, most of it for `matters` in src/rank.blood. The
// stack is at the start of memory, so that going past its end is a trap.
const STACK = String(128 * 1024)
const run = (command, ...args) => execFileSync(command, args, { cwd: root, stdio: ["ignore", "ignore", "inherit"] })

mkdirSync(`${root}dist`, { recursive: true })
const file = `${root}dist/bloodhound.wasm`
run("blood", "build", "bloodhound.wasm", "--emit", "cdylib", "--target", "wasm32-unknown-unknown", "--opt", "s", "--lto", "full", "--wasm-stack-size", STACK, "-o", file)
const wasm = readFileSync(file)
writeFileSync(`${root}js/engine.ts`, `// Made by scripts/build.mjs.\nconst engine: string = "${wasm.toString("base64")}"\nexport default engine\n`)
console.log(`wasm: ${wasm.length} bytes, ${gzipSync(wasm, { level: 9 }).length} compressed`)
if (process.argv.includes("--wasm")) process.exit()

rmSync(file)
run("node_modules/.bin/tsc", "-p", "tsconfig.build.json")
// TypeScript only does this in the code, and what it leaves in the types is not in the package.
for (const file of readdirSync(`${root}dist`).filter(file => file.endsWith(".d.ts"))) {
	const types = readFileSync(`${root}dist/${file}`, "utf8")
	writeFileSync(`${root}dist/${file}`, types.replaceAll(/(from "\.\/\w+)\.ts"/g, "$1.js\""))
}
