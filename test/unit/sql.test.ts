import { test } from "node:test";
import * as assert from "node:assert/strict";
import { canUpsert, countSql, deleteSql, insertSql, isUnlimited, isUnsafe, literal, parseFilter, refineSql, rowCheck, splitSelect, splitStatements, statementAt, tableIn, Target, unlimitedSql, updateSql, upsertSql } from "@/shared/sql";
import { copyOf, readDefinition } from "@/shared/definition";
import { conditionOf, foundSql, searchSql } from "@/shared/search";
import { flip, formatRows, parseDelimited, summarize } from "@/shared/text";

const columns = [{ name: "id", simpleType: "int" }, { name: "name", simpleType: "varchar" }, { name: "order", simpleType: "varchar" }];
const target = (dbType: string, extra: Partial<Target> = {}): Target => ({ dbType, table: "item", columns, primaryKeys: [columns[0]], ...extra });

test("literals", () => {
    const of = (value: unknown, type: string, dbType = "MySQL") => literal(value, type, dbType);
    assert.deepEqual([of(null, "int"), of("5", "bigint"), of("5", "varchar"), of("", "varchar"), of("", "int"), of("now()", "datetime")], ["NULL", "5", "'5'", "''", "NULL", "now()"]);
    assert.equal(of("it's \\ (ok)", "text"), "'it''s \\\\ (ok)'");
    assert.equal(of("it's \\", "text", "PostgreSQL"), "'it''s \\'");
    assert.equal(of("it's", "string", "BigQuery"), "'it\\'s'");
    assert.equal(of("é", "nvarchar", "SqlServer"), "N'é'");
    assert.equal(of("1; drop table x", "int"), "'1; drop table x'");
    assert.equal(of({ type: "Buffer", data: [1, 255] }, "blob"), "X'01ff'");
    assert.equal(of({ a: "b'" }, "json"), `'{"a":"b''"}'`);
});
test("insert, update, delete", () => {
    assert.equal(insertSql(target("MySQL"), { name: "a'b", order: null }), "INSERT INTO item (name, `order`) VALUES ('a''b', NULL)");
    assert.equal(updateSql(target("PostgreSQL", { tableRef: "public.item" }), { id: 1, name: "a" }, { name: "b" }), `UPDATE public.item SET "name" = 'b' WHERE "id" = 1`);
    assert.equal(deleteSql(target("MySQL"), [{ id: 1 }, { id: 2 }]), "DELETE FROM item WHERE id IN (1, 2)");
    const both = target("MySQL", { primaryKeys: columns.slice(0, 2) });
    assert.equal(deleteSql(both, [{ id: 1, name: "a" }, { id: 2, name: "b" }]), "DELETE FROM item WHERE (id = 1 AND name = 'a') OR (id = 2 AND name = 'b')");
    assert.throws(() => updateSql(target("MySQL", { primaryKeys: [] }), {}, { name: "b" }), /primary key/);
    const mongo = target("MongoDB", { database: "shop" });
    assert.equal(updateSql(mongo, { _id: "ObjectID('1')" }, { name: "b" }), `db('shop').collection('item').updateOne({_id:ObjectID('1')},{$set:{"name":"b"}})`);
    assert.equal(deleteSql(mongo, [{ _id: "x" }]), `db('shop').collection('item').deleteMany({_id:{$in:["x"]}})`);
    assert.equal(updateSql(target("ElasticSearch"), { _id: "7", _index: "item", a: 1 }, { a: 2 }), `POST /item/_doc/7\n{"a":2}`);
});
test("filter boxes", () => {
    const parse = (text: string) => { const c = parseFilter(text); return c && [c.operator, c.value]; };
    assert.deepEqual(["", "x", ">= 5", "!=x", "!x", "%x%", "!%x%", "null", "!null", "=50%"].map(parse),
        [null, ["=", "x"], [">=", "5"], ["<>", "x"], ["<>", "x"], ["LIKE", "%x%"], ["NOT LIKE", "%x%"], ["IS", null], ["IS NOT", null], ["=", "50%"]]);
});
test("filters and order are added at the outermost level", () => {
    const refine = (sql: string, filters = {}, sort: any = null) => refineSql(sql, filters, sort, columns, "MySQL");
    assert.equal(refine("select * from item limit 100;", { id: ">1" }, { column: "name", descending: true }), "select * from item WHERE id > 1 ORDER BY name DESC limit 100;");
    assert.equal(refine("select * from item where a=1 or b=2 order by x", { name: "null" }), "select * from item WHERE (a=1 or b=2) AND name IS NULL order by x;");
    assert.equal(refine("select (select 1 from b where c) x, 'where' from item", { id: "2" }), "select (select 1 from b where c) x, 'where' from item WHERE id = 2;");
    assert.equal(refine("select a from b union select 1", {}, { column: "id", descending: false }), "SELECT * FROM (select a from b union select 1) corvusDB_result ORDER BY id ASC;");
    assert.equal(refine("select 1"), "select 1");
    assert.equal(refineSql("SELECT TOP 5 * FROM dbo.item;", {}, { column: "id", descending: false }, columns, "SqlServer"), "SELECT TOP 5 * FROM dbo.item ORDER BY id ASC;");
});
test("count, unlimited, table", () => {
    assert.equal(countSql("select *\nfrom item where a=1 order by b limit 10;"), "SELECT count(*) AS total from item WHERE a=1");
    assert.equal(countSql("select a, count(*) from item group by a"), "SELECT count(*) AS total FROM (select a, count(*) from item group by a) corvusDB_result");
    assert.equal(countSql("show tables"), null);
    assert.equal(unlimitedSql("select top 10 * from item order by a offset 5 rows fetch next 10 rows only"), "select  * from item order by a");
    assert.equal(unlimitedSql("select 'limit 5' from item limit 5, 10"), "select 'limit 5' from item");
    assert.deepEqual(tableIn(`select * from "public"."my item" a join b on 1`), { ref: `"public"."my item"`, name: "my item", count: 2 });
    assert.deepEqual(tableIn("SELECT * FROM shop.item;"), { ref: "shop.item", name: "item", count: 1 });
    assert.equal(tableIn("select * from (select 1) x"), null);
    assert.equal(splitSelect("with a as (select 1) select * from a"), null);
});
test("a word in quotes is no table", () => {
    assert.equal(tableIn("select 'from the second file' as origin"), null);
    assert.equal(tableIn("select 'it''s from x' a -- from y\n from item")?.name, "item");
});
test("scripts are split at the semicolons that end a statement", () => {
    assert.deepEqual(splitStatements("select ';' a; -- one; two\nselect 2;;/* ; */\n do $x$ a; b; $x$; update t set a = \";\"", "PostgreSQL"),
        ["select ';' a", "select 2", "do $x$ a; b; $x$", 'update t set a = ";"']);
    assert.deepEqual(splitStatements("-- nothing\n;", "MySQL"), []);
});
test("statements that need care", () => {
    assert.deepEqual(["delete from a", "select 1; update a set b = 'where'", "delete from a where 1=1", "/* x */ update a set b=1 -- where", "insert into a values (1) on duplicate key update b=1"].map(sql => isUnsafe(sql, "MySQL")), [true, true, false, true, false]);
    const open = (sql: string, dbType = "MySQL") => isUnlimited(sql, dbType);
    assert.deepEqual([open("select * from a"), open("select * from a limit 5"), open("select 1"), open("show tables"), open("select * into b from a"), open("select a from b; select 2 from c")], [true, false, false, false, false, false]);
    assert.deepEqual([open("select distinct a from b", "SqlServer"), open("select a from b", "SqlServer"), open("select top 5 a from b", "SqlServer"), open("GET /a", "ElasticSearch")], [false, true, false, false]);
});
test("one of several values", () => {
    const refine = (filter: string) => refineSql("select * from item", { id: filter }, null, columns, "MySQL");
    assert.equal(refine('["1","2",null]'), "select * from item WHERE (id IN (1, 2) OR id IS NULL);");
    assert.equal(refine("[null]"), "select * from item WHERE (id IS NULL);");
    assert.equal(refine("[]"), "select * from item WHERE 1 = 0;");
    assert.deepEqual(parseFilter("[x"), { operator: "=", value: "[x" });
});
test("upsert", () => {
    assert.equal(upsertSql(target("MySQL"), { id: 1, name: "a" }), "INSERT INTO item (id, name) VALUES (1, 'a') ON DUPLICATE KEY UPDATE name = VALUES(name)");
    assert.equal(upsertSql(target("SQLite"), { id: 1, name: "a" }), `INSERT INTO "item" ("id", "name") VALUES (1, 'a') ON CONFLICT ("id") DO UPDATE SET "name" = excluded."name"`);
    assert.match(upsertSql(target("PostgreSQL"), { id: 1 }), /DO NOTHING$/);
    assert.deepEqual([canUpsert(target("SqlServer")), canUpsert(target("MySQL", { primaryKeys: [] })), canUpsert(target("MySQL"))], [false, false, true]);
});
test("rows as text and back", () => {
    const names = ["id", "name"], rows = [{ id: 1, name: "a\t\"b\"\nc" }, { id: 2, name: null }];
    assert.equal(formatRows("tsv", names, rows), 'id\tname\n1\t"a\t""b""\nc"\n2\t');
    assert.deepEqual(parseDelimited(formatRows("tsv", names, rows, { header: false }), "\t"), [["1", 'a\t"b"\nc'], ["2", ""]]);
    assert.deepEqual(parseDelimited("\ufeffa;b,c;d\r\n1;\"x;\ny\"\r\n"), [["a", "b,c", "d"], ["1", "x;\ny"]]);
    assert.equal(formatRows("csv", names, [rows[1]], { header: false, delimiter: ";" }), "2;\r\n");
    assert.equal(formatRows("markdown", names, [{ id: 1, name: "a|b\nc" }]), "| id | name |\n| --- | --- |\n| 1 | a\\|b<br>c |\n");
    assert.deepEqual(flip(names, rows).rows[0], { column: "id", "row 1": 1, "row 2": 2 });
});
test("summary of the selected cells", () => {
    assert.deepEqual(summarize([0.1, "0.2", null, "x", ""]), { count: 5, numbers: 2, sum: 0.3, average: 0.15, min: 0.1, max: 0.2 });
    assert.equal(summarize([]).numbers, 0);
});
test("the statement at the cursor of the query box", () => {
    const at = (sql: string) => statementAt(sql.replace("|", ""), sql.indexOf("|"), "MySQL")?.text;
    assert.deepEqual([at("|select 1; select 2"), at("select 1; sel|ect 2;"), at("select ';|'; select 2"), at("select 1;\n\n|"), at("  |select 1")], ["select 1", "select 2", "select ';'", "select 1", "select 1"]);
    assert.deepEqual([at("|"), at("begin select 1; select| 2; end")], [undefined, undefined]);
});
test("a row without a primary key is found by its values", () => {
    const more = [...columns, { name: "doc", type: "json" }, { name: "f", type: "double" }], bare = (dbType = "MySQL") => target(dbType, { columns: more, primaryKeys: [], byValues: true }), row = { id: 1, name: null, doc: "{}", f: 0.1 };
    assert.equal(updateSql(bare(), row, { name: "a" }), "UPDATE item SET name = 'a' WHERE id = 1 AND name IS NULL");
    assert.deepEqual(rowCheck(bare(), [row, { name: "it's" }]), { sql: "SELECT count(*) AS total FROM item WHERE (id = 1 AND name IS NULL) OR (name = 'it''s')", expected: 2 });
    assert.throws(() => deleteSql(bare(), [{ doc: "{}" }]), /no column that tells its rows apart/);
    assert.throws(() => deleteSql(target("MySQL", { primaryKeys: [] }), [row]), /no primary key/);
});
test("searching a table", () => {
    const of = (type: string, text: string, dbType = "PostgreSQL") => conditionOf({ name: "a", type }, text, dbType);
    assert.equal(of("text", "It's 5%"), `LOWER(CAST("a" AS text)) LIKE '%it''s 5!%%' ESCAPE '!'`);
    assert.deepEqual([of("integer", "12"), of("integer", "x"), of("bytea", "x"), of("boolean", "true"), of("integer", "1; drop")], ['"a" = 12', undefined, undefined, undefined, undefined]);
    assert.equal(of("nvarchar(9)", "[Ü]", "SqlServer"), "LOWER(CAST(a AS nvarchar(max))) LIKE N'%![ü]%' ESCAPE '!'");
    assert.equal(of("integer", "x", "SQLite"), `CAST("a" AS TEXT) LIKE '%x%' ESCAPE '!'`, "SQLite keeps texts in numbers too");
    assert.equal(searchSql("SELECT * FROM t LIMIT 9;", ["a = 1", "b = 1"]), "SELECT count(*) AS total, SUM(CASE WHEN a = 1 THEN 1 ELSE 0 END) AS c0, SUM(CASE WHEN b = 1 THEN 1 ELSE 0 END) AS c1 FROM (SELECT * FROM t LIMIT 9) s");
    assert.equal(foundSql("SELECT TOP 9 * FROM dbo.[a b];", ["a = 1", "b = 1"]), "SELECT * FROM dbo.[a b] WHERE a = 1 OR b = 1");
});
test("the statements that copy a table", () => {
    const lite = readDefinition("CREATE TABLE a (id INTEGER PRIMARY KEY AUTOINCREMENT, up INT REFERENCES a(id), b AS (id * 2), CONSTRAINT c CHECK (up > 0)); CREATE INDEX i ON a(up)", "SQLite"), copy = copyOf(lite, "a2", "SQLite", true);
    assert.match(copy[0], /REFERENCES "a2"/, "a table that refers to itself");
    assert.doesNotMatch(copy[0], /CONSTRAINT/, "the names are taken");
    assert.deepEqual(copy.slice(1), ['CREATE INDEX "i_a2" ON "a2" ("up")', 'INSERT INTO "a2" ("id", "up") SELECT "id", "up" FROM "a"']);
    assert.deepEqual(copyOf(readDefinition("CREATE TABLE `s`.`a` (`id` int)", "MySQL"), "b", "MySQL", false), ["CREATE TABLE `s`.`b` LIKE `s`.`a`"]);
});
