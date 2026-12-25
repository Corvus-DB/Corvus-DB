import { test } from "node:test";
import * as assert from "node:assert/strict";
import "@/extension";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import * as actions from "@/provider/treeActions";
import { ConnectionManager } from "@/service/connectionManager";
import { ConnectionStore } from "@/service/common/connectionStore";
import { ServiceManager } from "@/service/serviceManager";
import { matcher } from "@/shared/match";
import * as mock from "../vscode-mock";

const { context, answers } = mock;

test("names by a list of patterns", () => {
    const all = ["app", "app_test", "analytics", "a.b", "tmp"], of = (list: string, loose?: boolean) => all.filter(matcher(list, loose)).join();
    assert.deepEqual([of(""), of("app, Analytics"), of("app*, !*_test"), of("!tmp"), of("a.b"), of("a?b"), of(" , !")], [all.join(), "app,analytics", "app", "app,app_test,analytics,a.b", "a.b", "", all.join()]);
    assert.deepEqual([of("pp", true), of("app*", true), of("!test,!tmp", true)], ["app,app_test", "app,app_test", "app,analytics,a.b"]);
});

test("groups, favorites and copies", async () => {
    const at = (key: string, more = {}) => ({ [key]: { key, dbType: "PostgreSQL", name: key, host: "h", port: 1, password: "secret", global: true, ...more } });
    await context.globalState.update("corvusDB.connections", { ...at("a"), ...at("b", { group: "Work" }), ...at("lite", { dbType: "SQLite", dbPath: "/x.db" }) });
    const services = new ServiceManager(context); services.init();
    const tree: DbTreeDataProvider = services.provider;
    const find = async (label: string) => (await tree.getConnectionNodes()).find(node => node.label == label)!;
    /** What the tree shows, without opening anything. */
    const shown = async () => Promise.all((await tree.getChildren()).map(async node => node.key ? node.label : `${node.label}: ${(await tree.getChildren(node)).map(({ label }) => label).join()}`));
    assert.deepEqual(await shown(), ["Work: b", "a", "lite"]);

    answers.quickPick = items => items.find((item: any) => item.label == "Work");
    await actions.moveToGroup(await find("a"));
    answers.quickPick = items => items.find((item: any) => item.id == "New group…"); answers.inputBox = () => " Home ";
    await actions.moveToGroup(await find("lite"));
    assert.deepEqual(await shown(), ["Home: lite", "Work: a,b"]);
    const [home] = await tree.getChildren();
    assert.equal(tree.getParent(await find("lite"))?.id, home.id, "revealing it opens its group");
    answers.inputBox = () => "House";
    await actions.renameGroup(home);
    assert.deepEqual(await shown(), ["House: lite", "Work: a,b"]);

    // a favorite connection moves, a table is a short cut
    await actions.toggleFavorite(await find("b"));
    const connection = await find("a") as any, schema = connection.databaseNode("shop", "public");
    const { nodeOf } = await import("@/provider/favorites");
    const table = nodeOf({ key: "a", type: "table", database: "shop", schema: "public", name: "item" }, connection);
    await actions.toggleFavorite(table); await actions.toggleFavorite(schema);
    assert.deepEqual(await shown(), ["Favorites: b,item,public", "House: lite", "Work: a"]);
    const [, item, database] = await tree.getChildren((await tree.getChildren())[0]);
    assert.deepEqual([item.uid, item.database, item.schema, item.contextValue, item.collapsibleState, item.description], [table.uid, "shop", "public", "table", 1, "a · shop.public"]);
    assert.deepEqual([database.uid, database.contextValue, database.description], [schema.uid, "database", "a · shop"]);
    assert.equal(item.parent!.contextValue, "tableGroup", "it still knows its database");
    await actions.toggleFavorite(item); await actions.toggleFavorite(database); await actions.toggleFavorite(await find("b"));
    await actions.ungroup((await tree.getChildren())[1]);
    assert.deepEqual(await shown(), ["House: lite", "a", "b"]);

    await actions.duplicate(await find("a"), services);
    await actions.duplicate(await find("a"), services);
    const { key, ...copy } = await find("a copy"), saved = (await ConnectionStore.load(context.globalState))[key];
    assert.deepEqual([key != "a", copy.host, saved.password, !!await find("a copy 2")], [true, "h", "secret", true]);
});

test("a filter hides nodes of the tree, not of the completion", async () => {
    const tree = ServiceManager.instance.provider, folder = (labels: string[]) => ({ uid: "g", key: "a", label: "Table", contextValue: "tableGroup", getChildren: async () => labels.map(label => ({ label, contextValue: "table" })) }) as any;
    const labels = async (node: any) => (await tree.getChildren(node)).map(({ label }) => label);
    answers.inputBox = () => "ord, !*old";
    await actions.filter(folder([]));
    assert.deepEqual(await labels(folder(["orders", "user", "order_old"])), ["orders"]);
    assert.deepEqual(await labels(folder(["user"])), ["Nothing matches the filter"]);
    assert.match(String((tree.getTreeItem(folder([])) as any).description), /only ord, !\*old/);
    answers.inputBox = () => "";
    await actions.filter(folder([]));
    assert.deepEqual(await labels(folder(["user"])), ["user"]);
});

test("what did not answer is waited for once", async () => {
    const tree = ServiceManager.instance.provider, timed = async (node: any) => { const start = Date.now(), [first] = await tree.getChildren(node); return [first.label, Date.now() - start] as const; };
    let answer: (nodes: any[]) => void;
    const node = { uid: "dead", key: "a", label: "dead", contextValue: "tableGroup", connectTimeout: 900, getChildren: () => new Promise(resolve => { answer = resolve; }) };
    const [label, first] = await timed(node), [, again] = await timed(node);
    assert.equal(label, "Connect time out!");
    assert.ok(first >= 850 && again < 700, `${first} ${again}`);
    answer!([{ label: "orders", contextValue: "table" }]);
    await new Promise(resolve => { setTimeout(resolve, 10); });
    assert.ok((await timed(node))[1] >= 850, "it answered, so it gets its time again");
});

test("the status bar follows the active database", async () => {
    await context.globalState.update("corvusDB.connections", Object.fromEntries(["one", "two"].map(key => [key, { key, dbType: "MySQL", name: key, host: "h", port: 1, global: true }])));
    const services = new ServiceManager(context); services.init();
    const find = async (label: string) => (await services.provider.getConnectionNodes()).find(node => node.label == label) as any;
    ConnectionManager.changeActive((await find("one")).databaseNode("shop"));
    const item = mock.statusItems.find(({ command }) => command == "corvusDB.db.active"), shown = () => item.visible && item.text;
    assert.equal(shown(), "$(server) one $(database) shop");
    await services.provider.disableConnection(await find("two"));
    assert.equal(shown(), "$(server) one $(database) shop", "another connection was closed");
    await services.provider.disableConnection(await find("one"));
    assert.deepEqual([shown(), ConnectionManager.activeNode], [false, null]);
    ConnectionManager.changeActive((await find("one")).databaseNode("shop")); // its query file comes to the front
    assert.equal(shown(), "$(server) one $(database) shop (closed)");
    await services.provider.openConnection(await find("one"));
    ConnectionManager.changeActive((await find("one")).databaseNode("shop"));
    assert.equal(shown(), "$(server) one $(database) shop");
});
