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
