import { test } from "node:test";
import * as assert from "node:assert/strict";
import "@/extension"; // resolves the import cycles in the order vscode does
import { DatabaseType } from "@/common/constants";
import { activeFirst, DatabasePicker } from "@/provider/databasePicker";
import { render } from "@/service/export/exportService";
import { coerceLike, refineEs } from "@/shared/sql";
import { SERVERS } from "@/shared/servers";
import { cellText, foldsOf, visibleRows } from "@/webview/features/results/rows";
import { existsSync, readFileSync } from "fs";
import { join } from "path";
import { ConnectionManager } from "@/service/connectionManager";
import { ServiceManager } from "@/service/serviceManager";
import * as mock from "../vscode-mock";
import { inputOf } from "@/shared/cells";
import { askWhereToSave } from "@/common/saveDialog";

test("the form for a row knows what a column needs", () => {
    const of = (type: string, more: object = {}, dbType = "MySQL") => { const { kind, choices, filled, required, empty } = inputOf({ name: "a", type, nullable: "NO", ...more } as any, dbType); return [kind, choices?.join("|"), filled, required, empty]; };
    assert.deepEqual(of("enum('a','it''s')"), ["choice", "a|it's", undefined, true, ""]);
    assert.deepEqual(of("boolean", { nullable: "YES", defaultValue: "NULL" }), ["bool", "1|0", undefined, false, "NULL when empty"]);
    assert.deepEqual(of("integer", { defaultValue: "nextval('x'::regclass)" }), ["number", undefined, "empty", false, "filled by the server"]);
    assert.deepEqual(of("timestamp", { defaultValue: "CURRENT_TIMESTAMP", extra: "DEFAULT_GENERATED on update CURRENT_TIMESTAMP" }), ["datetime", undefined, "empty", false, "default CURRENT_TIMESTAMP"]);
    assert.deepEqual(of("timestamp with time zone"), ["datetime", undefined, undefined, true, ""]);
    assert.deepEqual(of("int", { extra: "VIRTUAL GENERATED" }), ["number", undefined, "always", false, "computed by the server"]);
    assert.equal(of("String", {}, "ClickHouse")[3], false);
});

test("the active connection is on top, the rest is sorted", () => {
    const names = ["shop 10", "beta", "shop 2", "Alpha", "zeta"];
    assert.deepEqual(activeFirst(names, name => name, name => name == "shop 2"), ["shop 2", "Alpha", "beta", "shop 10", "zeta"]);
    assert.deepEqual(activeFirst(names, name => name, () => false), ["Alpha", "beta", "shop 2", "shop 10", "zeta"]);
});
test("exports", async () => {
    const rows = [{ id: 1, name: "a,\"b\"\nc" }, { id: 2, name: null }], names = ["id", "name"];
    assert.equal(await render("csv", rows, names, {}, "MySQL"), 'id,name\r\n1,"a,""b""\nc"\r\n2,\r\n');
    assert.equal(await render("sql", [{ id: 1, name: "it's" }], names, { table: "item" }, "PostgreSQL"), `INSERT INTO "item" ("id", "name") VALUES (1, 'it''s');\n`);
    assert.deepEqual(JSON.parse(await render("json", rows, names, {}, "MySQL") as string), rows);
    assert.equal((await render("xlsx", rows, names, {}, "MySQL") as Buffer).subarray(0, 2).toString(), "PK");
});
test("rows filtered and sorted in the grid", () => {
    const rows = [{ n: 10, s: "b" }, { n: 9, s: null }, { n: 100, s: "abc" }];
    assert.deepEqual(visibleRows(rows, ""), [0, 1, 2]);
    assert.deepEqual(visibleRows(rows, "", {}, { column: "n", descending: false }), [1, 0, 2]);
    assert.deepEqual(visibleRows(rows, "", { n: ">=10" }), [0, 2]);
    assert.deepEqual(visibleRows(rows, "", { s: "null" }), [1]);
    assert.deepEqual(visibleRows(rows, "", { s: "%B%" }), [0, 2]);
    assert.deepEqual(visibleRows(rows, "ab"), [2]);
});
test("cells", () => {
    assert.deepEqual([null, 0, { a: 1 }, { type: "Buffer", data: [1] }, { type: "Buffer", data: [202, 254] }].map(cellText), ["", "0", '{"a":1}', "1", "0xcafe"]);
    assert.deepEqual([coerceLike(5, "6"), coerceLike("5", "6"), coerceLike(true, "false"), coerceLike({}, '{"a":1}'), coerceLike(5, null)], [6, "6", false, { a: 1 }, null]);
});
test("elasticsearch filters", () => {
    const query = JSON.parse(refineEs('GET /item/_search\n{"size":5}', { a: ">3", b: "!x" }, { column: "a", descending: true }).split("\n")[1]);
    assert.deepEqual(query, { size: 5, query: { bool: { must: [{ range: { a: { gt: "3" } } }], must_not: [{ match: { b: "x" } }] } }, sort: [{ a: { order: "desc" } }] });
});
test("every server has an icon and unique fields", () => {
    assert.equal(SERVERS.length, Object.keys(DatabaseType).length);
    for (const { type, fields } of SERVERS) {
        assert.ok(existsSync(join(process.env.EXT_ROOT!, "resources/servers", `${type}.svg`)), `icon of ${type}`);
        const keys = fields.filter(field => !field.visible).map(field => field.key);
        assert.equal(new Set(keys).size, keys.length, type);
    }
});
test("the readme names every database", () => {
    const readme = readFileSync(join(process.env.EXT_ROOT!, "README.md"), "utf8").toLowerCase();
    const databases = SERVERS.filter(({ category }) => ["Relational", "Embedded", "Analytics", "NoSQL"].includes(category));
    assert.deepEqual(databases.filter(({ label }) => !readme.includes(label.toLowerCase())).map(({ label }) => label), []);
});

