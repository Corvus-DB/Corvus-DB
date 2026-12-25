import { defineConfig } from "rolldown";
import { external } from "./external.mjs";
import { notices } from "./notices.mjs";

export default defineConfig(({ watch }) => ({
    input: "src/extension.ts",
    platform: "node",
    external: ["vscode", ...external],
    plugins: [notices("host")],
    // Dynamic imports become their own chunks, so a client library is only loaded when it is used.
    output: { dir: "out/host", cleanDir: true, entryFileNames: "extension.js", chunkFileNames: "chunks/[name]-[hash].js", format: "cjs", minify: !watch, keepNames: true, sourcemap: true },
    resolve: { tsconfigFilename: "tsconfig.json" },
}));
