import { afterEach, test } from "node:test";
import * as assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import "@/extension";
import { ConnectionManager } from "@/service/connectionManager";
import { encode, render } from "@/service/export/exportService";
import { importSql, parseFile } from "@/service/import/rowsImport";
import { QueryUnit } from "@/service/queryUnit";
import { QueryPage } from "@/service/result/query";
import { ServiceManager } from "@/service/serviceManager";
import * as mock from "../vscode-mock";

const services = new ServiceManager(mock.context);
services.init();
const { getConnection, stop } = ConnectionManager;
let ran: string[] = [], hold: Promise<unknown> | undefined;
/** Answers selects with a row, "nope" with an error and the rest with a count. */
const connection: any = {
    query: async (sql: string, done: any) => {
        ran.push(sql);
        await hold;
        if (/nope/.test(sql)) done(new Error("no"));
        else if (/^\s*select/i.test(sql)) done(null, [{ a: 1 }], [{ name: "a" }]);
        else done(null, { affectedRows: 2 });
    },
};
ConnectionManager.getConnection = (async () => connection) as any;
afterEach(() => { ran = []; hold = undefined; mock.posted.length = 0; mock.config.confirmUnsafeQuery = false; mock.answers.warning = undefined; });
const node = async () => {
    await mock.context.globalState.update("corvusDB.connections", { 1: { key: "1", host: "h", port: 1, dbType: "MySQL", name: "shop" } });
    return ((await services.provider.getConnectionNodes())[0] as any).databaseNode("orders");
};
const shown = () => mock.posted.filter(({ type }) => !["RUN", "STYLE", "TRANSACTIONS"].includes(type)).map(({ type, tab }) => `${type} ${tab}`);
const say = (type: string, tab: string, content?: any) => { mock.resultsView.send!({ type, tab, content }); return new Promise(resolve => setTimeout(resolve, 5)); };

test("a query takes over the last tab, unless that is pinned or a new one is asked for", async () => {
    const at = await node(), run = (option = {}) => QueryUnit.runQuery("select 1", at, option);
    await run();
    await run();
    await say("pin", "query-1", true);
    await run();
    await run({ newTab: true });
    await run();
    await say("pin", "query-1", false);
    await say("close", "query-2");
    await run();
    assert.deepEqual(shown(), ["DATA query-1", "DATA query-1", "DATA query-2", "DATA tab-3", "DATA query-2", "DATA query-1"]);
});

test("a script shows one tab per result, and stops at an error", async () => {
    const at = await node();
    await QueryUnit.runQuery("select 1; update a set b = 1 where c; select ';'; insert into a values (1)", at, { viewId: "s" });
    assert.deepEqual(shown(), ["DATA s", "DATA s.2", "DML s.3"]);
    assert.equal(mock.posted.at(-1)!.content.affectedRows, 4);
    mock.posted.length = ran.length = 0;
    await QueryUnit.runQuery("insert into a values (1); nope; select 2", at, { viewId: "s" });
    assert.deepEqual([shown(), ran.length], [["ERROR s"], 2]);
    assert.match(mock.posted.at(-1)!.content.message, /^no\n\nThe statement before it went through/);
    ran.length = 0;
    await QueryUnit.runQuery("begin select 1; end", at, { viewId: "s" });
    assert.deepEqual(ran, ["begin select 1; end"]);
});

test("a select without a limit is read in pages, and as it was written when the server does not take that", async () => {
    const at = await node();
    await QueryUnit.runQuery("select * from a", at, { viewId: "l" });
    await QueryUnit.runQuery("select nope from a", at, { viewId: "l" });
    await QueryUnit.runQuery("select * from a\\G", at, { viewId: "l" });
    assert.deepEqual(ran.filter(sql => /from a/.test(sql)), ["select * from a LIMIT 0,100", "select nope from a LIMIT 0,100", "select nope from a", "select * from a LIMIT 0,100"]);
    assert.equal(mock.posted.at(-1)!.content.flipped, true);
});

test("a panel that opens later gets the query as it was written", async () => {
    await QueryUnit.runQuery("select * from a", await node(), { viewId: "late" });
    mock.posted.length = 0;
    await say("route-results", "");
    const { sql, base } = mock.posted.find(({ tab }) => tab == "late")!.content;
    assert.deepEqual([sql, base], ["select * from a LIMIT 0,100", "select * from a"]);
});

test("an update of every row asks first", async () => {
    mock.config.confirmUnsafeQuery = true;
    const at = await node();
    await QueryUnit.runQuery("delete from a", at);
    assert.equal(ran.length, 0);
    mock.answers.warning = "Run anyway";
    await QueryUnit.runQuery("delete from a", at);
    assert.equal(ran.length, 1);
});

test("a stopped query shows no result", async () => {
    let end = (_?: unknown) => { }, stopped = false;
    hold = new Promise(resolve => { end = resolve; });
    ConnectionManager.stop = async () => { stopped = true; };
    const running = QueryUnit.runQuery("select 1; select 2", await node(), { viewId: "x" });
    await new Promise(resolve => setTimeout(resolve, 5));
    await say("stop", "x");
    end();
    await running;
    ConnectionManager.stop = stop;
    assert.deepEqual([shown(), stopped, ran], [["STOPPED x"], true, ["select 1"]]);
});