test("open database asks for the connection, then its database, the active ones on top", async () => {
    new ServiceManager(mock.context);
    const opened: string[] = [], prompts: string[][] = [];
    const server = (label: string, databases: string[]): any => {
        const connection: any = { key: label, label, host: "h", dbType: "MySQL", contextValue: "connection" };
        connection.getChildren = async () => databases.map(name => ({ ...connection, label: name, schema: name, contextValue: "database", parent: connection, newQuery: () => opened.push(`${label}/${name}`) }));
        return connection;
    };
    const connections = [server("zeta", ["b", "a"]), server("Beta", ["x"]), server("alpha", ["shop", "crm", "Audit"])];
    const picker = new DatabasePicker({ provider: { getConnectionNodes: async () => connections } } as any);
    const answer = (...choices: string[]) => mock.answers.quickPick = async (items: any) => {
        const nodes = (await items).filter((item: any) => item.node), choice = choices.shift();
        prompts.push(nodes.map((item: any) => item.node.label));
        return nodes.find((item: any) => item.node.label == choice);
    };
    try {
        answer("alpha", "shop");
        await picker.open();
        answer("alpha", "crm");
        await picker.open();
    } finally { mock.answers.quickPick = undefined; }
    assert.deepEqual(prompts, [["alpha", "Beta", "zeta"], ["Audit", "crm", "shop"], ["alpha", "Beta", "zeta"], ["shop", "Audit", "crm"]]);
    answer("zeta", "b");
    await picker.open();
    answer("Beta");
    await picker.open();
    mock.answers.quickPick = undefined;
    assert.deepEqual(prompts.at(-2), ["zeta", "alpha", "Beta"]);
    assert.deepEqual(opened, ["alpha/shop", "alpha/crm", "zeta/b"]);

    // running a query asks only when no database is active
    ConnectionManager.activeNode = undefined!;
    await assert.rejects(() => picker.active(), { message: "Cancelled" });
    answer("alpha", "crm");
    assert.equal((await picker.active()).label, "crm");
    mock.answers.quickPick = () => { throw new Error("it asks again"); };
    assert.equal((await picker.active()).label, "crm");
    mock.answers.quickPick = undefined;
});
test("what can be folded in the JSON view", () => {
    const lines = JSON.stringify([{ a: [], b: [1, { c: "}" }], d: "{" }], null, 2).split("\n");
    assert.deepEqual([...foldsOf(lines)].sort((a, b) => a[0] - b[0]).map(([from, to]) => lines[from].trim() + lines[to].trim()), ["[]", "{}", '"b": [],', "{}"]);
});
test("a file is saved next to the last one", async () => {
    const asked: string[] = [], ask = mock.window.showSaveDialog;
    mock.window.showSaveDialog = async ({ defaultUri }: any) => { asked.push(defaultUri.fsPath); return mock.answers.saveDialog; };
    mock.answers.saveDialog = mock.Uri.file("/some/where/x.csv");
    await askWhereToSave("a/b.csv"); await askWhereToSave("c.csv");
    mock.window.showSaveDialog = ask; mock.answers.saveDialog = undefined;
    assert.match(asked[0], /[/\\]a_b\.csv$/);
    assert.equal(asked[1], join("/some/where", "c.csv"));
});
