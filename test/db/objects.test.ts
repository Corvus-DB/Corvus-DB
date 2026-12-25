import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Node } from "@/model/interface/node";
import type { ObjectNode } from "@/model/main/schemaObject";
import { connectionTo } from "@/provider/databaseFiles";
import { copyTable } from "@/service/copyTable";
import { searchDatabase } from "@/service/search";
import { answer, assert, child, connect, labels, mock, services } from "./helper";

const folder = mkdtempSync(join(tmpdir(), "corvusDB-")), at = (port: number, more: object) => ({ host: "127.0.0.1", port, password: "Passw0rd!", ...more });
interface Server { name: string; option: any; path?: string[]; types: Partial<Record<"id" | "text" | "stamp" | "json" | "bytes", string>>; sequences?: boolean; events?: boolean }
const SERVERS: Server[] = [
    { name: "mysql", option: at(33306, { dbType: "MySQL", user: "root" }), path: ["o_db"], types: { id: "int primary key auto_increment", json: "json" }, events: true },
    { name: "mariadb", option: at(33307, { dbType: "MariaDB", user: "root" }), path: ["o_db"], types: { id: "int primary key auto_increment", json: "json" }, events: true },
    { name: "postgres", option: at(35432, { dbType: "PostgreSQL", user: "postgres", database: "postgres" }), path: ["postgres", "o_db"], types: { id: "int generated always as identity primary key", json: "jsonb", bytes: "bytea" }, sequences: true },
    { name: "sql server", option: at(31433, { dbType: "SqlServer", user: "sa", database: "master", authType: "default", encrypt: true }), path: ["master", "o_db"], types: { id: "int identity primary key", text: "nvarchar(40)", stamp: "datetime2", json: "nvarchar(max)", bytes: "varbinary(9)" }, sequences: true },
    { name: "sqlite", option: { dbType: "SQLite", dbPath: join(folder, "o.db"), name: "o" }, types: { id: "integer primary key autoincrement" } },
    ...spawnSync("duckdb", ["--version"]).error ? [] : [{ name: "duckdb", option: { dbType: "DuckDB", dbPath: join(folder, "o.duckdb"), name: "o" }, path: ["main"], types: { id: "integer primary key", json: "varchar" }, sequences: true }],
];

