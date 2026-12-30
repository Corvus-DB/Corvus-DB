import { test } from "node:test";
import * as assert from "node:assert/strict";
import "@/extension";
import { SQLParser } from "@/provider/parser/sqlParser";
import { ConnectionManager } from "@/service/connectionManager";
import { DelimiterHolder } from "@/service/common/delimiterHolder";
import { placeAt, tableAt, visibleTables } from "@/shared/scope";
import { isUnsafe, splitStatements, statementAt } from "@/shared/sql";
import { writes } from "@/shared/writes";
import { Position, textDocument } from "../vscode-mock";

const [MY, PG, MS, ORA, LITE, DUCK, CLICK] = ["MySQL", "PostgreSQL", "SqlServer", "Oracle", "SQLite", "DuckDB", "ClickHouse"];

test("a statement ends where the next one begins", () => {
    const scripts: [string, string[]][] = [
        [MY, ["select * from a", "select * from b"]],
        [MY, ["select *\nfrom a\n\nwhere id = 1", "update b\nset x = 1\nwhere id = 2", "delete from c where id = 3", "insert into d (a)\nvalues (1), (2)", "show tables", "desc a", "use shop", "truncate table d"]],
        [MY, ["insert into a (x)\nselect 1", "insert into a set x = 1\non duplicate key\nupdate x = values(x)", "replace into a\nselect * from b", "select 2"]],
        [MY, ["create table a (id int, update_at int)", "create table if not exists b like a", "drop table if exists c", "alter table a\ndrop column x,\ndrop column y", "alter table b add z int", "drop table b"]],
        [MY, ["set @a = 1", "select @a", "explain\nselect 1", "explain select 1", "call p(1)", "start transaction", "update a set b = 1 where c = 2", "commit", "select 1"]],
        [PG, ["with a as (select 1),\nb as (\n\nselect 2)\n\nselect * from a, b", "with recursive t(n) as (\nselect 1\nunion all\nselect n + 1 from t)\ninsert into x\nselect n from t", "select 1"]],
        [PG, ["select 1\nunion all\n\nselect 2\nexcept\nselect 3", "create view v as\nselect 1", "create materialized view w as\nwith a as (select 1)\nselect * from a", "refresh materialized view w"]],
        [PG, ["insert into a values (1)\non conflict (id) do\nupdate set b = 2", "merge into a using b on a.id = b.id\nwhen matched then\nupdate set x = 1\nwhen not matched then\ninsert values (1)", "grant select,\ninsert on a to b", "comment on table a is 'x'", "vacuum", "analyze a", "select 1"]],
        [PG, ["select * from a\nfor update", "select $1, a ->> 'x'\nfrom b where c = any(?)", "select $$\nselect 1\n$$"]],
        [MS, ["select * from [a b] with (nolock)", "update a\nset x = 1\nfrom a\njoin b on a.id = b.id", "delete a\nfrom a\njoin b on a.id = b.id", "insert into a\nexec p", "exec p 1", "set nocount on", "select 1", "begin tran", "drop table a", "rollback"]],
        [ORA, ["select 1 from dual\nminus\nselect 2 from dual", "merge into a using b on (a.id = b.id) when matched then\nupdate set x = 1\ndelete where (y = 2)", "select a from b order by a\ndesc\n", "select 1 from dual"]],
        [DUCK, ["select 1 as a union all by name\nselect 2 as b", "select * from a order by name", "select 3"]],
        [CLICK, ["alter table a\nupdate x = 1 where y = 2", "alter table a\ndelete where y = 2", "alter table a\ndrop partition 1", "insert into a settings x = 1\nselect 1", "select 1"]],
    ];
    for (const [dbType, statements] of scripts) {
        const trimmed = statements.map(sql => sql.trim());
        assert.deepEqual(splitStatements(statements.join("\n"), dbType), trimmed, `${dbType}, a line each`);
        assert.deepEqual(splitStatements(statements.join("\n\n-- it's; next\n/* select 1 */\n"), dbType), trimmed, `${dbType}, with comments between`);
        assert.deepEqual(splitStatements(statements.join(";\r\n") + ";", dbType), trimmed, `${dbType}, with semicolons`);
    }
});

