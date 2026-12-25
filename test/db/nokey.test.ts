import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Node } from "@/model/interface/node";
import { deleteSql, rowCheck, updateSql, type Target } from "@/shared/sql";
import { answer, assert, child, connect, mock, run } from "./helper";

/** A table without a primary key: a row is found by the values it had. */
async function byValues(node: Node, types: string, values: [string, string]) {
    await node.execute("drop table if exists nokey");
    await node.execute(`create table nokey(${types})`);
    for (const value of [values[0], values[1], values[1]]) await node.execute(`insert into nokey values(${value})`);
    const { tab, content } = await run("select * from nokey", node);
    assert.equal(content.byValues, true);
    const target: Target = { dbType: node.dbType, database: content.database, table: content.table, tableRef: content.tableRef, columns: content.columnList, primaryKeys: [], byValues: true };
    const send = async (statement: string, rows: any[]) => {
        const from = mock.posted.length;
        mock.resultsView.send({ type: "mutate", tab, content: { statements: [statement], checks: [rowCheck(target, rows)] } });
        const { type, content } = await answer(from, /^MUTATE/);
        return type == "MUTATED" ? "" : content.message as string;
    };
    const rows = async () => (await run("select * from nokey", node)).content.data as any[];
    const [one, twin] = [content.data.find((row: any) => row.name == "one"), content.data.find((row: any) => row.name != "one")];
    const change = updateSql(target, one, { name: "it's" });
    assert.equal(await send(change, [one]), "", change);
    assert.equal((await rows()).filter(row => row.name == "it's").length, 1);
    assert.match(await send(updateSql(target, one, { name: "x" }), [one]), /not there any more/);
    assert.match(await send(deleteSql(target, [twin]), [twin]), /2 rows have these values/);
    assert.equal((await rows()).length, 3, "nothing was changed");
    assert.equal(await send(deleteSql(target, [twin, twin]), [twin, twin]), "", "both of them");
    assert.deepEqual((await rows()).map(row => row.name), ["it's"]);
    await node.execute("drop table nokey");
}

test("postgres without a primary key", async () => byValues(await child(await child(await connect({ dbType: "PostgreSQL", host: "127.0.0.1", port: 35432, user: "postgres", password: "Passw0rd!", database: "postgres" }), "postgres"), "public"),
    "n int, name text, at timestamptz, day date, ok boolean, price numeric(20,5), doc json, tags text[], b bytea, f real", ["1, 'one', '2026-01-02 03:04:05.123456+00', '2026-01-02', true, 1.10000, '{\"a\":1}', '{a}', '\\x00', 0.1", "null, 'two', null, null, null, null, null, null, null, null"]));
test("mysql without a primary key", async () => byValues(await child(await connect({ dbType: "MySQL", host: "127.0.0.1", port: 33306, user: "root", password: "Passw0rd!" }), "shop"),
    "n bigint, name varchar(20), at datetime(6), stamp timestamp null, day date, ok bit(1), flag tinyint(1), kind enum('a','b'), price decimal(20,5), doc json, b blob, f float, t time(3), y year, note text", ["9007199254740993, 'one', '2026-01-02 03:04:05.123456', '2026-01-02 03:04:05', '2026-01-02', 1, 1, 'a', 1.1, '{\"a\":1}', x'00', 0.1, '03:04:05.123', 2026, 'a\\\\b'", "null, 'two', null, null, null, null, null, null, null, null, null, null, null, null, null"]));
test("sql server without a primary key", async () => byValues(await child(await child(await connect({ dbType: "SqlServer", host: "127.0.0.1", port: 31433, user: "sa", password: "Passw0rd!", database: "master", authType: "default", encrypt: true }), "master"), "dbo"),
    "n bigint, name nvarchar(20), at datetime2(7), old datetime, day date, ok bit, price decimal(20,5), u uniqueidentifier, b varbinary(9), note ntext", ["9007199254740993, 'one', '2026-01-02 03:04:05.123', '2026-01-02 03:04:05.123', '2026-01-02', 1, 1.1, 'E24CBD7F-7F6A-4C44-AFDC-6F4B0E6C1F9A', 0x00, 'a'", "null, 'two', null, null, null, null, null, null, null, null"]));
test("sqlite without a primary key", async () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), "corvusDB-")), "a.db");
    execFileSync("sqlite3", [dbPath, "create table other(a)"]);
    await byValues(await connect({ dbType: "SQLite", dbPath, name: "nokey" }), "n integer, name text, at datetime, price numeric, b blob", ["1, 'one', '2026-01-02 03:04:05', 1.5, x'00'", "null, 'two', null, null, null"]);
});
