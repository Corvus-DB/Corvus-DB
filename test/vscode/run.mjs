// Runs the two halves of suite.ts next to each other, each inside a real VS Code with a throwaway profile. PART=1 or 2 runs one of them. Set VSCODE_PATH to use an installed one instead of downloading.
import { build } from "rolldown"
import { downloadAndUnzipVSCode, runTests } from "@vscode/test-electron"
import { execFileSync } from "child_process"
import { mkdtempSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join, resolve } from "path"

const root = resolve(import.meta.dirname, "../..")
const vscodeExecutablePath = process.env.VSCODE_PATH ?? await downloadAndUnzipVSCode()
async function half(PART) {
    const dir = mkdtempSync(join(tmpdir(), "dbn-"))
    try {
        execFileSync("sqlite3", [join(dir, "shop.db"), "create table item(id integer primary key, name text); insert into item values(1,'first'),(2,null); create table bolt(id integer primary key, size text); insert into bolt values(1,'hexagon'); create table part(id integer primary key, name text not null, item_id int references item(id), price int not null default 5); insert into part values(1,'nut',1,3);"])
        const suite = join(dir, "suite.js")
        await build({ input: join(root, "test/vscode/suite.ts"), platform: "node", external: ["vscode"], logLevel: "warn", output: { file: suite, format: "cjs" } })
        await runTests({
            vscodeExecutablePath,
            extensionDevelopmentPath: process.env.EXT_PATH ?? root, // EXT_PATH: an unpacked .vsix
            extensionTestsPath: suite,
            extensionTestsEnv: { TEST_DIR: dir, PART },
            launchArgs: ["--user-data-dir", join(dir, "u"), "--extensions-dir", join(dir, "e"), "--remote-debugging-port=0", "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes"],
        })
    } catch (err) {
        console.error(err)
        process.exitCode = 1
    } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) }
}
await Promise.all((process.env.PART ?? "12").split("").map(half))
