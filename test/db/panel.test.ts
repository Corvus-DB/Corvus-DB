import { mkdtempSync, writeFileSync } from "fs";
import { test } from "node:test";
import { tmpdir } from "os";
import { join } from "path";
import { setTimeout as sleep } from "timers/promises";
import type { Node } from "@/model/interface/node";
import { QueryUnit } from "@/service/queryUnit";
import { Transactions } from "@/service/transactions";
import { answer, assert, child, connect, ConnectionManager, mock, run } from "./helper";

const PASSWORD = "Passw0rd!", folder = mkdtempSync(join(tmpdir(), "corvusDB-panel-"));
interface Server { name: string; open: () => Promise<Node>; slow?: string; setup: string[]; upsert: boolean }

const TABLES = (id: string) => [`create table p_brand(id int primary key, name varchar(20))`, `create table p_item(id ${id}, name varchar(20), brand int references p_brand(id))`, "insert into p_brand values(1,'acme')", "insert into p_brand values(2,'umbrella')", "insert into p_item(id,name,brand) values(1,'anvil',1)", "insert into p_item(id,name,brand) values(2,'rope',2)", "insert into p_item(id,name,brand) values(3,'glue',null)"];
const SERVERS: Server[] = [
    {
        name: "mysql", open: async () => child(await connect({ dbType: "MySQL", host: "127.0.0.1", port: 33306, user: "root", password: PASSWORD }), "shop"), slow: "select sleep(20)", upsert: true,
        setup: TABLES("int primary key").map(sql => sql.replace("brand int references p_brand(id)", "brand int, foreign key (brand) references p_brand(id)")),
    },
    {
        name: "postgres", slow: "select pg_sleep(9)", upsert: true, setup: TABLES("int primary key"),
        open: async () => child(await child(await connect({ dbType: "PostgreSQL", host: "127.0.0.1", port: 35432, user: "postgres", password: PASSWORD, database: "postgres" }), "postgres"), "public"),
    },
    {
        name: "sql server", slow: "waitfor delay '00:00:09'", upsert: false, setup: TABLES("int primary key"),
        open: async () => child(await child(await connect({ dbType: "SqlServer", host: "127.0.0.1", port: 31433, user: "sa", password: PASSWORD, database: "master", authType: "default", encrypt: true }), "master"), "dbo"),
    },
    { name: "sqlite", upsert: true, setup: TABLES("integer primary key"), open: () => connect({ dbType: "SQLite", dbPath: join(folder, "panel.db"), name: "panel" }) },
];
const say = (type: string, tab: string, content?: unknown) => mock.resultsView.send!({ type, tab, content });

