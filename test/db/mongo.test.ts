import { test } from "node:test";
import { assert, child, connect, editRows, labels, run } from "./helper";

test("mongodb", async () => {
    const root = await connect({ dbType: "MongoDB", host: "127.0.0.1", port: 37017 });
    await run("db('shop').collection('item').deleteMany({})", root);
    assert.equal((await run("db('shop').collection('item').insertMany([{name:'ü',n:{a:1}},{name:'b'}])", root)).content.affectedRows, 2);
    const shop = await child(root, "shop");
    assert.deepEqual(await labels(shop), ["Query", "item"]);
    const { type, content } = await run("db('shop').collection('item').find({}).limit(100).toArray()", shop);
    assert.equal(type, "DATA");
    assert.deepEqual(content.data.map((r: any) => r.name), ["ü", "b"]);
    assert.match(content.data[0]._id, /^ObjectID\('/);
    const updated = await run(`db('shop').collection('item').updateOne({_id:${content.data[1]._id}},{$set:{name:'c'}})`, shop);
    assert.equal(updated.content.affectedRows, 1);
    assert.ok(await editRows(shop, "db('shop').collection('item').find({}).limit(100).toArray()"));
    assert.equal((await run("db('shop').collection('item').nope()", shop)).type, "ERROR");
});
