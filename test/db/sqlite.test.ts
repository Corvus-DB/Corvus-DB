import { test } from "node:test";
import { execFileSync } from "child_process";
import { mkdtempSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import SQLite from "@/service/connect/sqlite";
import * as mock from "../vscode-mock";
import { assert, child, connect, editRows, labels, run, services } from "./helper";

test("sqlite", async () => {
    const root = await connect({ dbType: "SQLite", dbPath: join(mkdtempSync(join(tmpdir(), "db next ")), "a.db") });
    await root.execute("create table item(id integer primary key, name text)");
    await root.execute("insert into item values(1,'ü \"q\"'),(2,null)");
    const item = await child(await child(root, /^Table/i), "item");
    assert.deepEqual((await labels(item)).map(l => l.split(" ")[0]), ["id", "name"]);
    const { type, content } = await run("select * from item", root);
    assert.equal(type, "DATA");
    assert.equal(content.data[0].name, 'ü "q"');
    assert.equal(content.primaryKey, "id");
    assert.equal(content.data[1].name, null);
    assert.equal((await run("select * from item where id=99", root)).content.fields.length, 2, "empty result keeps its columns");
    assert.equal((await run("select * from nope", root)).type, "ERROR");
    assert.ok(await editRows(root, "select * from item"));
});

test("sqlite: several statements on one line stay apart", async () => {
    const result: any = await new SQLite(":memory:").query(`create table t(a text); insert into t values('x;"y"\n'),(null),('NULL'),(9007199254740993); -- it's; fine
        create trigger g after insert on t begin select 1; select 2; end; select a from t; select 'z' z, x'ff01' b;;`);
    const sets = result.filter((r: any) => r.rows.length);
    assert.deepEqual(sets.map((r: any) => r.rows), [
        [{ a: 'x;"y"\n' }, { a: null }, { a: "NULL" }, { a: "9007199254740993" }],
        [{ z: "z", b: "ff01" }],
    ]);
});

test("sqlite: the first query knows its table, also without a port in the config file", async () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), "corvusDB-")), "a.db"), before = mock.context.globalState.get("corvusDB.connections");
    execFileSync("sqlite3", [dbPath, "create table item(id integer primary key)"]);
    await mock.context.globalState.update("corvusDB.connections", { hand: { dbType: "SQLite", dbPath, name: "hand", key: "hand" } });
    const { content } = await run("select * from item", (await services.provider.getConnectionNodes())[0]);
    await mock.context.globalState.update("corvusDB.connections", before);
    assert.equal(content.primaryKey, "id");
});
