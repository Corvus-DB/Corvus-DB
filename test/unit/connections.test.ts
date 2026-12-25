import { test } from "node:test";
import * as assert from "node:assert/strict";
import "@/extension";
import { GlobalState } from "@/common/state";
import { readConfig } from "@/service/connect/config/connectionConfig";
import { ServiceManager } from "@/service/serviceManager";
import { context } from "../vscode-mock";

test("connections of both old lists end up in one, in the order they were made", async () => {
    const at = (key: string, dbType: string, name: string) => ({ [key]: { key, dbType, name, host: "h", port: 1 } });
    await context.globalState.update("corvusDB.connections", { ...at("1700000000001", "MySQL", "shop"), ...at("1700000000003", "PostgreSQL", "zoo"), ...at("same", "MySQL", "a") });
    await context.globalState.update("redis.connections", { ...at("1700000000002", "Redis", "cache"), ...at("same", "MongoDB", "b") });
    new ServiceManager(context);
    const services = new ServiceManager(context); // the second start changes nothing
    services.init();
    const nodes = await services.provider.getConnectionNodes();
    assert.deepEqual(nodes.map(({ key, dbType }) => [key, dbType]), [["1700000000001", "MySQL"], ["1700000000002", "Redis"], ["1700000000003", "PostgreSQL"], ["same", "MySQL"], ["same-nosql", "MongoDB"]]);
    assert.equal(GlobalState.get("redis.connections"), undefined);

    await nodes[1].indent({ command: 2 });
    assert.deepEqual((await services.provider.getConnectionNodes()).map(({ key }) => key), ["1700000000001", "1700000000003", "same", "same-nosql"]);
});

test("the config file has one list, and old files are still read", () => {
    assert.deepEqual(readConfig('{"global":{"a":1},"workspace":{"b":2}}'), { global: { a: 1 }, workspace: { b: 2 } });
    assert.deepEqual(readConfig('{"database":{"global":{"a":1},"workspace":{}},"nosql":{"global":{"b":2}}}'), { global: { a: 1, b: 2 }, workspace: {} });
    assert.throws(() => readConfig("{}"));
});