for (const { name, option, path = [], types, sequences, events } of SERVERS) test(`${name}: search, copies, sequences and events`, async t => {
    const connection = await connect(option);
    let node: Node = connection;
    if (path.at(-1) == "o_db") {
        const home = path.length > 1 ? await child(connection, path[0]) : connection;
        await home.execute(name == "postgres" ? "drop schema if exists o_db cascade" : name == "sql server" ? "drop table if exists dbo.o_line, dbo.o_item, o_db.o_line_copy, o_db.o_line, o_db.o_item_copy2, o_db.o_item_copy, o_db.o_item; drop sequence if exists dbo.o_seq; drop sequence if exists o_db.o_seq; drop schema if exists o_db" : "drop database if exists o_db");
        await home.execute(name == "postgres" || name == "sql server" ? "create schema o_db" : "create database o_db");
    }
    for (const part of path) node = (await node.getChildren(true)).find(({ label }) => label == part)!;
    /** SQL Server has no current schema that could be changed. */
    const qualified = (sql: string) => name == "sql server" ? sql.replace(/\b(table|into|on|from|references|sequence) (o_)/g, "$1 o_db.$2") : sql;
    const text = types.text ?? "varchar(40)";
    for (const sql of [
        `create table o_item(id ${types.id}, name ${text} not null default 'x', seen ${types.stamp ?? "timestamp"} null, doc ${types.json ?? "text"}, raw ${types.bytes ?? "blob"}, price decimal(10,2)${name == "duckdb" ? "" : ", constraint o_price check (price < 1000)"})`,
        `create index o_name on o_item(name)`,
        ...[["Größe 100%", "2026-01-02 03:04:05", "{\"a\": \"Needle\"}", "12.5"], ["needle_1", null, null, "12"], ["neeXdle", null, null, null]].map(([name_, at_, doc, price], i) => {
            const quoted = [name_, at_, doc].map(value => value == null ? "null" : `${name == "sql server" ? "N" : ""}'${value}'`);
            return `insert into o_item(${name == "duckdb" ? "id, " : ""}name, seen, doc, price) values(${name == "duckdb" ? `${i + 1}, ` : ""}${quoted.join(", ")}, ${price})`;
        }),
        `create table o_line(no int, item_id int${name == "duckdb" ? "" : ", foreign key (item_id) references o_item(id)"})`, "insert into o_line values(12, 1)",
        ...sequences ? ["create sequence o_seq start with 5 increment by 2"] : [], ...events ? ["create event o_event on schedule every 1 day do delete from o_line where no < 0"] : [],
    ]) await node.execute(qualified(sql));
    const tables = await child(node, "Table"), table = async (label: string) => { await tables.getChildren(true); return child(tables, label); };

    await t.test("search", async () => {
        /** What the list shows once it is complete. */
        const search = async (text: string) => {
            mock.answers.inputBox = () => text;
            await searchDatabase(node);
            const pick = mock.quickPicks.at(-1);
            assert.equal(pick.busy, false);
            return pick;
        };
        const found = async (text: string) => (await search(text)).items.map(({ label, description = "" }: any) => `${label}: ${description}`);
        assert.deepEqual(await found("needle"), ["$(table) o_item: 1 in name, 1 in doc"]);
        assert.deepEqual(await found("needle_"), ["$(table) o_item: 1 in name"], "a sign that LIKE knows");
        assert.deepEqual(await found("0%"), ["$(table) o_item: 1 in name"]);
        assert.deepEqual(await found("Größe"), ["$(table) o_item: 1 in name"]);
        assert.deepEqual(await found("2026-01-02"), ["$(table) o_item: 1 in seen"]);
        assert.deepEqual(await found("it's"), ["Nothing found: "]);
        const numbers = await search("12"), [items, lines] = numbers.items;
        assert.match(items.description, /1 in price/);
        assert.match(lines.description, /^1 in no$/);
        const from = mock.posted.length;
        numbers.accept(items);
        const { type, content } = await answer(from, /^(DATA|ERROR)$/);
        assert.equal(type, "DATA", content.message);
        assert.ok(content.data.some((row: any) => row.name == "needle_1") && content.primaryKey == "id", "its rows can be edited");
        numbers.hide();
    });
    await t.test("copies", async () => {
        mock.answers.inputBox = options => options.value; mock.answers.information = "Execute";
        for (const [i, label] of ["o_item_copy", "o_item_copy2"].entries()) {
            mock.answers.quickPick = items => items[i];
            await copyTable(await table("o_item") as any);
            const [{ n }] = await node.execute<any[]>(`select count(*) as n from ${path.at(-1) == "o_db" ? "o_db." : ""}${label}`);
            assert.equal(Number(n), i ? 0 : 3, label);
        }
        assert.match(mock.warnings.at(-1)!, /CREATE TABLE/);
        const copy = await table("o_item_copy");
        if (name != "duckdb") {
            await node.execute(qualified("insert into o_item_copy(name, price) values('next', 1)"));
            const rows = await node.execute<any[]>(qualified("select id, name from o_item_copy order by id"));
            assert.deepEqual(rows.map(row => [Number(row.id), row.name]).at(-1), [4, "next"], "it goes on counting");
            await assert.rejects(node.execute(qualified("insert into o_item_copy(name, price) values('dear', 5000)"), undefined, false), "it has the check");
            const source = JSON.stringify((await (await import("@/service/definition")).definitionOf(copy)).definition);
            assert.match(source, /"columns":\["id"\]/); assert.match(source, /"name":"name"\}\]/, "and the index");
        }
        mock.answers.quickPick = items => items[0];
        await copyTable(await table("o_line") as any);
        assert.ok((await labels(tables)).includes("o_line_copy"));
    });
    if (sequences || events) await t.test("sequences and events", async () => {
        const kind = sequences ? "Sequence" : "Event", group = await child(node, kind), object = await child(group, sequences ? "o_seq" : "o_event") as ObjectNode;
        assert.deepEqual(await labels(group), [object.label], "not those of an identity");
        const source = await object.source();
        assert.match(source, sequences ? /CREATE SEQUENCE .*o_seq.*INCREMENT BY 2/is : /CREATE .*EVENT .*o_event.*EVERY 1 DAY/is);
        if (events) assert.equal(object.description, "every 1 day");
        for (const sql of source.split(";\n")) await node.execute(sql.replace(/;$/, "")); // it can be made again from that
        mock.answers.quickPick = () => "YES";
        object.drop();
        for (let i = 0; i < 100 && (await labels(group)).includes(object.label); i++) await sleep(20);
        assert.match((await labels(group)).join(), /has no/);
    });
});

test("a database file opens by what is in it", async () => {
    const path = join(folder, "clicked.db"), other = join(folder, "other.db");
    execFileSync("sqlite3", [path, "create table inside(id integer primary key)"]);
    writeFileSync(other, "something else, but long enough");
    assert.equal(await connectionTo(other, services), undefined);
    const node = (await connectionTo(path, services))!;
    assert.deepEqual([node.label, node.dbType, await labels(await child(node, "Table"))], ["clicked.db", "SQLite", ["inside"]]);
    assert.equal((await connectionTo(path, services))!.key, node.key, "the second time it is there");
});
