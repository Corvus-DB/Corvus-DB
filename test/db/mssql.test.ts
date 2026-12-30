import { test } from "node:test";
import { assert, child, connect, editRows, labels, run } from "./helper";

test("sql server", async t => {
    const root = await connect({ dbType: "SqlServer", host: "127.0.0.1", port: 31433, user: "sa", password: "Passw0rd!", database: "master", authType: "default", encrypt: true });
    const db = await child(root, "master");
    const dbo = await child(db, "dbo");
    await dbo.execute("drop table if exists item");
    await dbo.execute("create table item(id int identity primary key, name nvarchar(20) not null, at datetime2)");
    await dbo.execute("insert into item(name,at) values(N'ü','2024-01-02T03:04:05'),(N'b',null)");

    await t.test("tree", async () => {
        const item = await child(await child(dbo, /^Table/i), "item");
        assert.deepEqual((await labels(item)).map(l => l.split(" ")[0]), ["id", "name", "at"]);
    });
    await t.test("select, dml, error", async () => {
        const { type, content } = await run("select * from item", dbo);
        assert.equal(type, "DATA");
        assert.equal(content.primaryKey, "id");
        assert.deepEqual(content.data.map((r: any) => [r.name, r.at]), [["ü", "2024-01-02 03:04:05"], ["b", null]]);
        assert.equal((await run("select * from nope", dbo)).type, "ERROR");
        assert.equal((await run("select 1 as one", dbo)).content.data[0].one, 1);
        assert.equal((await run("update item set name=N'c' where id=2", dbo)).content.affectedRows, 1);
    });
    await t.test("a script without semicolons", async () => {
        const rows = async (sql: string) => { const { type, content } = await run(sql, dbo); assert.equal(type, "DATA", content.message); return content.data; };
        assert.deepEqual(await rows("create table #t (a int)\ninsert into #t values (1), (2)\n\nselect *\nfrom #t\n\nwhere a > 1"), [{ a: 2 }], "statements share the temporary table");
        assert.deepEqual(await rows("set identity_insert item on\ninsert into item (id, name) values (70, N'x')\nset identity_insert item off\nselect name from item where id = 70"), [{ name: "x" }]);
        assert.deepEqual(await rows("insert into item (name) values (N'y')\nselect scope_identity() as id"), [{ id: 71 }]);
        assert.deepEqual(await rows("declare @a int = 5\nselect @a as a"), [{ a: 5 }]);
        await dbo.execute("delete from item where id >= 70");
    });
    await t.test("saving edits of the grid", async () => assert.ok(await editRows(dbo, "select * from item")));
});
