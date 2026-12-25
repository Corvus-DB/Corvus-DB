import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runTool } from "@/common/runTool";
import { scanKeys } from "@/model/redis/redisConnectionNode";
import { documentsOf } from "@/service/connect/mongoConnection";
import { geometryText } from "@/service/connect/convert/mysqlTypeCast";
import { blobOf, boolAs, describeBytes, formatJson, inputOf, keepStyle, kindOf, nowAs, pickable, problemOf, withPicked, yesOrNo } from "@/shared/cells";
import { linkOf, linksIn } from "@/shared/links";
import { coerceLike, insertSql, literal, updateSql } from "@/shared/sql";
import { ObjectId } from "mongodb";

const input = (type: string, dbType = "MySQL", more: object = {}) => inputOf({ name: "a", type, ...more }, dbType);
const kind = (...of: Parameters<typeof input>) => input(...of).kind;

test("the kind of a column, for every server", () => {
    assert.deepEqual(["tinyint(1)", "bit(1)", "bit(8)", "tinyint(4)", "set('a','b')", "datetime(6)", "date", "time", "json", "longblob", "varbinary(9)", "year", "point", "varchar(9)", "binary_float"].map(type => kind(type)),
        ["bool", "bool", "number", "number", "choices", "datetime", "date", "time", "json", "bytes", "bytes", "other", "other", "text", "number"]);
    assert.deepEqual(["integer[]", "text[]", "jsonb", "bytea", "uuid", "interval", "inet", "int4range", "timestamp with time zone", "time without time zone", "boolean", "numeric(10,2)", "bit(8)"].map(type => kind(type, "PostgreSQL")),
        ["array", "array", "json", "bytes", "uuid", "other", "other", "other", "datetime", "time", "bool", "number", "other"]);
    assert.deepEqual(input("mood", "PostgreSQL", { choices: "'so so','it''s'" }).choices, ["so so", "it's"]);
    assert.deepEqual(["bit", "uniqueidentifier", "datetimeoffset", "timestamp", "image", "money"].map(type => kind(type, "SqlServer")), ["bool", "uuid", "datetime", "bytes", "bytes", "number"]);
    assert.equal(input("timestamp", "SqlServer").filled, "always");
    assert.deepEqual(["Nullable(DateTime)", "Array(Int32)", "LowCardinality(String)"].map(type => kind(type, "ClickHouse")), ["datetime", "other", "text"]);
    assert.deepEqual(["object", "array", "objectId", "bool"].map(type => kind(type, "MongoDB")), ["json", "array", "other", "bool"]);
});
test("the kind of a value can differ from its column", () => {
    assert.equal(kindOf(input("tinyint(1)"), 5), "number");
    assert.equal(kindOf(input("varchar(9)"), '{"a":1}'), "json");
    assert.equal(kindOf(input("varchar(9)"), "{a}"), "text");
    assert.equal(kindOf(input("blob"), "a text"), "text");
    assert.equal(kindOf(input("blob"), "0xcafe"), "bytes");
    assert.equal(kindOf(undefined, true), "bool");
    assert.equal(kindOf(undefined, { type: "Buffer", data: [1, 2] }), "bytes");
});
test("yes and no", () => {
    assert.deepEqual([null, 1, "0", true, "f", 5, { type: "Buffer", data: [1] }].map(yesOrNo), [null, true, false, true, false, undefined, true]);
    assert.equal(boolAs(input("tinyint(1)"), true, 0), "1");
    assert.equal(boolAs(input("bit(1)"), true, true), true); // as it was
});
test("picking a date keeps what the picker cannot hold", () => {
    assert.deepEqual(pickable("datetime", "2026-01-02 03:04:05.123456+05:30"), { main: "2026-01-02T03:04:05", rest: ".123456+05:30" });
    assert.equal(withPicked("datetime", "2026-01-02 03:04:05.5+00", "2027-01-02T03:04"), "2027-01-02 03:04:00.5+00");
    assert.equal(withPicked("datetime", "2026-01-02T03:04:05.000Z", "2027-01-02T03:04:06"), "2027-01-02T03:04:06.000Z");
    assert.equal(withPicked("date", "", "2027-01-02"), "2027-01-02");
    for (const text of ["infinity", "0000-00-00 00:00:00", "now()"]) assert.equal(pickable("datetime", text), null);
    assert.match(nowAs("datetime", true), /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d[+-]\d\d:\d\d$/);
});
test("json keeps its digits and its style", () => {
    const text = '{"id":12345678901234567890,"a":[],"b":[1.10,{"c":"x, {y}"}]}';
    assert.equal(formatJson(text), '{\n  "id": 12345678901234567890,\n  "a": [],\n  "b": [\n    1.10,\n    {\n      "c": "x, {y}"\n    }\n  ]\n}');
    assert.equal(formatJson('["a]"]'), '[\n  "a]"\n]');
    assert.equal(keepStyle(text, formatJson(text)), text);
    assert.equal(keepStyle('{"a": 1}', '{\n  "a": 2\n}'), '{"a":2}');
    assert.equal(keepStyle('{"a": 1}', "{"), "{");
    assert.ok(problemOf("json", "{") && problemOf("array", '{"a":1') == undefined && problemOf("array", "5") && problemOf("uuid", "x") && !problemOf("json", ""));
});
test("bytes are described, texts are not", () => {
    const png = [0x89, 0x50, 0x4e, 0x47, ...Array(2044).fill(0)];
    assert.equal(describeBytes({ type: "Buffer", data: png }), "PNG · 2 KB");
    assert.equal(describeBytes("0x89504e47" + "00".repeat(40), "bytes"), "PNG · 44 bytes");
    assert.equal(describeBytes("0x" + "ab".repeat(40), "text"), undefined);
    assert.equal(describeBytes("a long text that has more than sixty four characters in it, and no bytes at all"), undefined);
    assert.deepEqual(blobOf("0xCAfe"), [202, 254]);
});
test("typed values become literals of their type", () => {
    assert.equal(literal(["a", null, 'q"\\'], "ARRAY", "PostgreSQL"), `'{"a",NULL,"q\\"\\\\"}'`);
    assert.equal(literal("[12345678901234567890, [1]]", "ARRAY", "PostgreSQL"), `'{"12345678901234567890",{"1"}}'`);
    assert.equal(literal("{1,2}", "ARRAY", "PostgreSQL"), "'{1,2}'");
    assert.equal(literal("0xcafe", "blob", "MySQL"), "X'cafe'");
    assert.equal(literal("0xcafe", "varchar", "MySQL"), "'0xcafe'");
    assert.equal(literal("007", "longtext", "MySQL"), "'007'");
    assert.equal(literal("2", "enum", "MySQL"), "'2'"); // a number would be the index
    assert.equal(literal("[1,10)", "int4range", "PostgreSQL"), "'[1,10)'");
    assert.equal(literal("SRID=4326;POINT(1 2)", "point"), "ST_GeomFromText('POINT(1 2)', 4326, 'axis-order=long-lat')");
    assert.equal(literal("POINT(1 2)", "point"), "ST_GeomFromText('POINT(1 2)')");
    assert.equal(coerceLike(null, "[1]", "array") instanceof Array, true);
    assert.equal(coerceLike(undefined, "5", "number"), 5);
    const target = { dbType: "MongoDB", table: "t", columns: [{ name: "at", type: "datetime" }], primaryKeys: [{ name: "_id" }] };
    const id = "ObjectID('0123456789abcdef01234567')";
    assert.match(updateSql(target, { _id: id }, { at: "2026-01-02T00:00:00.000Z", ref: id, in: { x: { $oid: "0123456789abcdef01234567" } } }), /"at":new Date\("2026-01-02T00:00:00.000Z"\),"ref":ObjectID\('0123456789abcdef01234567'\),"in":\{"x":ObjectID\('0123456789abcdef01234567'\)\}/);
    assert.match(insertSql(target, { at: "x" }), /"at":"x"/);
});
test("documents with different fields share a table", () => {
    const id = new ObjectId("0123456789abcdef01234567"), { rows, fields } = documentsOf([{ _id: id, a: null }, { _id: id, a: { b: id }, at: new Date(0), tags: ["x"], n: 1, ok: true }]);
    assert.deepEqual(fields.map(({ name, type }) => `${name}:${type}`), ["_id:objectId", "a:object", "at:datetime", "tags:array", "n:number", "ok:bool"]);
    assert.deepEqual(rows[1], { _id: "ObjectID('0123456789abcdef01234567')", a: { b: { $oid: "0123456789abcdef01234567" } }, at: "1970-01-01T00:00:00.000Z", tags: ["x"], n: 1, ok: true });
    assert.deepEqual(documentsOf([3]).rows, [{ value: 3 }]);
});
test("geometry of MySQL as text", () => {
    const point = Buffer.alloc(25);
    point.writeUInt32LE(4326, 0); point[4] = 1; point.writeUInt32LE(1, 5); point.writeDoubleLE(1.5, 9); point.writeDoubleLE(2, 17);
    assert.match(geometryText(point), /^SRID=4326;POINT ?\(1.5 2\)$/);
});
test("redis keys are read in steps", async () => {
    const pages: Record<string, [string, string[]]> = { 0: ["7", ["a", "b"]], 7: ["9", ["b", "c"]], 9: ["0", ["d"]] };
    const client = { scan: async (cursor: string) => pages[cursor] } as any;
    assert.deepEqual(await scanKeys(client), { keys: ["a", "b", "c", "d"], more: false });
    assert.deepEqual(await scanKeys(client, 2), { keys: ["a", "b"], more: true });
});
test("command line clients get any name and password, and tell what went wrong", { skip: process.platform == "win32" }, async () => {
    const folder = mkdtempSync(join(tmpdir(), "corvusDB tool ")), log = join(folder, "log"), tool = join(folder, "mysqldump"), { PATH } = process.env;
    writeFileSync(tool, `#!/bin/sh\nprintf '%s|' "$MYSQL_PWD" "$@" > "${log}"\n[ "$MYSQL_PWD" = bad ] && { echo "Access denied" >&2; exit 2; }\nexit 0\n`);
    chmodSync(tool, 0o755);
    process.env.PATH = `${folder}:${PATH}`;
    const node = { host: "h", port: 3306, user: "u", password: `p'"$(x) y`, getConnectId: () => "" } as any;
    try {
        await runTool("t", "mysqldump", node, ["--result-file=/a b/c'd.sql", "my db"]);
        assert.equal(readFileSync(log, "utf8"), `p'"$(x) y|-h|h|-P|3306|-u|u|--result-file=/a b/c'd.sql|my db|`);
        await assert.rejects(runTool("t", "mysqldump", { ...node, password: "bad" }, []), /Access denied/);
    } finally { process.env.PATH = PATH; }
});

test("links in values", () => {
    const signed = "https://s3.example.com/a%2Fb.png?X-Sig=a%2Bb%3D&n=1#top";
    assert.deepEqual([` ${signed}\n`, "HTTP://localhost:3000", "see https://a.com", "https://a.com https://b.com", "ftp://a.com", "javascript:alert(1)", "https://", "command:x", 5, null, { a: "https://a.com" }].map(linkOf),
        [signed, "HTTP://localhost:3000", ...Array(9).fill(undefined)]);
    const of = (text: string) => linksIn(text).map(({ from, to, url }) => { assert.ok(text.slice(from, to).startsWith("http")); return url; });
    assert.deepEqual(of(JSON.stringify({ a: signed, b: ["http://x.io/1", "see https://a.com/x."], c: "(https://b.com/y)", d: "https://en.wikipedia.org/wiki/A_(b)", e: '<a href="https://c.com/z">' })),
        [signed, "http://x.io/1", "https://a.com/x", "https://b.com/y", "https://en.wikipedia.org/wiki/A_(b)", "https://c.com/z"]);
    assert.deepEqual(of(String.raw`{"php": "https:\/\/a.com\/b?x=1\u0026y=2"}`), ["https://a.com/b?x=1&y=2"]);
});
