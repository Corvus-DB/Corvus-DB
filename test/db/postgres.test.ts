import { test } from "node:test";
import { assert, child, connect, editRows, labels, run } from "./helper";

test("postgres", async t => {
    const root = await connect({ dbType: "PostgreSQL", host: "127.0.0.1", port: 35432, user: "postgres", password: "Passw0rd!", database: "postgres" });
    const db = await child(root, "postgres");
    const schema = await child(db, "public");
    await schema.execute(`drop table if exists item cascade; create table item(id serial primary key, name text not null, big bigint, at timestamptz, doc jsonb, tags text[]);
        insert into item(name,big,at,doc,tags) values('ü',9007199254740993,'2024-01-02 03:04:05Z','{"a":1}','{x,y}'),('b',null,null,null,null);
        create view v_item as select id from item;
        drop table if exists line; create table line(no int generated always as identity primary key, item_id int references item(id) unique);`);

    await t.test("tree", async () => {
        const item = await child(await child(schema, /^Table/i), "item");
        assert.deepEqual((await labels(item)).map(l => l.split(" ")[0]), ["id", "name", "big", "at", "doc", "tags"]);
        assert.deepEqual(await labels(await child(schema, /^View/i)), ["v_item"]);
        assert.deepEqual((await labels(await child(await child(schema, /^Table/i), "line"))).map(l => l.split(" ")[0]), ["no", "item_id"], "a column with two constraints is one column");
    });
    await t.test("columns that fill themselves", async () => {
        const { content } = await run("select * from line", schema);
        assert.deepEqual(content.columnList.map((c: any) => [c.name, c.extra, c.key]), [["no", "identity", "PRIMARY KEY"], ["item_id", null, "UNIQUE"]]);
    });
    await t.test("select", async () => {
        const { type, content } = await run("select * from item order by id limit 100", schema);
        assert.equal(type, "DATA");
        assert.equal(content.primaryKey, "id");
        assert.equal(content.data[0].big, "9007199254740993");
        assert.equal(content.data[0].name, "ü");
    });
    await t.test("dml and recovery after an error", async () => {
        assert.equal((await run("update item set name='c' where id=2", schema)).content.affectedRows, 1);
        assert.equal((await run("select * from nope", schema)).type, "ERROR");
        assert.equal((await run("select * from item", schema)).type, "DATA");
    });
    await t.test("saving edits of the grid", async () => assert.ok(await editRows(schema, "select * from item order by id limit 100")));
    await t.test("server-side disconnect is survived", async () => {
        const [{ pid }] = await schema.execute<any[]>("select pg_backend_pid() pid");
        await db.execute(`select pg_terminate_backend(${pid})`, "killer");
        await new Promise(r => setTimeout(r, 200));
        assert.equal((await run("select 1 as one", schema)).content.data[0].one, 1);
    });
});
