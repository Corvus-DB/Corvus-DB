import { test } from "node:test";
import { assert, connect, editRows, labels, run } from "./helper";

test("elasticsearch", async () => {
    const root = await connect({ dbType: "ElasticSearch", host: "127.0.0.1:39200", esAuth: "none", connectTimeout: 10000 });
    await root.execute("DELETE /item?ignore_unavailable=true");
    assert.equal((await run('POST /item/_doc/1?refresh=true\n{"name":"ü","n":1}', root)).content.affectedRows, 1);
    assert.equal((await run('POST /item/_bulk?refresh=true\n{"index":{"_id":"2"}}\n{"n":2}\n{"delete":{"_id":"2"}}', root)).content.affectedRows, 2);
    const { type, content } = await run('GET /item/_search\n{"query":{"match_all":{}}}', root);
    assert.equal(type, "DATA");
    assert.equal(content.data[0].name, "ü");
    assert.equal(content.total, 1);
    assert.ok(await editRows(root, 'GET /item/_search\n{"query":{"match_all":{}}}'));
    const tree = await root.getChildren();
    const indexes = (await Promise.all(tree.map(labels))).flat();
    assert.ok(indexes.some(l => l.includes("item")), `indexes: ${indexes}`);
});
