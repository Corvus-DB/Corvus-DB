import { test } from "node:test";
import { setTimeout as sleep } from "timers/promises";
import { showStatus } from "@/service/status";
import { ConnectionManager } from "@/service/connectionManager";
import { ConnectionStore } from "@/service/common/connectionStore";
import { answer, assert, connect, mock } from "./helper";
import type { Node } from "@/model/interface/node";

const PASSWORD = "Passw0rd!";
/** Opens the page, and asks like it does. */
async function open(node: Node) {
    showStatus(node);
    const panel = mock.panels.at(-1), ask = async (type: string, content?: unknown) => {
        const from = mock.posted.length;
        panel.send({ type, content });
        const { type: got, content: reply } = await answer(from, new RegExp(`^(${{ "route-status": "info", end: "processList" }[type] ?? type}|error)$`));
        if (got == "error") throw new Error(reply);
        return reply;
    };
    return { ask, info: await ask("route-status") };
}

const SERVERS: [name: string, option: object, slow: string, stopped: RegExp | undefined][] = [
    ["mysql", { dbType: "MySQL", port: 33306, user: "root" }, "select sleep(30) as nap from information_schema.tables limit 5", undefined],
    ["mariadb", { dbType: "MariaDB", port: 33307, user: "root" }, "select sleep(30) as nap", undefined],
    ["postgres", { dbType: "PostgreSQL", port: 35432, user: "postgres", database: "postgres" }, "select pg_sleep(30) as nap", /cancel/],
    ["sql server", { dbType: "SqlServer", port: 31433, user: "sa", database: "master", authType: "default", encrypt: true }, "waitfor delay '00:00:30'", undefined],
];
for (const [name, option, slow, stopped] of SERVERS) test(`${name}: what it does, and ending it`, async () => {
    const node = await connect({ host: "127.0.0.1", password: PASSWORD, ...option }), { ask, info } = await open(node);
    assert.deepEqual(info.views, ["dashBoard", "processList", "variableList", "statusList"]);
    assert.deepEqual(info.ends, name == "sql server" ? ["session"] : ["query", "session"]);
    assert.ok(!JSON.stringify(info).includes(PASSWORD));
    const counts = await ask("dashBoard");
    for (const { title, series } of info.charts) assert.ok(series.some(({ id }: any) => typeof counts.values[id] == "number"), title);
    for (const list of ["variableList", "statusList"]) assert.ok((await ask(list)).rows.length > 3, list);

    // a query that keeps a session busy, like one from a query file
    const run = () => node.execute(slow, `${node.getConnectId()}@slow`, false).then(() => "done", (error: Error) => error.message);
    const find = async () => { for (let i = 0; i < 40; i++, await sleep(100)) { const row = (await ask("processList")).rows.find((each: any) => /nap|waitfor/i.test(each.Query ?? each.Info ?? "") && !/processlist|dm_exec/.test(each.Query ?? each.Info)); if (row && /active|running|suspended|User sleep|executing/i.test(row.State ?? "")) return row; } throw new Error("not listed"); };
    for (const what of info.ends) {
        const busy = run(), { Id: id } = await find(), before = mock.warnings.length;
        mock.answers.warning = undefined;
        const { send } = mock.panels.at(-1); send({ type: "end", content: { id, what } });
        await sleep(300);
        assert.equal(mock.warnings.length, before + 1);
        assert.match(mock.warnings.at(-1)!, what == "query" ? /Stop the query[^]*(KILL QUERY \d+|pg_cancel_backend\(\d+\))$/ : /End session[^]*rolled back[^]*(KILL \d+|pg_terminate_backend\(\d+\))$/);
        assert.equal((await find()).Id, id, "no is no");
        mock.answers.warning = what == "query" ? "Stop Query" : "End Session";
        const { rows } = await ask("end", { id, what }), outcome = await Promise.race([busy, sleep(5000, "still running")]);
        assert.notEqual(outcome, "still running");
        if (what == "query" && stopped) assert.match(outcome, stopped);
        if (what == "session" && name != "sql server") assert.ok(!rows.some((row: any) => row.Id == id && row.Command != "Killed"), "it is gone");
        ConnectionManager.drop(`${node.getConnectId()}@slow`);
    }
    // only what was listed
    const from = mock.warnings.length;
    mock.panels.at(-1).send({ type: "end", content: { id: "1 or 1=1", what: "session" } });
    await sleep(200);
    assert.equal(mock.warnings.length, from);
});

test("postgres: who waits for whom, and a read-only production server", async () => {
    const node = await connect({ dbType: "PostgreSQL", host: "127.0.0.1", port: 35432, user: "postgres", password: PASSWORD, database: "postgres" }), { ask } = await open(node), as = (sql: string, who: string) => node.execute(sql, `${node.getConnectId()}@${who}`, false);
    await as("create table if not exists held(id int)", "one");
    await as("begin", "one"); await as("lock table held", "one");
    const waiting = as("select * from held", "two").catch(() => { });
    await sleep(300);
    const { rows } = await ask("processList"), blocked = rows.find((row: any) => row["Blocked by"]), holder = rows.find((row: any) => String(row.Id) == blocked["Blocked by"]);
    assert.equal(blocked["Waits for"], "Lock"); assert.equal(holder.State, "idle in transaction");
    await ConnectionStore.patch(node.context!, node.key, { environment: "production", readOnly: true } as any);
    await assert.rejects(ask("end", { id: holder.Id, what: "session" }), /read-only/);
    await ConnectionStore.patch(node.context!, node.key, { readOnly: false } as any);
    mock.answers.warning = "End Session";
    await ask("end", { id: holder.Id, what: "session" });
    assert.match(mock.warnings.at(-1)!, /on production/);
    await waiting;
    await as("drop table held", "three");
});

test("sqlite has nothing to show", async () => {
    const node = await connect({ dbType: "SQLite", dbPath: ":memory:" });
    assert.throws(() => showStatus(node), /SQLite has no status/);
});