test("what belongs together stays together", () => {
    const whole: [string, ...string[]][] = [
        [MY, "create trigger t before insert on a for each row\nupdate b set x = 1", "create definer = `a`@`b` procedure p()\nselect 1", "create event e on schedule every 1 day do\ndelete from a", "alter table a\ntruncate partition p0", "create user a identified by 'x'\nset x = 1",
            "select a\nfrom b\nuse index (c)\norder by a\ndesc limit 1", "select if(a, 1, 2),\nif(b, 1, 2),\nreplace(c, 'a', 'b'),\ntruncate(d, 2)\nfrom e", "explain\nupdate a\nset b = 1", "create table a\nselect * from b", "select * from a where b in (\n\nselect 1\n\n)", "select 'a\n\nselect 1\n'",
            "select /* \nselect 2 */ 1", "begin\nselect 1", "values row(1)\nselect 1"],
        [PG, "create function f() returns int language sql as $$\nselect 1\n\nselect 2\n$$", "do $$\nbegin\nupdate a set b = 1;\nend\n$$", "create rule r as on insert to a do instead\nselect 1", "create trigger t after insert on a for each row\nexecute function f()",
            "alter default privileges in schema a\ngrant select on tables to b", "alter publication p\ndrop table a", "create policy p on a for\nselect using (true)", "create table a (id int)\nwith (fillfactor = 70)", "copy (select 1) to stdout\nwith csv", "prepare p as\nselect 1", "from a\nselect b"],
        [MS, "declare @a int = 1\nselect @a", "if exists (select 1)\ndrop table a", "while 1 = 1\nupdate a set b = 1", "create or alter proc p as\nselect 1\nselect 2", "with x as (select 1 a)\ndelete from x", "select 1\nif @a = 1\ndrop table a", "drop table a\nif exists (select 1)\ndrop table b", "insert into a (b)\noutput inserted.b\nselect 1", "insert into a values (1)\nselect scope_identity()"],
        [ORA, "insert all\ninto a values (1)\ninto b values (2)\nselect * from dual", "create package p as\nprocedure q", "alter session\nset current_schema = a"],
        [LITE, "create trigger t after insert on a\nbegin\nupdate b set c = 1"],
        [CLICK, "with 1 as x\nselect x", "create materialized view v engine = Memory\nas\nselect 1", "alter table a on cluster c\nupdate x=1 where 1"],
        ["Neo4j", "match (n)\ncreate (m)\nset n.a = 1\ndelete n", "match (n)\nwith n as m\ncall db.labels() yield label\nreturn m"],
    ];
    for (const [dbType, ...statements] of whole) for (const sql of statements) assert.deepEqual(splitStatements(sql, dbType), [sql], dbType);
});

test("a statement without a semicolon hides nothing from the checks", () => {
    assert.equal(isUnsafe("select 1\ndelete from a", MY), true);
    assert.equal(isUnsafe("delete from a # where\nselect 1 from b where c", MY), true);
    assert.equal(isUnsafe("delete from a\n\n\nwhere id = 1\nselect 1", MY), false);
    assert.equal(writes("select 1\n\ndrop table a", PG), true);
    assert.deepEqual(splitStatements("/*My note; x */ select 1; /*!50000 set a = 1 */; /*M! set b = 1 */", MY), ["select 1", "/*!50000 set a = 1 */", "/*M! set b = 1 */"]);
});

test("the editor runs the statement of the cursor", () => {
    const document: any = textDocument("select 1 -- one\n\n-- two\nselect 2 /* ; */,\n\n3\nselect 3; select 4;  \n\nupdate a\nset b = 1 "), at = (line: number, character = 0) => SQLParser.parseBlockSingle(document, new Position(line, character) as any)?.sql;
    assert.deepEqual(SQLParser.parseBlocks(document).map(({ range }) => [range.start.line, range.end.line, range.end.character]), [[0, 0, 8], [3, 5, 1], [6, 6, 8], [6, 6, 18], [8, 9, 9]]);
    assert.deepEqual([at(0), at(0, 15), at(1), at(2), at(4), at(6, 3), at(6, 9), at(6, 14), at(6, 21), at(7), at(9, 10)], ["select 1", "select 1", "select 2 ,\n\n3", "select 2 ,\n\n3", "select 2 ,\n\n3", "select 3", "select 3", "select 4", "select 4", "update a\nset b = 1", "update a\nset b = 1"]);
    assert.equal(SQLParser.parseBlockSingle(textDocument("-- nothing") as any, new Position(0, 0) as any), undefined);
    assert.deepEqual(statementAt("select 1\nselect 2", 12, MY), { text: "select 2", from: 9, to: 17 });

    const connection = ConnectionManager.tryGetConnection;
    ConnectionManager.tryGetConnection = () => ({ dbType: MY, getConnectId: () => "delimiter-test" }) as any;
    try {
        DelimiterHolder.parseBatch("delimiter $$", "delimiter-test");
        assert.deepEqual(SQLParser.parseBlocks(textDocument("create procedure p()\nbegin\nselect 1;\nselect 2;\nend$$\nselect 3$$") as any).map(({ sql }) => sql), ["create procedure p()\nbegin\nselect 1;\nselect 2;\nend", "select 3"]);
    } finally { ConnectionManager.tryGetConnection = connection; }
});

test("completion and definitions keep to their statement", () => {
    const tables = (marked: string) => { const place = placeAt(marked.replace("|", ""), marked.indexOf("|"), MY)!; return [visibleTables(place.scope).map(({ path }) => path.join(".")), place.partial, place.clause]; };
    assert.deepEqual(tables("select * from a\n\nselect | from b\n\nselect * from c"), [["b"], "", "columns"]);
    assert.deepEqual(tables("select * from a where x|\n\nselect * from c")[0], ["a"]);
    const sql = "select x.id from a x\nselect x.id from b x";
    assert.deepEqual(tableAt(sql, sql.lastIndexOf("x.id"), MY)?.path, ["b"]);
});