for (const { name, open, slow, setup, upsert } of SERVERS) {
    test(`panel: ${name}`, async t => {
        const node = await open();
        for (const sql of [`drop table if exists p_item`, `drop table if exists p_brand`, ...setup]) await node.execute(sql);

        const { type, tab, content } = await run("select * from p_item", node);
        await t.test("a select without a limit has pages", async () => {
            assert.equal(type, "DATA", content.message);
            assert.notEqual(content.sql, "select * from p_item");
            const from = mock.posted.length;
            say("page", tab!, { page: 2, size: 2 });
            const { content: page } = await answer(from, /NEXT_PAGE|ERROR/);
            assert.deepEqual(page.rows?.map((row: any) => Number(row.id)), [3], page.message);
        });
        await t.test("foreign keys lead to their row", async () => {
            const { brand } = (await answer(0, /FOREIGN_KEYS/)).content, from = mock.posted.length;
            assert.deepEqual([brand.table, brand.columns, brand.toColumns], ["p_brand", ["brand"], ["id"]]);
            say("related", tab!, { column: "brand", values: [2] });
            const found = await answer(from, /^(DATA|ERROR)$/), again = mock.posted.length;
            assert.equal(found.content.data?.[0].name, "umbrella", found.content.message);
            say("related", tab!, { column: "brand", values: [1] });
            const other = await answer(again, /^(DATA|ERROR)$/);
            assert.equal(other.content.data?.[0].name, "acme", other.content.message);
            assert.equal(new Set([tab, found.tab, other.tab]).size, 3, "each in a tab of its own");
        });
        await t.test("also when the key has several columns, or does not say which it refers to", async () => {
            for (const sql of ["drop table if exists p_seat", "drop table if exists p_room", "create table p_room(house int not null, no int not null, name varchar(20), primary key(house, no))",
                `create table p_seat(id int primary key, house int, room int, foreign key (house, room) references p_room${name == "mysql" ? "(house, no)" : ""})`, "insert into p_room values(1, 1, 'hall')", "insert into p_room values(1, 2, 'attic')", "insert into p_seat values(1, 1, 2)"]) await node.execute(sql);
            const from = mock.posted.length, { tab: seats } = await run("select * from p_seat", node), { room } = (await answer(from, /FOREIGN_KEYS/)).content, asked = mock.posted.length;
            assert.deepEqual([room.table, room.columns, room.toColumns], ["p_room", ["house", "room"], ["house", "no"]]);
            say("related", seats!, { column: "room", values: [1, 2] });
            const found = await answer(asked, /^(DATA|ERROR)$/);
            assert.deepEqual(found.content.data?.map((row: any) => row.name), ["attic"], found.content.message);
            await node.execute("drop table p_seat");
            await node.execute("drop table p_room");
            await run("select * from p_item", node); // the next steps go on with it
        });
        await t.test("rows of a file are added, or changed when their key exists", async () => {
            const file = join(folder, "items.csv"), mapping = { id: "ID", name: "title", brand: "brand" };
            writeFileSync(file, `ID,title,brand\n${upsert ? "1,\"big \"\"anvil\"\"\",2\n" : ""}10,it's,99\n11,,\n`);
            const load = async (option: object) => {
                const from = mock.posted.length;
                say("import", tab!, { file, mapping, emptyIsNull: true, ...option });
                return answer(from, /^MUTATE/);
            };
            if (name != "sqlite") { // which does not check foreign keys unless told to
                assert.equal((await load({ upsert })).type, "MUTATE_FAILED", "brand 99 does not exist");
                assert.equal((await run("select * from p_item", node)).content.data.length, 3, "all or nothing");
            }
            const saved = await load({ upsert, skipChecks: true });
            assert.equal(saved.type, "MUTATED", saved.content.message);
            const rows = (await run("select * from p_item order by id", node)).content.data;
            assert.deepEqual(rows.map((row: any) => row.name), [upsert ? 'big "anvil"' : "anvil", "rope", "glue", "it's", null]);
        });
        if (slow) await t.test("a query is stopped, and the connection goes on", async () => {
            const start = Date.now(), from = mock.posted.length, running = run(slow, node);
            while (!mock.posted.slice(from).some(message => message.type == "RUN")) await sleep(10);
            await sleep(500);
            say("stop", tab!);
            assert.equal((await running).type, "STOPPED");
            assert.equal((await run("select id from p_brand", node)).content.data.length, 2);
            assert.ok(Date.now() - start < 5000, `took ${Date.now() - start} ms`);
            await sleep(100);
            assert.equal(mock.posted.at(-1)!.type == "ERROR", false, "the stopped query must stay quiet");
        });
        if (name != "sqlite") await t.test("a transaction holds changes back, survives an error, and is rolled back", async () => {
            const names = async () => (await run("select name from p_item where id = 2", node)).content.data[0].name, state = () => Transactions.state()[node.getConnectId()];
            assert.match((await run(name == "sql server" ? "begin tran" : "begin", node)).type, /MESSAGE_BLOCK/);
            await run("update p_item set name = 'one' where id = 2", node);
            const from = mock.posted.length;
            say("mutate", tab!, { statements: ["update p_item set name = 'two' where id = 2", "insert into p_nope values (1)"] });
            assert.equal((await answer(from, /^MUTATE/)).type, "MUTATE_FAILED");
            assert.deepEqual([await names(), state().changes], ["one", 1], "back to the savepoint");
            const outside = async () => (await node.execute<any[]>(name == "sql server" ? "select name from p_item with (readpast) where id = 2" : "select name from p_item where id = 2", "outside"))[0]?.name;
            assert.notEqual(await outside(), "one");
            if (name == "mysql") assert.match((await run("truncate table p_item", node)).content.message, /commits what is open/);
            assert.equal((await run("rollback", node)).type, "MESSAGE_BLOCK");
            assert.deepEqual([await names(), state()], ["rope", undefined]);

            await Transactions.begin(node);
            await run("update p_item set name = 'three' where id = 2", node);
            const failed = await run("select * from p_nope", node);
            assert.equal(failed.type, "ERROR");
            if (name == "postgres") await assert.rejects(Transactions.end(node, "commit"), /rolled all of it back/);
            else await Transactions.end(node, "commit");
            assert.deepEqual([await names(), await outside(), state()], name == "postgres" ? ["rope", "rope", undefined] : ["three", "three", undefined]);

            await Transactions.begin(node);
            ConnectionManager.getActiveConnectByKey(node.getConnectId()).connection.end();
            for (let i = 0; i < 100 && Transactions.ofConnection(ConnectionManager.getActiveConnectByKey(node.getConnectId())?.connection)?.connection.isAlive(); i++) await sleep(20);
            const lost = await run("update p_item set name = 'four' where id = 2", node);
            assert.match(lost.content.message, /connection was lost/);
            assert.notEqual(await names(), "four");
            ConnectionManager.drop("outside");
        });
        await t.test("a read-only connection refuses changes, and tells how many rows production has", async () => {
            const key = "corvusDB.connections", saved = mock.context.globalState.get(key), set = (option: object) => mock.context.globalState.update(key, { ...saved, [node.key]: { ...saved[node.key], ...option } });
            await set({ readOnly: true });
            ConnectionManager.removeConnection(node.key);
            assert.match((await run("delete from p_item", node)).content.message, /is read-only/);
            if (["mysql", "postgres"].includes(name)) {
                const { connection } = ConnectionManager.getActiveConnectByKey(node.getConnectId());
                await assert.rejects(new Promise((resolve, reject) => Object.getPrototypeOf(connection).query.call(connection, "delete from p_item", (error: Error) => error ? reject(error) : resolve(null))), /read.only/i, "the server refuses as well");
            }
            assert.ok((await run("select * from p_item", node)).content.data.length > 1);
            await set({ environment: "production" });
            ConnectionManager.removeConnection(node.key);
            mock.warnings.length = 0;
            await QueryUnit.runQuery("update p_item set name = 'x' where id < 3", node);
            assert.match(mock.warnings[0] ?? "", /2 rows match now/);
            await set({});
        });
        await node.execute("drop table p_item");
        await node.execute("drop table p_brand");
    });
}
