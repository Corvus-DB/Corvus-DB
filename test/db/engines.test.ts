import { assert, child, connect, editRows, labels } from "./helper"; // first, it loads the extension
import { connect as dial } from "node:net";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, TestContext } from "node:test";
import type { Node } from "@/model/interface/node";
import type { TableNode } from "@/model/main/tableNode";
import { driverOf } from "@/service/drivers";
import { QueryUnit } from "@/service/queryUnit";
import { ConnectionOption, DatabaseType as T, newConnection } from "@/shared/servers";

const BIG = "9007199254740993";

interface Engine {
    type: T;
    option: Partial<ConnectionOption>;
    /** From the connection down to the schema. */
    path: string[];
    setup: string[];
    /** Table and view as the server spells them. */
    table?: string; view?: string | null;
    columns?: string[];
    /** The rows, ordered by id, are (1, 'ü', BIG) and (2, null, null). */
    select?: string;
    update?: { sql: string, affected: number | null };
    /** Part of the statement the server gives back for the table, when it can. */
    source?: RegExp;
    broken?: string;
    page?: false;
    /** Why a server that is no container cannot be tested here. */
    missing?: () => string | false | undefined;
}

const TABLE = ["drop table if exists item", "create table item(id int primary key, name varchar(50), big bigint)", `insert into item(id,name,big) values(1,'ü',${BIG}),(2,null,null)`];
const VIEW = ["drop view if exists v_item", ...TABLE, "create view v_item as select id from item"];
const local = (port: number, more: Partial<ConnectionOption> = {}): Partial<ConnectionOption> => ({ host: "127.0.0.1", port, ...more });

