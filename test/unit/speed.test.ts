import { test } from "node:test";
import * as assert from "node:assert/strict";
import "@/extension";
import { ConnectionNode } from "@/model/database/connectionNode";
import { Node } from "@/model/interface/node";
import { SQLParser } from "@/provider/parser/sqlParser";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { DatabaseCache } from "@/service/common/databaseCache";
import { ConnectionManager } from "@/service/connectionManager";
import { ServiceManager } from "@/service/serviceManager";
import { context, Position, textDocument, TreeItemCollapsibleState } from "../vscode-mock";

new ServiceManager(context);

test("a document is parsed once per version", () => {
    let read = 0, now = textDocument("select 1;\nselect 2;\n");
    const document: any = { version: 1, getText: (range: any) => { read++; return now.getText(range); }, positionAt: (offset: number) => now.positionAt(offset) };
    const first = SQLParser.parseBlocks(document);
    assert.equal(SQLParser.parseBlocks(document), first);
    assert.equal(SQLParser.parseBlockSingle(document, new Position(1, 3) as any), first[1]);
    assert.equal(SQLParser.parseBlockSingle(document, new Position(2, 0) as any), first[1], "below the last statement, the last one is meant");
    assert.equal(read, 1);
    document.version++;
    now = textDocument("select 1;\nselect 2;\nselect 3");
    assert.equal(SQLParser.parseBlocks(document).length, 3);
});

const saved = { key: "7", dbType: "MySQL", host: "nowhere.invalid", port: 3306, user: "u", name: "shop" };

test("showing the connections does not connect, closing one ends all of its connections", async () => {
    const open = ConnectionManager.getConnection;
    let connects = 0;
    ConnectionManager.getConnection = (async () => { connects++; throw new Error("no"); }) as any;
    await context.globalState.update("corvusDB.connections", { 7: saved });
    const [node] = await new DbTreeDataProvider(context).getConnectionNodes();
    ConnectionManager.getConnection = open;
    assert.equal(connects, 0);
    assert.equal(node.collapsibleState, TreeItemCollapsibleState.Collapsed);
    DatabaseCache.storeElementState(node, TreeItemCollapsibleState.Expanded as any);
    assert.equal(DatabaseCache.getElementState(node), TreeItemCollapsibleState.Expanded);

    // a query file finds its database before the connection is opened
    const database = (node as ConnectionNode).databaseNode("orders");
    assert.equal(Node.nodeCache["7@@nowhere.invalid@3306@orders"], database);

    const ended: string[] = [], alive = (ConnectionManager as any).alivedConnection;
    for (const id of ["7@@nowhere.invalid@3306", "7@@nowhere.invalid@3306@orders", "77@@other@1"]) alive[id] = { connection: { end: () => ended.push(id) } };
    DatabaseCache.setChildCache(database.uid + "#t", []);
    await node.indent({ command: 0 });
    assert.deepEqual(ended, ["7@@nowhere.invalid@3306", "7@@nowhere.invalid@3306@orders"]);
    assert.deepEqual(Object.keys(alive), ["77@@other@1"]);
    assert.equal(DatabaseCache.getChildCache(database.uid + "#t"), undefined);
    assert.equal(Node.nodeCache["7@@nowhere.invalid@3306@orders"], undefined);
});
