import { test } from "node:test";
import * as assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "@/extension";
import { ServiceManager } from "@/service/serviceManager";
import { hashesOf, openTools } from "@/service/tools/toolsPage";
import { buildTransfer, combine, planOf, readTransfer, safePath, writeQueries } from "@/service/tools/transfer";
import { byteSizes, encoders, fitBox, hslToRgb, labelOf, localTime, parseColor, parseTime, password, rgbToHsl, shades, toHex, toSvg, userName, type Encoding, type Rgb } from "@/webview/features/tools/logic";
import * as mock from "../vscode-mock";
import { contributes } from "../../package.json";

const node = (name: string, dbType = "MySQL"): any => ({ name, dbType, host: "h", password: "secret" });

test("connections are exported with their query files, and imported", () => {
    const storage = mkdtempSync(join(tmpdir(), "tools-")), other = mkdtempSync(join(tmpdir(), "tools-"));
    try {
        const files = { "1@@h@3306@shop/shop.sql": "select 1", "query/1@@h@3306@shop/old.sql": "select 2", "2@@h@1/b.sql": "no", "lite.sql": "select 3", "history.sql": "no", "1@@h@3306@shop/x.json": "no" };
        for (const [path, text] of Object.entries(files)) { mkdirSync(join(storage, path, ".."), { recursive: true }); writeFileSync(join(storage, path), text); }
        const config = { global: { 1: node("shop"), 2: node("crm"), 3: node("lite", "SQLite") }, workspace: { 1: node("local") } };
        const file = buildTransfer(config, ["global:1", "global:3"], storage, true);
        assert.deepEqual([Object.keys(file.global), Object.keys(file.workspace)], [["1", "3"], []]);
        assert.deepEqual(Object.keys(file.queries).sort(), ["1@@h@3306@shop/shop.sql", "lite.sql", "query/1@@h@3306@shop/old.sql"]);

        // those in the folder of the user get the path they would have here, next to one of the same name
        const outside = ["1@@h@3306@shop/shop.sql", "2@@h@1/c.sql"].map((path): [string, string] => [path, join(storage, "lite.sql")]);
        const withOthers = buildTransfer(config, ["global:1"], storage, true, outside).queries;
        assert.deepEqual([Object.keys(withOthers).sort(), withOthers["1@@h@3306@shop/shop 2.sql"]], [["1@@h@3306@shop/shop 2.sql", "1@@h@3306@shop/shop.sql", "query/1@@h@3306@shop/old.sql"], "select 3"]);

        const read = readTransfer(JSON.stringify(file), other), current = { global: { 1: node("old shop"), 9: node("mine") }, workspace: {} };
        assert.deepEqual(planOf(current, read), { added: ["lite"], replaced: ["shop"], removed: ["mine"], queries: 3 });
        assert.deepEqual(Object.keys(combine(current, read, false).global), ["1", "3", "9"]);
        assert.deepEqual(Object.keys(combine(current, read, true).global), ["1", "3"]);

        writeFileSync(join(other, "lite.sql"), "mine");
        assert.equal(writeQueries(other, read.queries, false), 2);
        assert.equal(readFileSync(join(other, "lite.sql"), "utf8"), "mine");
        assert.equal(writeQueries(other, read.queries, true), 3);
        assert.equal(readFileSync(join(other, "lite.sql"), "utf8"), "select 3");
    } finally { for (const folder of [storage, other]) rmSync(folder, { recursive: true }); }
});

test("nothing is imported outside the storage folder", () => {
    const base = mkdtempSync(join(tmpdir(), "tools-")), storage = join(base, "storage"), outside = join(base, "outside");
    try {
        mkdirSync(storage); mkdirSync(outside);
        symlinkSync(outside, join(storage, "1@@link"));
        symlinkSync(join(outside, "new.sql"), join(storage, "dead.sql"));
        assert.equal(safePath(storage, "1@@h/a b.sql"), join(storage, "1@@h/a b.sql"));
        for (const path of ["../a.sql", "1@@h/../../a.sql", "1@@h/../a.sql", "/etc/a.sql", "C:/a.sql", "1@@h\\..\\a.sql", "1@@link/a.sql", "1@@link/new/a.sql", "dead.sql", "", "a\0.sql"]) assert.throws(() => safePath(storage, path), /outside/, path);
        const file = (key: string, value: unknown, queries = {}) => JSON.stringify({ global: { [key]: value }, workspace: {}, queries });
        for (const text of ["[]", "{}", "x", file("1", null), file("../1", node("a")), file("1", node("a"), { "1@@h/a.sh": "" }), file("1", node("a"), { "2@@h/a.sql": "" }), file("1", node("a"), { "1@@link/a.sql": "" }), file("1", node("a"), { "1@@h/a.sql": 5 }), file("1", node("history", "SQLite"), { "history.sql": "" })])
            assert.throws(() => readTransfer(text, storage), text);
        assert.ok(!existsSync(join(outside, "a.sql")));
    } finally { rmSync(base, { recursive: true }); }
});

