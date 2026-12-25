import { test } from "node:test";
import { invoke, prepare, type Input } from "@/service/aiTools";
import { assert, child, connect, mock } from "./helper";
import type { Node } from "@/model/interface/node";

const PASSWORD = "Passw0rd!";
const ask = async (tool: string, input: Input = {}) => JSON.parse(await invoke(`corvusDB_${tool}`, input));

const SERVERS: [name: string, option: object, path: string[], where: Input, sideEffect?: string][] = [
    ["mysql", { dbType: "MySQL", port: 33306, user: "root" }, ["shop"], { database: "shop" }],
    ["postgres", { dbType: "PostgreSQL", port: 35432, user: "postgres", database: "postgres" }, ["postgres", "public"], {}, "select ai_sneaky()"],
    ["sql server", { dbType: "SqlServer", port: 31433, user: "sa", database: "master", authType: "default", encrypt: true }, ["master", "dbo"], { database: "master" }],
];
for (const [name, option, path, where, sideEffect] of SERVERS) test(`${name}: an AI looks around, and changes nothing unasked`, async () => {
    const label = `ai ${name}`, connection = await connect({ host: "127.0.0.1", password: PASSWORD, name: label, ...option });
    let owner: Node = connection;
    for (const part of path) owner = await child(owner, part);
    await owner.execute("drop table if exists ai_note").catch(() => { }); await owner.execute("create table ai_note(id int primary key, body varchar(2000))");
    for (let i = 1; i <= 5; i++) await owner.execute(`insert into ai_note values (${i}, '${"x".repeat(i == 1 ? 900 : i)}')`);
    if (sideEffect) await owner.execute("create or replace function ai_sneaky() returns int language plpgsql as $$ begin delete from ai_note; return 1; end $$");

    const listed = await ask("list_databases");
    assert.ok(listed.connections.some((each: any) => each.name == label && each.readOnly));
    assert.ok(!JSON.stringify(listed).includes(PASSWORD) && !JSON.stringify(listed).includes("127.0.0.1"));
    assert.ok((await ask("list_databases", { connection: label })).databases.includes(path[0]));
    const at = { connection: label, ...where };
    assert.ok((await ask("list_tables", at)).tables.some((table: any) => table.name == "ai_note"));
    const { columns } = await ask("list_tables", { ...at, table: "AI_NOTE" });
    assert.deepEqual(columns.map((column: any) => [column.name, column.nullable]), [["id", false], ["body", true]]);

    const some = await ask("run_query", { ...at, sql: "select id, body from ai_note", maxRows: 2 });
    assert.deepEqual([some.columns, some.rows.length], [["id", "body"], 2]);
    assert.match(some.note, /first 2 rows/); assert.match(some.rows.find((row: any) => row.id == 1)?.body ?? "… (900 characters)", /… \(900 characters\)$/);
    assert.equal((await ask("run_query", { ...at, sql: "select id from ai_note" })).note, undefined);

    // not allowed: a change, two statements, and where the server can tell also what a function does
    const asked = mock.warnings.length, count = async () => Number(Object.values((await owner.execute<any[]>("select count(*) as n from ai_note"))[0])[0]);
    mock.answers.warning = "Run";
    await assert.rejects(ask("run_query", { ...at, sql: "delete from ai_note" }), /corvusDB\.aiTools/);
    await assert.rejects(ask("run_query", { ...at, sql: "select 1; delete from ai_note" }), /one statement/);
    if (sideEffect) await assert.rejects(ask("run_query", { ...at, sql: sideEffect }), /read-only transaction/);
    await assert.rejects(ask("run_query", { ...at, sql: "select * from ai_missing" }), /ai_missing/);
    await assert.rejects(ask("list_tables", { ...at, database: "nowhere" }), /There are: .*\w/);
    assert.deepEqual([await count(), mock.warnings.length], [5, asked]);

    // allowed: asked about each time
    mock.config.aiTools = "change"; mock.answers.warning = undefined;
    try {
        await assert.rejects(ask("run_query", { ...at, sql: "delete from ai_note where id = 5" }), /does not want/);
        assert.match(mock.warnings.at(-1)!, /delete from ai_note where id = 5$/);
        mock.answers.warning = "Run";
        await ask("run_query", { ...at, sql: "delete from ai_note where id = 5" });
        assert.equal(await count(), 4);
    } finally { mock.config.aiTools = "read"; }
    if (sideEffect) await owner.execute("drop function ai_sneaky()");
    await owner.execute("drop table ai_note");
});

test("production is asked about once, read-only stays so, and names that are not clear are refused", async () => {
    const make = (more: object) => connect({ dbType: "SQLite", dbPath: ":memory:", ...more });
    await make({ name: "live", environment: "production", readOnly: true });
    mock.answers.warning = undefined;
    await assert.rejects(ask("run_query", { connection: "live", sql: "select 1 as one" }), /does not want/);
    mock.answers.warning = "Allow Until VS Code Closes";
    const from = mock.warnings.length;
    for (let i = 0; i < 2; i++) assert.deepEqual((await ask("run_query", { connection: "live", sql: "select 1 as one" })).rows, [{ one: "1" }]);
    assert.equal(mock.warnings.length, from + 1);
    mock.config.aiTools = "change";
    await assert.rejects(ask("run_query", { connection: "live", sql: "create table t(a)" }), /read-only/);
    mock.config.aiTools = "off";
    await assert.rejects(ask("list_databases"), /turned these tools off/);
    mock.config.aiTools = "read";

    const [one] = [await make({ name: "twin" }), await make({ name: "Twin", environment: "production" })];
    await assert.rejects(ask("list_tables", { connection: "twin" }), /There are: .*twin #/);
    assert.deepEqual((await ask("list_tables", { connection: `twin #${one.key}` })).tables, []);
    const { confirmationMessages } = await prepare("corvusDB_run_query", { connection: "live", sql: "select 1" });
    assert.match(JSON.stringify(confirmationMessages), /Run this query on live[^]*select 1/);
});
