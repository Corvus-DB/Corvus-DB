import { test } from "node:test";
import type { Node } from "@/model/interface/node";
import { formatJson, inputOf, isJson, kindOf } from "@/shared/cells";
import { coerceLike, updateSql, type Target } from "@/shared/sql";
import { cellText } from "@/webview/features/results/rows";
import { assert, child, connect, run } from "./helper";

/** Column name (its kind), type and a value. */
type Sample = [kind: string, type: string, value: string];
const read = async (node: Node, order = "id") => {
    const { content } = await run(`select * from kinds order by ${order}`, node);
    return { rows: content.data, target: { dbType: node.dbType, database: content.database, table: content.table, tableRef: content.tableRef, columns: content.columnList, primaryKeys: content.primaryKeyList } as Target };
};

/** What a cell shows, typed into another row, has to be the same value for the server. */
async function roundTrip(node: Node, samples: Sample[], same: (column: string) => string) {
    await node.execute("drop table if exists kinds");
    await node.execute(`create table kinds(id int primary key, ${samples.map(([, type], i) => `c${i} ${type}`).join(", ")})`);
    await node.execute(`insert into kinds values(1, ${samples.map(([, , value]) => value).join(", ")})`);
    await node.execute("insert into kinds(id) values(2)");
    const { rows: [row, other], target } = await read(node);
    for (const [i, [kind, type]] of samples.entries()) {
        const name = `c${i}`, input = inputOf(target.columns.find(column => column.name == name)!, node.dbType);
        assert.equal(kindOf(input, row[name]), kind, `${type}: ${JSON.stringify(row[name])}`);
        const text = cellText(row[name]);
        for (const typed of isJson(text) && type != "json" ? [text, formatJson(text)] : [text]) {
            await node.execute(updateSql(target, other, { [name]: typed }));
            const [{ same: is }] = await node.execute<any[]>(`select ${same(name)} as same from kinds a, kinds b where a.id=1 and b.id=2`);
            assert.ok(is == true || is == "1", `${type}: ${typed}`);
            await node.execute(updateSql(target, other, { [name]: null }));
        }
    }
}

test("postgres values", async t => {
    const node = await child(await child(await connect({ dbType: "PostgreSQL", host: "127.0.0.1", port: 35432, user: "postgres", password: "Passw0rd!", database: "postgres" }), "postgres"), "public");
    await node.execute("drop table if exists kinds; drop type if exists mood; create type mood as enum('so so', 'it''s ok')");
    await roundTrip(node, [
        ["choice", "mood", "'it''s ok'"], ["bool", "boolean", "true"], ["date", "date", "'2026-01-02'"], ["time", "time(3)", "'03:04:05.123'"], ["time", "timetz", "'03:04:05+05:30'"], ["datetime", "timestamp", "'2026-01-02 03:04:05.123456'"], ["datetime", "timestamptz", "'2026-01-02 03:04:05.5+05:30'"],
        ["json", "json", `'{"b": 1.10, "a": 12345678901234567890}'`], ["json", "jsonb", `'{"b": 12345678901234567890, "a": 1.10}'`], ["json", "jsonb", `'{"a":[1,{"x":"ü"}]}'`], ["json", "jsonb", `'[]'`],
        ["array", "integer[]", "'{1,2,NULL}'"], ["array", "bigint[]", "'{9007199254740993}'"], ["array", "text[]", `'{"a,b","q\\"\\\\",NULL,""}'`], ["array", "integer[][]", "'{{1,2},{3,4}}'"], ["array", "timestamptz[]", "'{2026-01-02 03:04:05+00}'"], ["array", "date[]", "'{2026-01-02}'"],
        ["array", "jsonb[]", `array['{"a":1}'::jsonb]`], ["text", "mood[]", `'{"so so"}'`], ["array", "interval[]", "'{1 day}'"], ["array", "boolean[]", "'{t,f}'"], ["array", "numeric[]", "'{1.10}'"], ["array", "uuid[]", "'{123e4567-e89b-12d3-a456-426614174000}'"],
        ["bytes", "bytea", "'\\xff00'"], ["uuid", "uuid", "'123e4567-e89b-12d3-a456-426614174000'"], ["other", "interval", "'1 year 2 days 03:04:05.6'"], ["other", "inet", "'10.0.0.1/8'"], ["other", "int4range", "'[1,10)'"], ["other", "point", "'(1.5,2)'"], ["other", "circle", "'<(1,2),3>'"],
        ["other", "bit(8)", "B'00000101'"], ["text", "xml", "'<a/>'"], ["number", "numeric(30,10)", "12345678901234567890.0123456789"], ["number", "money", "12.5"],
    ], name => `a.${name}::text is not distinct from b.${name}::text`);
    await t.test("the values of an enum come with the column", async () => assert.deepEqual(inputOf((await read(node)).target.columns[1], "PostgreSQL").choices, ["so so", "it's ok"]));
});