const ENGINES: Engine[] = [
    { type: T.MARIADB, option: local(33307, { password: "Passw0rd!" }), path: ["shop"], setup: VIEW, source: /CREATE TABLE/ },
    { type: T.TIDB, option: local(34000), path: ["test"], setup: VIEW, source: /CREATE TABLE/ },
    {
        type: T.DORIS, option: local(39030, { user: "root" }), path: ["shop"], update: { sql: "insert into item values(3,'x',3)", affected: 1 }, source: /CREATE TABLE/,
        setup: ["create database if not exists shop", "drop view if exists shop.v_item", "drop table if exists shop.item", `create table shop.item(id int, name varchar(50), big bigint) distributed by hash(id) buckets 1 properties("replication_num"="1")`, TABLE[2].replace("into item", "into shop.item"), "create view shop.v_item as select id from shop.item"],
    },
    { type: T.COCKROACH, option: local(36257), path: ["defaultdb", "public"], setup: VIEW },
    {
        type: T.CLICKHOUSE, option: local(38123, { user: "bob", password: "Passw0rd!" }), path: ["shop"], update: { sql: "insert into item values(3,'x',3)", affected: 1 }, source: /CREATE TABLE shop.item/,
        setup: ["drop view if exists v_item", "drop table if exists item", "create table item(id Int32, name Nullable(String), big Nullable(Int64)) engine = MergeTree order by id", TABLE[2], "create view v_item as select id from item"],
    },
    {
        type: T.TDENGINE, option: local(36041), path: ["shop"], view: null, columns: ["ts", "id", "name", "big"], update: { sql: "insert into item values(now, 3, 'x', 3)", affected: 1 }, source: /CREATE TABLE/,
        setup: ["create database if not exists shop", "drop table if exists shop.item", "create table shop.item(ts timestamp, id int, name nchar(50), big bigint)", `insert into shop.item values('2024-01-01 00:00:00',1,'ü',${BIG})('2024-01-01 00:00:01',2,null,null)`],
    },
    { type: T.GAUSS, option: local(38000, { user: "gaussdb", password: "Passw0rd@123" }), path: ["postgres", "gaussdb"], setup: VIEW },
    {
        type: T.HIVE, option: local(30000, { options: { driverPath: process.env.HIVE_JAR } }), path: ["default"], update: { sql: "insert into item values(3,'x',3)", affected: null }, missing: () => !process.env.HIVE_JAR && "set HIVE_JAR to hive-jdbc-standalone.jar",
        setup: ["drop view if exists v_item", "drop table if exists item", "create table item(id int, name string, big bigint)", TABLE[2].replace("into item(id,name,big)", "into item"), "create view v_item as select id from item"],
    },
    {
        type: T.BIGQUERY, option: { port: 39050, options: { projectId: "test", endpoint: "http://127.0.0.1:39050" } }, path: ["shop"], view: null, update: { sql: "update shop.item set name='c' where id=2", affected: null }, select: "select * from shop.item order by id",
        setup: ["drop table if exists shop.item", "create table shop.item(id int64, name string, big int64)", `insert into shop.item(id,name,big) values(1,'ü',${BIG}),(2,null,null)`],
    },
    { type: T.LIBSQL, option: { options: { url: "http://127.0.0.1:38082" }, port: 38082 }, path: [], setup: VIEW, source: /CREATE TABLE/ },
    ...([[T.TRINO, 38080], [T.PRESTO, 38081]] as const).map(([type, port]): Engine => ({
        type, option: local(port), path: ["memory", "default"], view: null, update: { sql: "insert into item values(3,'x',3)", affected: 1 }, source: /CREATE TABLE/, page: type == T.PRESTO ? false : undefined,
        setup: ["drop table if exists memory.default.item", "create table memory.default.item(id integer, name varchar, big bigint)", `insert into memory.default.item values(1,'ü',${BIG}),(2,null,null)`],
    })),
    {
        type: T.ORACLE, option: local(31521, { user: "shop", password: "Passw0rd1" }), path: ["SHOP"], table: "ITEM", view: "V_ITEM", columns: ["ID", "NAME", "BIG"], source: /CREATE TABLE "SHOP"."ITEM"/,
        setup: ["drop table if exists item cascade constraints", "create table item(id number(9) primary key, name varchar2(50), big number(19))", `insert into item values(1,'ü',${BIG})`, "insert into item values(2,null,null)", "create or replace view v_item as select id from item"],
    },
    {
        type: T.CASSANDRA, option: local(39042), path: ["shop"], view: null, columns: ["big", "id", "name"], source: /CREATE TABLE/, update: { sql: "update item set name='c' where id=2", affected: null }, select: "select id, name, big from item",
        setup: ["create keyspace if not exists shop with replication = {'class':'SimpleStrategy','replication_factor':1}", "drop table if exists shop.item", "create table shop.item(id int primary key, name text, big bigint)", `insert into shop.item(id,name,big) values(1,'ü',${BIG})`, "insert into shop.item(id,name,big) values(2,null,null)"],
    },
    {
        type: T.NEO4J, option: local(37687, { password: "Passw0rd!" }), path: ["neo4j"], view: "[:KNOWS]", columns: ["id", "name", "big"], select: "match (n:item) return n.id as id, n.name as name, n.big as big order by id", broken: "return nope",
        setup: ["match (n:item) detach delete n", `create (a:item {id:1,name:'ü',big:${BIG}})-[:KNOWS {since: 1}]->(b:item {id:2})`], update: { sql: "match (n:item {id:2}) set n.name='c'", affected: 1 },
    },
    // these run on this machine: the duckdb command, and java with the h2 driver named by H2_JAR
    {
        type: T.DUCKDB, option: { dbPath: join(mkdtempSync(join(tmpdir(), "corvusDB-")), "test.duckdb") }, path: ["main"], setup: VIEW, source: /CREATE TABLE/,
        missing: () => spawnSync("duckdb", ["--version"]).error && "duckdb is not in the PATH",
    },
    {
        type: T.JDBC, option: { user: "sa", options: { url: "jdbc:h2:mem:test", driverPath: process.env.H2_JAR } }, path: ["PUBLIC"], table: "ITEM", view: "V_ITEM", columns: ["ID", "NAME", "BIG"], setup: VIEW,
        missing: () => !process.env.H2_JAR && "set H2_JAR to the jar of h2",
    },
];

