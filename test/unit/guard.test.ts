import { afterEach, test } from "node:test";
import * as assert from "node:assert/strict";
import "@/extension";
import type { Node } from "@/model/interface/node";
import { ConnectionManager } from "@/service/connectionManager";
import { protect } from "@/service/guard";
import { QueryUnit } from "@/service/queryUnit";
import { ServiceManager } from "@/service/serviceManager";
import { Transactions } from "@/service/transactions";
import * as mock from "../vscode-mock";

const services = new ServiceManager(mock.context);
services.init();
let ran: string[] = [];
const log = (sql: string) => async () => { ran.push(sql); };
const fresh = (): any => ({
    dead: false, inTransaction: false, savepoint: ["save", "back"], get session() { return this; }, isAlive() { return !this.dead; }, end() { },
    query: (sql: string, done: any) => {
        ran.push(sql);
        if (/nope/.test(sql)) done(new Error("no"));
        else if (/^\s*select/i.test(sql)) done(null, [{ total: 7 }], [{ name: "total" }]);
        else done(null, { affectedRows: 2 });
    },
    beginTransaction(done: any) { ran.push("begin"); done(null); }, commit: log("commit"), rollback: log("rollback"),
});
let connection = fresh();
ConnectionManager.getConnection = (async (node: Node, { sessionId }: any = {}) => { Transactions.check(sessionId ?? node.getConnectId()); return connection; }) as any;
afterEach(() => { ran = []; mock.posted.length = mock.warnings.length = 0; mock.answers.warning = undefined; });
const node = async (option: object) => {
    await mock.context.globalState.update("corvusDB.connections", { 1: { key: "1", host: "h", port: 1, dbType: "MySQL", name: "shop", ...option } });
    return ((await services.provider.getConnectionNodes())[0] as any).databaseNode("orders") as Node;
};
const last = () => mock.posted.filter(({ type }) => type != "TRANSACTIONS").at(-1)!;
const say = (type: string, tab: string, content?: any) => { mock.resultsView.send!({ type, tab, content }); return new Promise(resolve => setTimeout(resolve, 5)); };

test("changes on production are confirmed, with the number of rows", async () => {
    const at = await node({ environment: "production" });
    await QueryUnit.runQuery("select 1", at);
    assert.deepEqual([mock.warnings, last().content.guard.environment], [[], "production"]);
    ran = [];
    await QueryUnit.runQuery("update item set a = 1 where id > 3", at);
    assert.deepEqual(ran, ["SELECT count(*) AS total FROM item where id > 3"], "nothing runs without an answer");
    assert.match(mock.warnings[0], /production[^]*shop › orders[^]*update item[^]*7 rows match/);
    await assert.rejects(at.runSql("drop table item"), /Cancelled/);
    mock.answers.warning = "Run on production";
    await QueryUnit.runQuery("delete from item", at);
    assert.deepEqual(ran.slice(-1), ["delete from item"]);
    assert.match(mock.warnings.at(-1)!, /no WHERE/);
    mock.warnings.length = 0;
    await QueryUnit.runQuery("delete from item", await node({ environment: "staging" }));
    assert.deepEqual(mock.warnings, []);
});

test("changes in the results are always confirmed on production", async () => {
    const statements = ["update item set a = 1"], unseen = { title: "Save", statements }, at = await node({});
    await QueryUnit.runQuery("select 1", at, { viewId: "r" });
    ran = [];
    await say("mutate", "r", { statements, unseen });
    assert.deepEqual([ran, last().type], [["begin", ...statements, "commit"], "MUTATED"]);
    await node({ environment: "production" }); // since the tab was opened
    ran = [];
    await say("mutate", "r", { statements, unseen });
    assert.deepEqual([ran, mock.posted.slice(-2).map(({ type, content }) => [type, content.guard?.environment ?? content])], [[], [["DATABASE", "production"], ["REVIEW", unseen]]]);
    await say("mutate", "r", { statements });
    assert.deepEqual(ran, ["begin", ...statements, "commit"]);
});

test("a read-only connection refuses changes, wherever they come from", async () => {
    const at = await node({ readOnly: true }), guarded = protect(fresh(), at);
    await assert.rejects(QueryUnit.queryPromise(guarded, "delete from item", false), /shop is read-only/);
    assert.deepEqual((await QueryUnit.queryPromise<any>(guarded, "select 1")).rows, [{ total: 7 }]);
    assert.deepEqual(ran, ["select 1"]);
    await assert.rejects(at.runSql("drop table item"), /Cancelled/);
    assert.throws(() => at.openTerminal(), /read-only/);
    await node({ readOnly: false });
    await QueryUnit.queryPromise(guarded, "delete from item");
    assert.equal(ran.at(-1), "delete from item", "the saved connection decides");
});

test("what is run in a transaction waits for the commit", async () => {
    const at = await node({ environment: "production" }), id = at.getConnectId(), state = () => Transactions.state()[id];
    await QueryUnit.runQuery("begin; update item set a = 1; select 1", at, { viewId: "t" });
    assert.deepEqual([ran, state()], [["SELECT count(*) AS total FROM item"], undefined], "it has to be confirmed");
    mock.answers.warning = "Run in a transaction";
    await QueryUnit.runQuery("update item set a = 1", at, { viewId: "t" });
    assert.deepEqual([ran.slice(-2), state()], [["begin", "update item set a = 1"], { changes: 1, lost: undefined }]);
    await say("mutate", "t", { statements: ["update item set a = 2", "nope"] });
    assert.deepEqual([last().type, ran.slice(-4), state().changes], ["MUTATE_FAILED", ["save", "update item set a = 2", "nope", "back"], 1]);
    await QueryUnit.runQuery("truncate table item", at, { viewId: "t" });
    assert.match(last().content.message, /commits what is open/);
    mock.answers.warning = undefined;
    await QueryUnit.runQuery("commit", at, { viewId: "t" });
    assert.match(last().content.message, /still open/);
    mock.answers.warning = "Commit";
    await say("commit", "t");
    assert.deepEqual([ran.at(-1), state()], ["commit", undefined]);

    await say("begin", "t");
    await QueryUnit.runQuery("rollback", at, { viewId: "t" });
    assert.deepEqual([ran.at(-1), state(), mock.posted.findLast(({ type }) => type == "TRANSACTIONS")!.content.rolledBack], ["rollback", undefined, id]);
});

test("a lost transaction is not taken for an open one", async () => {
    const at = await node({}), id = at.getConnectId();
    await Transactions.begin(at);
    connection.dead = true;
    connection = fresh();
    await QueryUnit.runQuery("select 1", at, { viewId: "t" }); // through the old connection object of the session
    assert.match(last().content.message, /connection was lost/);
    assert.equal(Transactions.state()[id], undefined, "said once");
    await QueryUnit.runQuery("select 1", at, { viewId: "t" });
    assert.equal(last().type, "DATA");
});