test("tabs come back after a restart, and connect when they are used", async () => {
    const page = QueryPage as any, before = page.sessions;
    await QueryUnit.runQuery("select 7 from b", await node(), { viewId: "query-41" });
    await say("pin", "query-41", true);
    Object.assign(page, { sessions: new Map(), restored: false });
    mock.posted.length = 0;
    try {
        assert.equal(QueryPage.tabFor(true), "tab-42");
        const [saved] = [...page.sessions.values()].filter((session: any) => session.id == "query-41");
        assert.deepEqual([saved.node, saved.pinned, saved.last.type, saved.last.content.sql, saved.last.content.place], [undefined, true, "RESTORED", "select 7 from b", "orders"]);
        await say("execute", "query-41", { sql: "select 7 from b" });
        assert.equal(saved.node.schema, "orders");
        assert.deepEqual(shown(), ["DATA query-41"]);
    } finally { page.sessions = before; }
});

test("rows from files", async () => {
    const rows = [{ id: "1", name: "a" }, { id: "2", name: "" }];
    assert.deepEqual(await parseFile(Buffer.from("id;name\n1;a\n\n2;\n"), ".csv"), rows);
    assert.deepEqual(await parseFile(Buffer.from('{"id":1}\n{"id":2}\n'), ".json"), [{ id: 1 }, { id: 2 }]);
    await assert.rejects(parseFile(Buffer.from("[1]"), ".json"), /list of objects/);
    assert.deepEqual(await parseFile(await render("xlsx", rows, ["id", "name"], {}, "MySQL") as Buffer, ".xlsx"), rows);
    assert.deepEqual(await parseFile(await encode("id,name\r\n1,\u4e2d", "gbk") as Buffer, ".csv", "gbk"), [{ id: "1", name: "\u4e2d" }]);
    const target = { dbType: "MySQL", table: "item", columns: [{ name: "id", type: "int" }, { name: "title" }], primaryKeys: [{ name: "id" }] }, mapping = { id: "id", title: "name" };
    assert.deepEqual(importSql(rows, { target, mapping, upsert: true, emptyIsNull: true }), ["INSERT INTO item (id, title) VALUES (1, 'a') ON DUPLICATE KEY UPDATE title = VALUES(title)", "INSERT INTO item (id, title) VALUES (2, NULL) ON DUPLICATE KEY UPDATE title = VALUES(title)"]);
    assert.deepEqual(importSql(rows.slice(1), { target, mapping, skipKey: true }), ["INSERT INTO item (title) VALUES ('')"]);
    assert.throws(() => importSql(rows, { target, mapping: { id: "id" }, skipKey: true }), /at least one column/);
});

test("exports: parquet, flipped, and some rows to a file", async () => {
    const { parquetReadObjects } = await import("hyparquet");
    const rows = [{ n: 1, t: "a", b: { type: "Buffer", data: [1, 2] } }, { n: null, t: { x: 1 }, b: null }];
    const file = await render("parquet", rows, ["n", "t", "b"], {}, "MySQL") as Buffer;
    const read: any[] = await parquetReadObjects({ file: Uint8Array.from(file).buffer, utf8: false });
    assert.deepEqual([read[0].n, read[0].t, [...read[0].b], read[1].n, read[1].t, read[1].b], [1, "a", [1, 2], null, '{"x":1}', null]);
    const typed = await parseFile(await render("xlsx", [{ n: "1.50", s: "7" }, { n: "9007199254740993", s: "x" }], ["n", "s"], { columnList: [{ name: "n", type: "decimal(20,2)" } as any] }, "MySQL") as Buffer, ".xlsx");
    assert.deepEqual(typed, [{ n: 1.5, s: "7" }, { n: "9007199254740993", s: "x" }]);
    assert.equal(await render("csv", rows, ["n"], {}, "MySQL", { flipped: true, delimiter: ";", header: false }), "n;1;\r\n");

    const { readFileSync } = await import("node:fs"), out = join(mkdtempSync(join(tmpdir(), "corvusDB-")), "rows.csv");
    mock.answers.saveDialog = mock.Uri.file(out);
    writeFileSync(out, "");
    connection.query = (_: string, done: any) => done(null, [{ a: 1, b: "x" }, { a: 2, b: "y" }], [{ name: "a" }, { name: "b" }]);
    await QueryUnit.runQuery("select a, b from t", await node(), { viewId: "e" });
    mock.posted.length = 0;
    await say("export", "e", { type: "csv", unlimited: false, rows: [1], columns: ["b"] });
    for (let i = 0; i < 100 && !mock.posted.length; i++) await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(readFileSync(out, "utf8"), "b\r\ny\r\n");
    ConnectionManager.getConnection = getConnection;
});

test("only web links are opened, as they are written", async () => {
    for (const url of ["https://a.com/x%2Fy?s=a%2Bb", "command:workbench.action.quit", "file:///etc/passwd", "vscode://x/y", { scheme: "command" }]) await say("openLink", "", url);
    assert.deepEqual(mock.env.opened, ["https://a.com/x%2Fy?s=a%2Bb"]);
});
