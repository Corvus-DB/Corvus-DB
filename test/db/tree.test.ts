import { test } from "node:test";
import * as actions from "@/provider/treeActions";
import { answer, assert, child, connect, labels, mock, services } from "./helper";
import type { Node } from "@/model/interface/node";

const PASSWORD = "Passw0rd!", tree = () => services.provider;
const root = async (key: string) => (await tree().getConnectionNodes()).find(node => node.key == key)!;
const databases = async (key: string) => labels(await root(key));
/** The favorites are the first folder. */
const favorites = async () => tree().getChildren((await tree().getChildren())[0]);

test("mysql: databases by pattern, and hiding one", async () => {
    const { key } = await connect({ dbType: "MySQL", host: "127.0.0.1", port: 33306, user: "root", password: PASSWORD, includeDatabases: "s*, !sys" }), shown = await databases(key);
    assert.ok(shown.includes("shop") && !shown.includes("sys") && !shown.includes("mysql"), shown.join());
    await actions.hide(await child(await root(key), "shop"));
    assert.ok(!(await databases(key)).includes("shop"));
    assert.equal((await root(key)).includeDatabases, "s*, !sys, !shop");
    assert.equal((await root(key)).password, PASSWORD, "the password is still there");
});

const SERVERS: [name: string, option: object, path: string[], create: string][] = [
    ["mysql", { dbType: "MySQL", port: 33306, user: "root" }, ["shop"], "create table fav(id int primary key)"],
    ["postgres", { dbType: "PostgreSQL", port: 35432, user: "postgres", database: "postgres" }, ["postgres", "public"], "create table fav(id int primary key)"],
    ["sql server", { dbType: "SqlServer", port: 31433, user: "sa", database: "master", authType: "default", encrypt: true }, ["master", "dbo"], "create table fav(id int primary key)"],
];
for (const [name, option, path, create] of SERVERS) test(`${name}: a table among the favorites`, async () => {
    const connection = await connect({ host: "127.0.0.1", password: PASSWORD, ...option });
    let owner: Node = connection;
    for (const part of path) owner = await child(owner, part);
    await owner.execute("drop table if exists fav"); await owner.execute(create);
    await actions.toggleFavorite(await child(await child(owner, "Table"), "fav"));
    await actions.toggleFavorite(owner);
    const [table, database] = (await favorites()).filter(({ key }) => key == connection.key);
    assert.equal(table.uid, (await child(await child(owner, "Table"), "fav")).uid);
    assert.match((await labels(table))[0], /^id/);
    assert.ok((await labels(await child(database, "Table"))).includes("fav"));
    const from = mock.posted.length;
    await (table as any).openTable();
    assert.equal((await answer(from, /DATA|ERROR/)).content.table, "fav");
    await actions.toggleFavorite(table); await actions.toggleFavorite(database);
    await owner.execute("drop table fav");
});

test("mongodb: a collection among the favorites", async () => {
    const connection = await connect({ dbType: "MongoDB", host: "127.0.0.1", port: 37017 }), shop = await child(connection, "shop"), collection = (await shop.getChildren()).find(({ contextValue }) => contextValue == "mongoTable")!;
    await actions.toggleFavorite(collection);
    const [favorite] = (await favorites()).filter(({ key }) => key == connection.key), from = mock.posted.length;
    assert.equal(favorite.uid, collection.uid);
    await (favorite as any).openTable();
    const { type, content } = await answer(from, /DATA|ERROR/);
    assert.equal(type, "DATA", content.message);
    assert.match(content.sql, new RegExp(collection.label));
    await actions.toggleFavorite(favorite);
});
