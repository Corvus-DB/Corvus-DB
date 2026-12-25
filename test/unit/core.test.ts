import { test } from "node:test";
import * as assert from "node:assert/strict";
import "@/extension"; // resolves the import cycles in the order vscode does
import { ServiceManager } from "@/service/serviceManager";
import sqlFormatter from "@/service/format/sqlFormatter";
import Parser from "@/model/ftp/lib/parser";
import { wrapByDb } from "@/common/wrapper";
import { DelimiterHolder } from "@/service/common/delimiterHolder";
import { SQLParser } from "@/provider/parser/sqlParser";
import { FileManager } from "@/common/filesManager";
import { withoutEmptyLists } from "@/model/interface/sshConfig";
import { parseResultSet } from "@/service/connect/sqlite/resultSetParser";
import { DatabaseType } from "@/common/constants";
import { context, Position } from "../vscode-mock";

new ServiceManager(context);

const doc = (text: string): any => {
    const lines = text.split("\n");
    return { lineCount: lines.length, lineAt: (i: number) => ({ text: lines[i] }), getText: () => text };
};

test("format sql", () => {
    assert.equal(sqlFormatter.format("select a,b from t where a=1 and b in (1,2) order by a limit 1,2"),
        "select\n  a,\n  b\nfrom\n  t\nwhere\n  a = 1\n  and b in (1, 2)\norder by\n  a\nlimit\n  1, 2");
});
test("format does not let a line comment swallow the closing paren", () => {
    assert.match(sqlFormatter.format("select (1 -- c\n)"), /-- c\n\s*\)/);
});
test("ftp listing: unix, msdos, noise", () => {
    const unix: any = Parser.parseListEntry("drwxr-xr-t  2 bob staff 4096 Jan 02 2020 my dir");
    assert.deepEqual([unix.type, unix.name, unix.size, unix.owner, unix.sticky, unix.rights.other], ["d", "my dir", 4096, "bob", true, "rx"]);
    const link: any = Parser.parseListEntry("lrwxrwxrwx 1 a b 3 Jan 02 2020 x -> y");
    assert.deepEqual([link.name, link.target], ["x", "y"]);
    const dos: any = Parser.parseListEntry("10-23-12  03:25PM       <DIR>          pub");
    assert.deepEqual([dos.type, dos.name, dos.date.getHours()], ["d", "pub", 15]);
    assert.equal(Parser.parseListEntry("total 12"), null);
});
test("identifier quoting", () => {
    assert.equal(wrapByDb("a.b", "PostgreSQL"), '"a"."b"');
    assert.equal(wrapByDb("order", "MySQL"), "`order`");
    assert.equal(wrapByDb("order", "SqlServer"), "[order]");
    assert.equal(wrapByDb("plain", "MySQL"), "plain");
});
test("delimiter", () => {
    assert.equal(DelimiterHolder.parseBatch("delimiter $$\nselect 1$$").sql.trim(), "select 1;");
});
test("statement under cursor", () => {
    const text = "select 1;\n-- note; ignored\nselect ';' /* ; */ from t;\nselect 3";
    const at = (line: number) => SQLParser.parseBlockSingle(doc(text), new Position(line, 2) as any).sql.trim();
    assert.equal(at(0), "select 1");
    assert.equal(at(2), "select ';'  from t");
    assert.equal(at(3), "select 3");
    assert.equal(SQLParser.parseBlocks(doc(text)).length, 3);
});
test("paging", () => {
    const page = (t: DatabaseType, sql: string) => ServiceManager.getPageService(t).build(sql, 3, 10);
    assert.equal(page(DatabaseType.MYSQL, "select * from t limit 10"), "select * from t LIMIT 20,10");
    assert.match(page(DatabaseType.PG, "select * from t limit 10"), /limit 10 offset 20/i);
    assert.match(page(DatabaseType.MONGO_DB, "db('a').collection('b').find({}).limit(10)"), /skip\(20\)/);
});
test("only files in our own storage are query files", () => {
    assert.equal(FileManager.contains(context.globalStoragePath + "/k@@h@1/x.sql"), true);
    assert.equal(FileManager.contains("/tmp/other/x.sql"), false);
    assert.equal(FileManager.contains(context.globalStoragePath + "-evil/x.sql"), false);
});
test("empty ssh algorithm lists are dropped", () => {
    assert.deepEqual(withoutEmptyLists({ cipher: [], kex: ["a"] }), { kex: ["a"] });
});
test("sqlite cli output, old and new format", () => {
    const rows = [["1", "ü \"q\"\n;", null], ["-2.5", "", "x"]];
    const old = `select ';' a;\n"a" "b" "c"\n"1" "\\303\\274 \\"q\\"\\n;" "__corvusDB_null__"\n"-2.5" "" "x"\ncreate table t(a);\n`;
    const now = `select ';' a;\n"a" "b" "c"\n1 "ü \\"q\\"\\n;" __corvusDB_null__\n-2.5 "" "x"\ncreate table t(a);\n`;
    for (const text of [old, now])
        assert.deepEqual(parseResultSet(text), [{ stmt: "select ';' a;", header: ["a", "b", "c"], rows }, { stmt: "create table t(a);", header: [], rows: [] }]);
});
