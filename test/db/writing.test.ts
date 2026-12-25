import { spawnSync } from "child_process";
import { mkdtempSync } from "fs";
import { test } from "node:test";
import { tmpdir } from "os";
import { join } from "path";
import type { Node } from "@/model/interface/node";
import { CompletionProvider, suggestionsAt } from "@/provider/complete/completionProvider";
import { NameCheck } from "@/provider/nameCheck";
import { relationsOf } from "@/service/result/foreignKeys";
import { read } from "@/service/diagram";
import { explain } from "@/service/explain";
import { QueryUnit } from "@/service/queryUnit";
import { flatten } from "@/shared/plan";
import { answer, assert, child, connect, ConnectionManager, mock, run } from "./helper";

const PASSWORD = "Passw0rd!", provider = new CompletionProvider();
const SERVERS: { name: string; quote: string; open: () => Promise<Node> }[] = [
    { name: "sqlite", quote: "\"", open: () => connect({ dbType: "SQLite", dbPath: join(mkdtempSync(join(tmpdir(), "corvusDB-")), "w.db"), name: "w" }) },
    ...spawnSync("duckdb", ["--version"]).error ? [] : [{ name: "duckdb", quote: "\"", open: async () => child(await connect({ dbType: "DuckDB", dbPath: join(mkdtempSync(join(tmpdir(), "corvusDB-")), "w.duckdb"), name: "w" }), "main") }],
    { name: "mysql", quote: "`", open: async () => child(await connect({ dbType: "MySQL", host: "127.0.0.1", port: 33306, user: "root", password: PASSWORD }), "shop") },
    { name: "postgres", quote: "\"", open: async () => child(await child(await connect({ dbType: "PostgreSQL", host: "127.0.0.1", port: 35432, user: "postgres", password: PASSWORD, database: "postgres" }), "postgres"), "public") },
    { name: "sql server", quote: "\"", open: async () => child(await child(await connect({ dbType: "SqlServer", host: "127.0.0.1", port: 31433, user: "sa", password: PASSWORD, database: "master", authType: "default", encrypt: true }), "master"), "dbo") },
];
const DROP = ["w_line", "w_order", "w_user"].map(name => `drop table if exists ${name}`);

