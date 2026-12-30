import { test } from "node:test";
import { setTimeout as sleep } from "timers/promises";
import { ConnectionManager } from "@/service/connectionManager";
import { QueryUnit } from "@/service/queryUnit";
import { Transactions } from "@/service/transactions";
import { answer, assert, child, connect, mock } from "./helper";
import type { Node } from "@/model/interface/node";

const PASSWORD = "Passw0rd!", LATER = Date.now() + 3600_000;
const SERVERS: [name: string, option: object, path: string[], session: string, slow: string][] = [
    ["mysql", { dbType: "MySQL", port: 33306, user: "root" }, ["shop"], "select connection_id() as id", "select sleep(1) as id"],
    ["postgres", { dbType: "PostgreSQL", port: 35432, user: "postgres", database: "postgres" }, ["postgres", "public"], "select pg_backend_pid() as id", "select pg_sleep(1) as id"],
    ["sql server", { dbType: "SqlServer", port: 31433, user: "sa", database: "master", authType: "default", encrypt: true }, ["master", "dbo"], "select @@spid as id", "waitfor delay '00:00:01'; select 1 as id"],
];
for (const [name, option, path, session, slow] of SERVERS) test(`${name}: what is idle is closed, and opens again`, async () => {
    const connection = await connect({ host: "127.0.0.1", password: PASSWORD, ...option });
    let node: Node = connection;
    for (const part of path) node = await child(node, part);
    const id = async () => (await node.execute<any[]>(session))[0].id, open = () => ConnectionManager.isOpen(node);
    const first = await id();
    ConnectionManager.closeIdle(30); assert.ok(open(), "it was just used");
    ConnectionManager.closeIdle(0, LATER); assert.ok(open(), "0 is never");
    const running = node.execute(slow);
    await sleep(300);
    ConnectionManager.closeIdle(30, LATER); assert.ok(open(), "something runs");
    await running;
    await Transactions.begin(node);
    ConnectionManager.closeIdle(30, LATER); assert.ok(open(), "a transaction is open");
    await Transactions.end(node, "rollback");
    assert.equal(await id(), first);
    ConnectionManager.closeIdle(30, LATER); assert.ok(!open());
    const second = await id();
    assert.ok(second != null && (name == "sql server" || second != first));
});

for (const [name, option, path] of SERVERS.slice(0, 2)) test(`${name}: a script without semicolons`, async () => {
    let node: Node = await connect({ host: "127.0.0.1", password: PASSWORD, ...option });
    for (const part of path) node = await child(node, part);
    const from = mock.posted.length;
    await QueryUnit.runQuery("create temporary table bare (a int, b varchar(20))\ninsert into bare values (1, 'x;\n\nselect 1'), (2, null)\n\n-- the first one\nupdate bare\nset b = 'y'\n\nwhere a = 1\nwith one as (\n\nselect * from bare where a = 1)\nselect b from one\nunion all\n\nselect null\ndrop table bare", node, { newTab: true });
    assert.deepEqual(mock.posted.slice(from).filter(({ type }) => type != "RUN" && type != "TRANSACTIONS").map(({ type, content }) => type == "DATA" ? content.data : [type, content.message ?? content.sql]), [[{ b: "y" }, { b: null }], ["DML", "4 statements"]]);
});

test("postgres: a script with a transaction", async () => {
    let node: Node = await connect({ host: "127.0.0.1", password: PASSWORD, ...SERVERS[1][1] });
    for (const part of SERVERS[1][2]) node = await child(node, part);
    await node.execute("drop table if exists held");
    await node.execute("create table held (id int, state text)");
    await node.execute("insert into held values (1, 'done'), (2, 'done')");
    const run = async (sql: string) => {
        const from = mock.posted.length;
        await QueryUnit.runQuery(sql, node, { newTab: true });
        return mock.posted.slice(from).filter(({ type }) => type != "RUN" && type != "TRANSACTIONS").map(({ type, content }) => type == "DATA" ? content.data : `${type} ${content.message ?? content.sql}`);
    };
    const states = async () => (await node.execute<any[]>("select state from held order by id")).map(({ state }) => state);
    const script = (check: string, end: string) => `BEGIN;\n\n-- 1. targets\nCREATE TEMP TABLE targets ON COMMIT DROP AS\nSELECT id FROM held\nWHERE state = 'done';\n\nUPDATE held h\nSET state = 'open'\nFROM targets t\nWHERE h.id = t.id;\n-- expect: UPDATE 2\n\n${check};\n\n${end};   -- or ROLLBACK; when it is wrong`;
    assert.deepEqual(await run(script("SELECT count(*)::int AS n FROM targets", "ROLLBACK")), [[{ n: 2 }], "DML 4 statements"]);
    assert.deepEqual([await states(), Transactions.isOpen(node)], [["done", "done"], false]);
    const [error, ...more] = await run(script("SELECT * FROM nope", "COMMIT"));
    assert.match(error, /ERROR relation "nope" does not exist[^]*The 3 statements before it went through/);
    assert.deepEqual([more, Transactions.isOpen(node)], [[], true], "it stops there, and nothing is committed");
    await run("rollback");
    assert.deepEqual([await states(), Transactions.isOpen(node)], [["done", "done"], false]);
    await run(script("SELECT 1", "COMMIT"));
    assert.deepEqual([await states(), Transactions.isOpen(node)], [["open", "open"], false]);
    await node.execute("drop table held");
});

test("mongodb: closed and opened again", async () => {
    const node = await connect({ dbType: "MongoDB", host: "127.0.0.1", port: 37017 });
    await node.execute("show dbs");
    ConnectionManager.closeIdle(30, LATER);
    assert.ok(!ConnectionManager.isOpen(node));
    assert.ok((await node.execute<any[]>("show dbs")).length);
});

test("sent as it is written", async () => {
    const node = await child(await connect({ dbType: "MySQL", host: "127.0.0.1", port: 33306, user: "root", password: PASSWORD }), "shop");
    const run = async (sql: string, raw: boolean) => { const from = mock.posted.length; await QueryUnit.runQuery(sql, node, { raw, newTab: true }); return (await answer(from, /DATA|ERROR/)).content; };
    // ours would ask for a value of :name, and take the second line out
    const written = "select 'a\n-- b' as text, ':name' as plain /* :name */";
    assert.deepEqual((await run(written, true)).data, [{ text: "a\n-- b", plain: ":name" }]);
    assert.equal((await run("select * from information_schema.columns", true)).sql, "select * from information_schema.columns", "no limit");
    assert.deepEqual((await run("select 1 as one; select 2 as two; set @a = 1", true)).data, [{ two: "2" }], "in one piece: the last rows");
});
