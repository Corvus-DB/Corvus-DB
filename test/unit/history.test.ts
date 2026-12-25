import { test } from "node:test";
import * as assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import "@/extension";
import { splitCommand } from "@/model/redis/redisConnectionNode";
import { ConnectionManager } from "@/service/connectionManager";
import { HistoryRecorder } from "@/service/common/historyRecorder";
import { QueryUnit } from "@/service/queryUnit";
import { ServiceManager } from "@/service/serviceManager";
import { context, panels } from "../vscode-mock";

const services = new ServiceManager(context);
services.init();
const file = join(context.globalStoragePath, "history.sql");
const lines = () => {
    const text = readFileSync(file, "utf8");
    rmSync(file);
    return text.replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \[\d+ ms\]/g, "[ok]").replace(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d/g, "").trim().split("\n");
};
const connection = async (option: any) => {
    await context.globalState.update("corvusDB.connections", { 1: { key: "1", host: "h", port: 1, ...option } });
    return (await services.provider.getConnectionNodes())[0] as any;
};

test("every query is recorded with its connection, on every kind of server", async () => {
    const open = ConnectionManager.getConnection;
    ConnectionManager.getConnection = (async () => ({ query: (sql: string, done: any) => /nope/.test(sql) ? done(new Error("no")) : done(null, [], []) })) as any;
    for (const [dbType, sql] of [["MySQL", "select 1\n  from a"], ["MySQL", "select nope"], ["ElasticSearch", "GET /a/_search\n{}"], ["MongoDB", "db('a').collection('b').find()"], ["Neo4j", "match (n) return n"]]) {
        await QueryUnit.runQuery(sql, await connection({ dbType, name: "shop" }));
    }
    const shop = await connection({ dbType: "MySQL", name: "sh*/op" });
    await shop.databaseNode("orders").runSql("DROP TABLE a");
    await assert.rejects(HistoryRecorder.run(shop, ["a", "b"], async () => { throw new Error("no"); }));
    ConnectionManager.getConnection = open;
    assert.deepEqual(lines(), [
        "/* [ok] MySQL shop */ select 1 from a;", "/*  [failed] MySQL shop */ select nope;", "/* [ok] ElasticSearch shop */ GET /a/_search {}",
        "/* [ok] MongoDB shop */ db('a').collection('b').find();", "/* [ok] Neo4j shop */ match (n) return n;",
        "/* [ok] MySQL sh op > orders */ DROP TABLE a;", "/*  [failed] MySQL sh op */ a;", "/*  [failed] MySQL sh op */ b;",
    ]);
});

test("redis terminal: quotes, history, and no passwords in it", async () => {
    assert.deepEqual(splitCommand(` set  a "b \\"c\\"\\n" 'd e' it's "`), ["set", "a", "b \"c\"\n", "d e", "it's", "\""]);
    const root = await connection({ dbType: "Redis", name: "cache" }), sent: string[][] = [];
    root.getClient = async () => ({ send_command: async (command: string, args: string[]) => { sent.push([command, ...args]); } });
    await root.openTerminal();
    const panel = panels.at(-1);
    for (const content of ["set a \"b c\"", "AUTH secret", "config set requirepass secret", "acl setuser bob on >secret", "config set maxmemory 1", "subscribe a"]) panel.send({ type: "exec", content });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(sent.map(([command]) => command), ["set", "AUTH", "config", "acl", "config"]);
    assert.deepEqual(sent[0], ["set", "a", "b c"]);
    assert.deepEqual(lines(), ["/* [ok] Redis cache */ set a \"b c\"", "/* [ok] Redis cache */ config set maxmemory 1"]);
});
