import { test } from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assert, connect, labels, mock } from "./helper";

test("redis", async () => {
    const root: any = await connect({ dbType: "Redis", host: "127.0.0.1", port: 36379, database: "0" });
    const client = await root.getClient();
    await client.flushdb();
    await client.mset("user:1", "a", "user:2", "b", "plain", "c");
    await client.hset("h", "f", "v");
    const top = await labels(root);
    assert.deepEqual([...top].sort(), ["h", "plain", "user"]);
    const folder = (await root.getChildren()).find((n: any) => n.label == "user");
    assert.deepEqual([...await labels(folder)].sort(), ["user:1", "user:2"]);
});

test("redis key page: edits work and are in the history", async () => {
    const root: any = await connect({ dbType: "Redis", host: "127.0.0.1", port: 36379, database: "0", name: "keys" });
    const client = await root.getClient();
    await client.flushdb();
    await client.rpush("l", "a");
    const [node] = await root.getChildren();
    await node.detail();
    mock.panels.at(-1).send({ type: "add", content: { value: "b c" } });
    for (let i = 0; i < 100 && await client.llen("l") < 2; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.deepEqual(await client.lrange("l", 0, -1), ["b c", "a"]);
    await new Promise(resolve => setTimeout(resolve, 50));
    const history = readFileSync(join(mock.context.globalStoragePath, "history.sql"), "utf8");
    assert.match(history, /ms\] Redis keys > 0 \*\/ LRANGE l 0 -1\n.*LPUSH l "b c"\n$/);
});