test("hashes", async () => {
    const hashes = await hashesOf([Buffer.from("a"), Buffer.from("bc")]);
    assert.deepEqual(Object.keys(hashes), ["MD5", "SHA-1", "SHA-256", "SHA-512"]);
    assert.equal(hashes.MD5, "900150983cd24fb0d6963f7d28e17f72");
    assert.equal(hashes["SHA-256"], "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("encoding there and back", () => {
    const text = "Grüße 😀 a+b=c & 100%\n";
    for (const kind of ["base64", "url", "unicode"] as Encoding[]) assert.equal(encoders[kind].decode(encoders[kind].encode(text)), text, kind);
    assert.equal(encoders.base64.encode("é"), "w6k=");
    assert.equal(encoders.unicode.encode("é😀"), "\\u00e9\\ud83d\\ude00");
    assert.equal(encoders.unicode.decode("\\u{1f600}"), "😀");
    assert.throws(() => encoders.base64.decode("not base64!"));
});

test("sizes, passwords and names", () => {
    assert.deepEqual([0, 999, 1000, 1536, 1024 ** 3].map(byteSizes).map(size => `${size.decimal} ${size.binary}`), ["0 B 0 B", "999 B 999 B", "1 kB 1000 B", "1.54 kB 1.5 KiB", "1.07 GB 1 GiB"]);
    for (let i = 0; i < 50; i++) assert.match(password(4, ["lower", "upper", "digits", "symbols"]), /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^\w]|.*_).{4}$/);
    assert.match(password(20, ["digits"]), /^\d{20}$/);
    assert.equal(password(8, []), "");
    assert.match(userName(), /^[a-z]+_[a-z]+\d{3}$/);
});

test("times", () => {
    const iso = (text: string, unit: any = "auto", utc = true) => parseTime(text, unit, utc)?.toISOString();
    assert.equal(iso("1700000000"), "2023-11-14T22:13:20.000Z");
    assert.equal(iso("1700000000000"), "2023-11-14T22:13:20.000Z");
    assert.equal(iso("5000", "ms"), "1970-01-01T00:00:05.000Z");
    for (const text of ["2026-01-02 03:04:05", "2026-01-02T03:04:05"]) assert.equal(iso(text), "2026-01-02T03:04:05.000Z");
    assert.equal(iso("2026-01-02"), "2026-01-02T00:00:00.000Z");
    assert.equal(iso("2026-01-02T03:04:05+02:00", "auto", false), "2026-01-02T01:04:05.000Z");
    assert.equal(localTime(parseTime("2026-01-02 03:04:05", "auto", false)!), "2026-01-02 03:04:05");
    assert.equal(parseTime("tomorrow-ish", "auto", false), null);
});

test("colors", () => {
    assert.deepEqual(["#f80", "ff8800", "rgb(255, 136, 0)", "hsl(32, 100%, 50%)"].map(text => toHex(parseColor(text)!)), ["#ff8800", "#ff8800", "#ff8800", "#ff8800"]);
    assert.deepEqual(["", "#12", "rgb(300,0,0)", "red"].map(parseColor), [null, null, null, null]);
    for (const color of [[0, 0, 0], [255, 255, 255], [12, 200, 99], [0, 120, 212]] as Rgb[]) hslToRgb(rgbToHsl(color)).forEach((part, i) => assert.ok(Math.abs(part - color[i]) <= 3, `${color}`));
    assert.deepEqual(shades([0, 100, 200])[4], [0, 100, 200]);
});

test("a crop stays inside the image", () => {
    assert.deepEqual(fitBox({ x: -5, y: 90, w: 50, h: 30 }, null, 100, 100), { x: 0, y: 70, w: 50, h: 30 });
    assert.deepEqual(fitBox({ x: 0, y: 0, w: 500, h: 1 }, 16 / 9, 160, 45), { x: 0, y: 0, w: 80, h: 45 });
});

test("drawings are escaped", () => {
    const shape = { id: 1, x: 1, y: 2, w: 30, h: 10, fill: "#fff", stroke: "#000", strokeWidth: 2, text: "<script>&\"" };
    const svg = toSvg([{ ...shape, kind: "ellipse" }, { ...shape, kind: "text", fill: `"><script>` }], 100, 50);
    assert.ok(!svg.includes("<script"));
    assert.match(svg, /<ellipse cx="16" cy="7" rx="15" ry="5" fill="#fff" stroke="#000" stroke-width="2"\/>/);
});

