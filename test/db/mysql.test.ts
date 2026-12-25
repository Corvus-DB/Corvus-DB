import { test } from "node:test";
import { readFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { assert, child, connect, editRows, labels, mock, run } from "./helper";
import { bytesOf } from "@/shared/sql";
import { QueryUnit } from "@/service/queryUnit";
import { DumpService } from "@/service/dump/dumpService";

const option = { dbType: "MySQL", host: "127.0.0.1", port: 33306, user: "root", password: "Passw0rd!" };

test("mysql", async t => {
    const root = await connect(option);
    const shop = await child(root, "shop");
    for (const sql of ["drop table if exists `order`, item", "drop view if exists v_item", "drop procedure if exists p_item", "drop function if exists f_one",
        "create table item(id int primary key auto_increment, name varchar(20) not null comment 'the name', price decimal(10,2), big bigint, ok bit(1), at datetime, doc json, raw blob)",
        "insert into item(name,price,big,ok,at,doc) values('Ünï',1.50,9007199254740993,1,'2024-01-02 03:04:05','{\"a\": 1}'),('b',null,null,0,null,null)",
        "create view v_item as select id,name from item", "create procedure p_item() select id,name from item", "create function f_one() returns int deterministic return 1"])
        await shop.execute(sql);

    await t.test("tree", async () => {
        const tables = await child(shop, /^Table/i);
        const item = await child(tables, "item");
        assert.deepEqual((await labels(item)).map(l => l.split(" ")[0]), ["id", "name", "price", "big", "ok", "at", "doc", "raw"]);
        assert.deepEqual(await labels(await child(shop, /^View/i)), ["v_item"]);
        assert.deepEqual(await labels(await child(shop, /^Procedure/i)), ["p_item"]);
        assert.deepEqual(await labels(await child(shop, /^Function/i)), ["f_one"]);
        assert.match(await (item as any).showSource(false), /CREATE TABLE `item`/);
    });
    await t.test("select reaches the results view with metadata", async () => {
        const { type, content } = await run("select * from item limit 100", shop);
        assert.equal(type, "DATA");
        assert.equal(content.primaryKey, "id");
        assert.equal(content.table, "item");
        const [a, b] = content.data;
        assert.equal(a.name, "Ünï");
        assert.equal(a.big, "9007199254740993", "bigint must not lose precision");
        assert.equal(a.at, "2024-01-02 03:04:05");
        assert.equal(a.ok, true);
        assert.equal(b.price, null);
    });
    await t.test("dml, error and stored procedure", async () => {
        assert.equal((await run("update item set name='c' where id=2", shop)).content.affectedRows, 1);
        assert.equal((await run("select * from nope", shop)).type, "ERROR");
        const called = await run("call p_item()", shop);
        assert.equal(called.type, "DATA");
        assert.deepEqual(called.content.data.map((r: any) => r.name), ["Ünï", "c"]);
    });
    await t.test("binary keys stay binary", async () => {
        for (const sql of ["drop table if exists bin", "create table bin(id binary(4) primary key, name varchar(20))", "insert into bin values(x'ff00fe01','a')"]) await shop.execute(sql);
        assert.deepEqual(bytesOf((await run("select * from bin", shop)).content.data[0].id), [255, 0, 254, 1]);
        assert.ok(await editRows(shop, "select * from bin"));
    });
    await t.test("saving edits of the grid", async () => assert.ok(await editRows(shop, "select * from item limit 100")));
    await t.test("failed batch rolls back", async () => {
        const con = await shop.getConnection();
        await assert.rejects(QueryUnit.runBatch(con, ["insert into item(name) values('tx')", "insert into nope values(1)"]) as any);
        assert.equal((await shop.execute<any[]>("select count(*) c from item"))[0].c, "2");
    });
    await t.test("dump round trip", async () => {
        const file = join(tmpdir(), `corvusDB-${process.pid}.sql`);
        mock.answers.saveDialog = new mock.Uri(file);
        mock.answers.quickPick = items => items;
        await new DumpService().dump(shop, true);
        let sql = "";
        for (let i = 0; i < 100 && !/v_item/.test(sql = (() => { try { return readFileSync(file, "utf8"); } catch { return ""; } })()); i++) await new Promise(r => setTimeout(r, 50));
        assert.match(sql, /INSERT INTO/i);
        assert.match(sql, /Ünï/);
    });
    await t.test("wrong password is reported", async () => {
        await assert.rejects(connect({ ...option, password: "nope" }));
    });
});