const reachable = (host: string, port: number) => new Promise<boolean>(resolve => {
    const socket = dial(port, host, () => { socket.destroy(); resolve(true); }).on("error", () => resolve(false));
});

const execute = async (node: Node, sql: string) => QueryUnit.queryPromise<any>(await node.getConnection(), sql, false);

/** Column names of these engines differ in case. */
const normal = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value]));

export async function check(t: TestContext, engine: Engine) {
    const { type, option, path, table = "item", view = "v_item", select = "select * from item order by id", broken = "select * from nope", update = { sql: "update item set name='c' where id=2", affected: 1 } } = engine;
    const root = await connect({ ...newConnection(type), ...option, name: `test-${type}` });
    // servers without a default database get theirs from the setup
    const outside = path.length ? await child(root, path[0]).catch(() => root) : root;
    for (const sql of engine.setup) await execute(outside, sql);
    let schema: Node = root;
    for (const label of path) schema = await child(schema, label);

    await t.test("tree", async () => {
        const groups = await labels(schema);
        assert.ok(groups.includes("Table"), `groups: ${groups}`);
        const node = await child(await child(schema, "Table"), table);
        assert.deepEqual((await labels(node)).sort(), [...engine.columns ?? ["id", "name", "big"]].sort());
        if (view) assert.ok((await labels(await child(schema, "View"))).includes(view));
        for (const group of await schema.getChildren()) {
            for (const item of await group.getChildren(true)) assert.doesNotMatch(item.label, /error|not supported|exception|denied/i, `${group.label}: ${item.label}`);
        }
        const source = await (node as TableNode).showSource(false);
        assert.match(source, engine.source ?? /CREATE TABLE/);
    });
    await t.test("select", async () => {
        const { rows, fields } = await execute(schema, select);
        const [first, second] = rows.map(normal);
        assert.equal(first.name, "ü");
        assert.equal(String(first.big), BIG);
        assert.equal(second.name, null);
        assert.equal(second.big, null);
        assert.ok(fields.length >= 3 && fields.every(field => field.name));
    });
    await t.test("opening a table and turning the page", async () => {
        const node = await child(await child(schema, "Table"), table);
        const sql = node.dialect.buildPageSql(node.wrap(node.schema), node.wrap(table), 1);
        const pages = driverOf(type).page, service = new pages();
        const first = await execute(node, sql);
        assert.equal(first.rows.length, 1);
        assert.equal(service.getPageSize(sql), 1);
        if (engine.page === false) return;
        const second = await execute(node, service.build(sql, 2, 1)), third = await execute(node, service.build(service.build(sql, 2, 1), 3, 1));
        assert.equal(second.rows.length, 1);
        assert.equal(third.rows.length, 0);
        assert.notDeepEqual(first.rows, second.rows);
    });
    await t.test("saving edits of the grid", async t => {
        if (!await editRows(schema, select)) t.skip("read-only: no primary key");
    });
    await t.test("errors and changes", async () => {
        await assert.rejects(execute(schema, broken), error => { assert.ok((error as Error).message.length > 5); return true; });
        const { rows } = await execute(schema, update.sql);
        if (update.affected != null) assert.equal(rows.affectedRows, update.affected);
    });
}

for (const engine of ENGINES.filter(({ type }) => !process.env.ENGINE || process.env.ENGINE.split(",").includes(type))) {
    test(engine.type, { timeout: 90_000 }, async t => {
        const missing = engine.missing?.();
        if (missing) return t.skip(missing);
        if (!engine.missing && !await reachable("127.0.0.1", engine.option.port)) return t.skip("not running, see docker-compose.yml");
        await check(t, engine);
    });
}