for (const { name, open, quote } of SERVERS) test(`writing: ${name}`, async t => {
    const node = await open(), order = `${quote}order${quote}`;
    for (const sql of [...DROP, "create table w_user(id int primary key, name varchar(20))", `create table w_order(id int primary key, user_id int, ${order} int, foreign key (user_id) references w_user(id))`,
        "create table w_line(user_id int, id int, foreign key (id) references w_order(id))"]) await node.execute(sql);
    ConnectionManager.activeNode = node;
    /** What is suggested at the |, the words of the language left out, best first. */
    const at = async (query: string) => {
        const document = mock.textDocument(query.replace("|", "")), items = await provider.provideCompletionItems(document as any, document.positionAt(query.indexOf("|")) as any);
        return items.filter(({ sortText }) => !sortText!.startsWith("8")).sort((a, b) => a.sortText! < b.sortText! ? -1 : 1).map(({ insertText }) => String(insertText));
    };
    const only = async (query: string, count: number) => (await at(query)).slice(0, count);
    const wrapped = name == "sql server" ? "[order]" : order;

    await t.test("relations", async () => assert.deepEqual((await relationsOf(node)).filter(({ table }) => table.startsWith("w_")), [
        { table: "w_line", columns: ["id"], toSchema: undefined, toTable: "w_order", toColumns: ["id"] }, { table: "w_order", columns: ["user_id"], toSchema: undefined, toTable: "w_user", toColumns: ["id"] }]));
    await t.test("the diagram", async () => {
        const { tables, relations } = await read(node), ours = tables.filter(table => table.name.startsWith("w_"));
        assert.deepEqual(ours.map(table => [table.name, table.columns.map(({ name, key, link }) => name + (key ? "!" : "") + (link ? ">" : ""))]).sort(), [["w_line", ["user_id", "id>"]], ["w_order", ["id!", "user_id>", "order"]], ["w_user", ["id!", "name"]]]);
        assert.match(ours.find(table => table.name == "w_user")!.columns[1].type, /char/);
        assert.deepEqual(relations.filter(({ from }) => from.startsWith("w_")), [{ from: "w_line", columns: ["id"], to: "w_order", toColumns: ["id"] }, { from: "w_order", columns: ["user_id"], to: "w_user", toColumns: ["id"] }]);
    });
    await t.test("columns of the tables in the query", async () => {
        assert.deepEqual(await only("select | from w_user", 2), ["id", "name"]);
        assert.deepEqual(await only("select id from w_order order by |", 3), ["id", "user_id", wrapped]);
        assert.deepEqual(await only("select count(*) as n from w_user u group by |", 3), ["n", "id", "name"]);
        assert.deepEqual(await only("select | from w_order o join w_user on 1 = 1", 5), ["o.id", "o.user_id", `o.${wrapped}`, "w_user.id", "w_user.name"]);
        assert.deepEqual(await at("select o.| from w_order o"), ["id", "user_id", wrapped]);
        assert.deepEqual(await only("insert into w_user (|)", 3), ["id, name", "id", "name"]);
        assert.deepEqual(await only("with x as (select id as a from w_user) select | from x", 1), ["a"]);
        assert.deepEqual(await only("update w_user set |", 2), ["id", "name"]);
        assert.deepEqual(await at(`select ${quote}na| from w_user`), [quote + "id" + quote, quote + "name" + quote].concat((await at(`select ${quote}| from w_user`)).slice(2)));
    });
    await t.test("the same in the query box", async () => {
        const { from, items } = await suggestionsAt("select n from w_user", 8, node);
        assert.deepEqual([from, items[0].text, items[0].kind], [7, "id", "property"]);
        assert.ok(items.some(({ text }) => text == "name"));
    });
    await t.test("tables, and joins along the foreign keys", async () => {
        assert.ok((await at("select * from |")).includes("w_user"));
        assert.deepEqual(await only("select * from w_order o join |", 2), ["w_line wl ON wl.id = o.id", "w_user wu ON wu.id = o.user_id"]);
        assert.deepEqual(await only("select * from w_user join |", 1), ["w_order ON w_order.user_id = w_user.id"]);
        assert.deepEqual(await only("select * from w_order o join w_user u on |", 1), ["o.user_id = u.id"]);
        if (name != "sqlite") assert.ok((await at(`select * from ${node.schema}.|`)).includes("w_user"));
    });
    if (name != "duckdb") await t.test("names that do not exist", async () => {
        const check = new NameCheck(), said = async (sql: string) => (await check.problems(sql, node)).map(({ from, to, message }) => `${sql.slice(from, to)}: ${message}`);
        for (const fine of ["select id, name as n from w_user order by n", `select o.${order}, count(*) c from w_order o join w_user on w_user.id = o.user_id group by ${order} having count(*) > 1 order by c`, "with x as (select id a from w_user) select a from x",
            "create table w_new(a int); insert into w_new(a) values (1); select a, b from w_new", "update w_user set name = 'x' where id in (select user_id from w_order where w_user.id = 1)", "select * from w_user u where exists (select 1 from w_line where id = u.id)",
            "delete from w_user where w_user.id = :id", "insert into w_user(id, name) select id, 'x' from w_order", name == "sqlite" ? "select name from sqlite_master" : "select table_name from information_schema.tables"]) assert.deepEqual(await said(fine), [], fine);
        const place = node.label;
        assert.deepEqual(await said("select * from w_usre"), [`w_usre: There is no table w_usre in ${place}. Did you mean w_user?`]);
        assert.deepEqual(await said("select u.nam, idd from w_user u where xyzzy = 1"), ["nam: u has no column nam. Did you mean name?", "idd: u has no column idd. Did you mean id?", "xyzzy: u has no column xyzzy."]);
        assert.deepEqual(await said("select x.id from w_user u join w_order o on o.user_id = u.id where totl = 1"), ["x: No table of this query is called x.", "totl: No table of this query has a column totl."]);
        assert.deepEqual(await said("insert into w_user(id, nome) values (1, 'a')"), ["nome: w_user has no column nome. Did you mean name?"]);
        await node.execute("create table w_line2(id int)"); // the tree does not know it
        assert.deepEqual(await said("select id from w_line2"), []);
        await node.execute("drop table w_line2");
        await node.execute(`alter table w_line add ${name == "sql server" ? "" : "column "}late int`);
        assert.deepEqual(await said("select late from w_line"), []);
    });
    await t.test("values that are asked for", async () => {
        for (const sql of ["insert into w_user values (1, 'it''s')", "insert into w_user values (2, '42')"]) await node.execute(sql);
        const asked: string[] = [], given = [["it's", "9"], ["'42'", "9"]].flat();
        mock.answers.inputBox = ({ value, prompt }: any) => { asked.push(`${/^:\w+/.exec(prompt)} ${value}`); return given.shift(); };
        const query = "select id, name from w_user where name = :name and id < :most";
        const first = await run(query, node), said = mock.posted.findLast(({ type }) => type == "RUN")!;
        assert.deepEqual([first.content.data?.map(({ id }: any) => Number(id)), said.content.sql], [[1], query], first.content.message);
        const again = async (content: object) => { const from = mock.posted.length; mock.resultsView.send!({ type: "execute", tab: first.tab, content }); return answer(from, /^(DATA|ERROR)$/); };
        assert.deepEqual((await again({ sql: `${query} and 1 = 1` })).content.data?.length, 1, "a filter does not ask again");
        assert.equal(asked.length, 2);
        assert.equal((await again({ sql: query, ask: true })).content.data?.[0].name, "42");
        assert.deepEqual(asked.slice(-2), [":name it's", ":most 9"]);
        const from = mock.posted.length;
        mock.answers.inputBox = undefined;
        await QueryUnit.runQuery(query, node);
        assert.equal(mock.posted.length, from, "nothing runs without an answer");
    });
    await t.test("plans", async () => {
        const planned = async (sql: string) => { const from = mock.posted.length; await explain(sql, node); return (await answer(from, /^(PLAN|ERROR)$/)); };
        const { tab, content } = await planned("select u.name, count(*) from w_user u join w_order o on o.user_id = u.id where u.name like '%x' group by u.name"), all = flatten(content.nodes ?? []);
        assert.equal(tab, "plan", content.message);
        assert.ok(all.length > 2 && all.some(({ target }) => /(^|\.)(w_user|w_order|u|o)\b/.test(target!)), JSON.stringify(content));
        assert.ok(all.every(({ title }) => title));
        if (name != "duckdb") assert.deepEqual(flatten((await planned(`select * from w_order where ${order} > 5`)).content.nodes).filter(({ scan }) => scan).map(({ target }) => target), ["w_order"]);
        assert.ok((await planned("update w_user set name = 'gone'")).content.nodes?.length);
        // the same when somebody writes it
        const written = { sqlite: ["explain", "explain query plan"], mysql: ["explain", "explain analyze", "explain format=tree", "desc format=json"], postgres: ["explain", "explain (analyze, buffers)", "explain (analyze, format json)", "explain (format yaml)"], duckdb: ["explain", "explain (analyze, format json)", "explain (format json)"] }[name] ?? [];
        for (const words of written) {
            const { type, content } = await run(`${words} select u.name from w_user u join w_order o on o.user_id = u.id`, node), steps = flatten(content.nodes ?? []);
            assert.equal(type, "PLAN", `${words}: ${JSON.stringify(content).slice(0, 500)}`);
            assert.ok(["w_user", "w_order"].every(table => steps.some(({ target }) => /(^|\.)(\w+)/.exec(target ?? "") && target!.includes(table) || /^[uo]$/.test(target ?? ""))), `${words}: ${JSON.stringify(content.nodes)}`);
            assert.equal(steps.some(({ actual }) => actual != null), /analyze/.test(words), words);
            assert.ok(content.raw.length > 20 && content.costTime != null, words);
        }
        if (name == "duckdb") assert.match((await run("explain analyze select * from w_user", node)).content.raw, /w_user/);
        const names = await run("select name from w_user order by id", node);
        assert.deepEqual(names.content.data?.map(({ name }: any) => name), ["it's", "42"], "it did not run, and the next query does");
        assert.match((await planned("select nothing from w_user")).content.message, /nothing/);
    });
    for (const sql of DROP) await node.execute(sql);
});
