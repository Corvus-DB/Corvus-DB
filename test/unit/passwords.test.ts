import { test } from "node:test";
import * as assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import "@/extension";
import { FileManager } from "@/common/filesManager";
import { ConnectionStore } from "@/service/common/connectionStore";
import { ServiceManager } from "@/service/serviceManager";
import { context, secrets } from "../vscode-mock";

const at = context.globalState, KEY = "corvusDB.connections", { kept } = secrets, store = ConnectionStore as any;
const restart = () => { store.started = undefined; store.cache.clear(); return new ServiceManager(context); };
const pause = () => new Promise(resolve => setTimeout(resolve, 20));
const shop = { key: "1", dbType: "MySQL", name: "shop", host: "h", port: 1, password: "p1", ssh: { host: "s", password: "p2" }, options: { url: "jdbc:x://me:p3@h", role: "r" } };

test("passwords move to the keychain once it is known to keep things", async () => {
    kept.clear();
    await at.update(KEY, { 1: shop });
    restart();
    await pause();
    writeFileSync(FileManager.getPath("config.json"), JSON.stringify({ global: { 1: shop } }));
    assert.deepEqual([at.get(KEY)[1], [...kept.keys()]], [shop, ["corvusDB.probe"]], "the first time they stay");
    kept.set("corvusDB.probe", "before");
    const services = restart();
    services.init();
    await pause();
    assert.doesNotMatch(JSON.stringify(at.get(KEY)) + readFileSync(FileManager.getPath("config.json"), "utf8"), /p[123]/);
    assert.equal(at.get(KEY)[1].options.role, "r");
    const [node] = await services.provider.getConnectionNodes();
    assert.deepEqual([node.password, node.ssh!.password, node.options!.url], ["p1", "p2", "jdbc:x://me:p3@h"]);

    node.password = "new";
    await node.indent({ command: 0 });
    assert.equal((await ConnectionStore.load(at))[1].password, "new");
    assert.equal(kept.size, 2, "under the same name");
});

test("an edited list keeps the passwords that are left out", async () => {
    const plain = { ...at.get(KEY)[1], secretId: undefined };
    await ConnectionStore.replace(at, await ConnectionStore.keepSecrets(at, { 1: { ...plain, ssh: { host: "s", password: "" } }, 2: { ...plain, key: "2", password: "x" } } as any));
    const [one, two] = Object.values(await ConnectionStore.load(at));
    assert.deepEqual([one.password, one.ssh!.password, two.password], ["new", "", "x"]);
    assert.doesNotMatch(JSON.stringify(at.get(KEY)), /new|"x"/);
});

test("a keychain that fails loses nothing", async () => {
    const { get, store: put } = secrets;
    store.cache.clear();
    secrets.get = async (key: string) => { if (key != "corvusDB.probe") throw new Error("locked"); return "before"; };
    const [one] = Object.values(await ConnectionStore.load(at));
    assert.equal(one.password, undefined);
    await ConnectionStore.put(at, "1", { ...one, name: "renamed" } as any);
    secrets.get = get;
    assert.deepEqual([(await ConnectionStore.load(at))[1].password, at.get(KEY)[1].name], ["new", "renamed"]);
    secrets.store = async () => { throw new Error("full"); };
    await ConnectionStore.put(at, "3", { key: "3", dbType: "MySQL", password: "p" } as any);
    secrets.store = put;
    assert.equal((await ConnectionStore.load(at))[3].password, "p");
});

test("a deleted connection takes its passwords along", async () => {
    await ConnectionStore.remove(at, "1");
    await ConnectionStore.replace(at, {});
    assert.deepEqual([...kept.keys()], ["corvusDB.probe"]);
});