test("mysql values", async () => {
    const node = await child(await connect({ dbType: "MySQL", host: "127.0.0.1", port: 33306, user: "root", password: "Passw0rd!" }), "shop");
    await roundTrip(node, [
        ["choice", "enum('so so','it''s ok')", "'it''s ok'"], ["choices", "set('a','b','c')", "'a,c'"], ["bool", "tinyint(1)", "1"], ["bool", "bit(1)", "1"], ["number", "bit(8)", "5"], ["number", "bit(64)", "18446744073709551615"], ["number", "tinyint(1)", "5"],
        ["date", "date", "'2026-01-02'"], ["time", "time(3)", "'03:04:05.123'"], ["datetime", "datetime(6)", "'2026-01-02 03:04:05.123456'"], ["datetime", "timestamp null", "'2026-01-02 03:04:05'"], ["json", "json", `'{"b": 12345678901234567890, "a": [1, "ü"]}'`],
        ["bytes", "blob", "x'ff00'"], ["bytes", "binary(4)", "x'ff00fe01'"], ["text", "blob", "'a text'"], ["other", "year", "2026"], ["other", "point", "ST_GeomFromText('POINT(1.5 2)')"], ["other", "geometry", "ST_GeomFromText('POLYGON((0 0,0 1,1 1,0 0))')"], ["other", "point", "ST_GeomFromText('POINT(10 20)', 4326)"],
        ["number", "decimal(30,10)", "12345678901234567890.0123456789"], ["text", "varchar(20)", "'it''s \\\\ ok'"],
    ], name => `a.${name} <=> b.${name}`);
});

test("sql server values", async () => {
    const node = await child(await child(await connect({ dbType: "SqlServer", host: "127.0.0.1", port: 31433, user: "sa", password: "Passw0rd!", database: "master", authType: "default", encrypt: true }), "master"), "dbo");
    await roundTrip(node, [
        ["bool", "bit", "1"], ["date", "date", "'2026-01-02'"], ["time", "time(7)", "'03:04:05.1234567'"], ["datetime", "datetime2(7)", "'2026-03-29 02:30:05.1234567'"], ["datetime", "datetime", "'2026-01-02 03:04:05.123'"], ["datetime", "datetimeoffset(3)", "'2026-01-02 03:04:05.120 +05:30'"],
        ["number", "decimal(30,10)", "12.5"], ["uuid", "uniqueidentifier", "'E24CBD7F-7F6A-4C44-AFDC-6F4B0E6C1F9A'"], ["bytes", "varbinary(9)", "0xff00"], ["text", "nvarchar(20)", "N'it''s ü'"],
    ], name => `case when a.${name} = b.${name} then 1 end`);
});

test("mongodb values", async () => {
    const root = await connect({ dbType: "MongoDB", host: "127.0.0.1", port: 37017 });
    await run("db('kinds').collection('kinds').deleteMany({})", root);
    await run("db('kinds').collection('kinds').insertMany([{n:1},{at:new Date('2026-01-02T03:04:05Z'),doc:{a:1,on:new Date(0)},list:[1,'x'],ok:true,ref:ObjectID('0123456789abcdef01234567')}])", root);
    const shop = await child(root, "kinds"), select = "db('kinds').collection('kinds').find({}).limit(100).toArray()", { content } = await run(select, shop);
    assert.deepEqual(content.columnList.map((column: any) => `${column.name}:${column.type}`), ["_id:objectId", "n:number", "at:datetime", "doc:object", "list:array", "ok:bool", "ref:objectId"]);
    const target: Target = { dbType: "MongoDB", database: content.database, table: content.table, tableRef: content.tableRef, columns: content.columnList, primaryKeys: content.primaryKeyList }, [other, row] = content.data;
    const typed = Object.fromEntries(["at", "doc", "list", "ok", "ref"].map(name => [name, coerceLike(other[name], cellText(row[name]), content.columnList.find((column: any) => column.name == name).type)]));
    assert.equal((await run(updateSql(target, other, typed), shop)).type, "DML");
    const found = await run("db('kinds').collection('kinds').find({at:{$type:'date'},'doc.on':{$type:'date'},list:{$size:2},ok:true,ref:{$type:'objectId'}}).toArray()", shop);
    assert.equal(found.content.data.length, 2, "the types stay");
});
