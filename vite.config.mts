import react from "@vitejs/plugin-react";
import { resolve } from "path";
import { defineConfig } from "vite";
import { notices } from "./notices.mjs";

/** The webviews: one page, whose features are loaded when the extension routes to them. */
export default defineConfig({
    root: resolve(import.meta.dirname, "src/webview"),
    base: "./",
    plugins: [react(), notices("webview")],
    resolve: { alias: { "@": resolve(import.meta.dirname, "src") } },
    build: { outDir: resolve(import.meta.dirname, "out/webview"), emptyOutDir: true, target: "chrome120" },
});