test("names of settings", () => {
    assert.deepEqual(["corvusDB.highlightSQLBlock", "corvusDB.result.rowHeight", "corvusDB.disableSqlCodeLen", "corvusDB.result.sqlBox"].map(labelOf), ["Highlight SQL block", "Row height", "Disable SQL code lens", "SQL box"]);
});

/** What the page always hears back about. */
const ANSWERED = /^(route-tools|set|chooseImport|compress)$/;

test("the page: settings, export, import and TinyPNG", async () => {
    new ServiceManager(mock.context).init();
    const secrets = new Map<string, string>(), folder = mkdtempSync(join(tmpdir(), "tools-")), realFetch = globalThis.fetch;
    mock.context.extension = { id: "a.b", packageJSON: { contributes } };
    mock.context.secrets = { get: async (key: string) => secrets.get(key), store: async (key: string, value: string) => { secrets.set(key, value); }, delete: async (key: string) => { secrets.delete(key); } };
    mock.workspace.onDidChangeConfiguration = () => ({ dispose() { } });
    const settle = () => new Promise(resolve => setTimeout(resolve, 120));
    const last = (type: string) => mock.posted.filter(message => message.type == type).at(-1)?.content;
    const key = "corvusDB.connections";
    try {
        await mock.context.globalState.update(key, { 1: node("shop"), 2: node("crm") });
        openTools();
        const panel = mock.panels.at(-1), send = async (type: string, content?: unknown) => {
            const before = mock.posted.length;
            panel.send({ type, content });
            for (let i = 0; i < 40 && mock.posted.length == before && ANSWERED.test(type); i++) await settle(); // a busy computer takes longer
            await settle();
        };
        await send("route-tools");
        assert.deepEqual(last("settings").map((section: any) => section.title), contributes.configuration.map(section => section.title));
        assert.deepEqual(last("connections").map((connection: any) => connection.name), ["shop", "crm"]);
        assert.ok(!JSON.stringify(last("connections")).includes("secret"), "passwords stay in the host");
        await send("set", { key: "editor.fontSize", value: 1 });
        assert.match(last("error"), /no setting editor.fontSize/);

        const file = join(folder, "connections.json");
        mock.answers.saveDialog = mock.Uri.file(file);
        await send("export", { ids: ["global:1"], queries: true });
        const written = () => { try { return JSON.parse(readFileSync(file, "utf8")); } catch { return undefined; } };
        for (let i = 0; i < 40 && !written(); i++) await settle(); // a busy computer takes longer
        assert.equal(written().global[1].password, "secret");

        await mock.context.globalState.update(key, { 2: node("crm") });
        mock.window.showOpenDialog = async () => [mock.Uri.file(file)];
        await send("chooseImport");
        assert.deepEqual([last("importPlan").added, last("importPlan").removed], [["shop"], ["crm"]]);
        await send("import", { overwrite: false, queries: true });
        assert.deepEqual(Object.keys(mock.context.globalState.get(key)), ["1", "2"]);
        await send("chooseImport");
        await send("import", { overwrite: true, queries: true });
        assert.deepEqual(Object.keys(mock.context.globalState.get(key)), ["1"]);
        writeFileSync(file, "{}");
        await send("chooseImport");
        assert.match(last("error"), /connections.json cannot be imported/);
        await send("import", { overwrite: true, queries: true });
        assert.deepEqual(Object.keys(mock.context.globalState.get(key)), ["1"], "a file that cannot be read changes nothing");

        const asked: string[] = [];
        let output = "https://api.tinify.com/output/x";
        globalThis.fetch = (async (url: string, { method }: any) => { asked.push(url); return method ? { json: async () => ({ output: { url: output } }) } : { ok: true, arrayBuffer: async () => new Uint8Array([1, 2]).buffer }; }) as any;
        await send("compress", "AAAA");
        assert.match(last("error"), /key first/);
        await send("tinyKey", "k");
        await send("compress", "AAAA");
        assert.equal(last("compressed"), "AQI=");
        output = "https://evil.example/x";
        await send("compress", "AAAA");
        assert.match(last("error"), /not its own/);
        assert.deepEqual(asked, ["https://api.tinify.com/shrink", "https://api.tinify.com/output/x", "https://api.tinify.com/shrink"]);
    } finally { globalThis.fetch = realFetch; mock.answers.saveDialog = undefined; rmSync(folder, { recursive: true }); }
});
