// Bundles test/<suite>/*.test.ts against a stand-in `vscode` module and runs them with node:test.
import { build } from "rolldown"
import { spawnSync } from "child_process"
import { mkdtempSync, readdirSync, rmSync } from "fs"
import { join, resolve } from "path"
import { external } from "../external.mjs"

const root = resolve(import.meta.dirname, "..")
const [suite, only] = process.argv.slice(2)
const dir = join(root, "test", suite)
const outdir = mkdtempSync(join(root, "node_modules", ".test-"))
try {
    const files = readdirSync(dir).filter(f => f.endsWith(".test.ts") && (!only || f.startsWith(only)))
    await build({
        input: Object.fromEntries(files.map(f => [f.replace(/\.ts$/, ""), join(dir, f)])), platform: "node", external, logLevel: "silent",
        resolve: { alias: { vscode: join(root, "test/vscode-mock.ts") }, tsconfigFilename: join(root, "tsconfig.json") },
        output: { dir: outdir, format: "cjs", keepNames: true, sourcemap: "inline" },
    })
    const { status } = spawnSync(process.execPath, ["--enable-source-maps", "--no-deprecation", "--test", "--test-force-exit", "--test-timeout=120000",
        ...files.map(f => join(outdir, f.replace(/\.ts$/, ".js")))],
        { stdio: "inherit", env: { ...process.env, EXT_ROOT: root } })
    process.exitCode = status ?? 1
} finally { rmSync(outdir, { recursive: true, force: true }) }
