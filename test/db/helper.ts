import * as assert from "node:assert/strict";
import { setTimeout as sleep } from "timers/promises";
import "@/extension"; // resolves the import cycles in the order vscode does
import { ServiceManager } from "@/service/serviceManager";
import { QueryUnit } from "@/service/queryUnit";
import { ConnectionManager } from "@/service/connectionManager";
import { ConnectService } from "@/service/connect/connectService";
import { NodeUtil } from "@/model/nodeUtil";
import { Node } from "@/model/interface/node";
import { serverOf } from "@/shared/servers";
import { deleteSql, insertSql, Target, updateSql } from "@/shared/sql";
import * as mock from "../vscode-mock";

export const services = new ServiceManager(mock.context);
services.init();

/** Saves the connection exactly like the connect form does, then returns its tree node. */
export async function connect(option: any): Promise<Node> {
    const node = NodeUtil.of({ global: true, password: "", ...option });
    node.initKey();
    await new ConnectService().connect(node);
    await services.provider.addConnection(node);
    const found = (await services.provider.getConnectionNodes()).find(n => n.key == node.key);
    if (found) return found;
    throw new Error("connection was not saved");
}

/** Runs sql like the editor does and returns the payload the results view receives. */
export async function run(sql: string, node: Node) {
    const from = mock.posted.length;
    await QueryUnit.runQuery(sql, node);
    for (let i = 0; i < 400; i++) {
        const message = mock.posted.slice(from).find(m => m.type != "RUN" && m.type != "TRANSACTIONS");
        if (message) return message;
        await sleep(25);
    }
    throw new Error("no result for: " + sql);
}

/** What the results view was sent after `from` messages. */
export async function answer(from: number, type: RegExp) {
    for (let i = 0; i < 400; i++) {
        const found = mock.posted.slice(from).find(message => type.test(message.type));
        if (found) return found;
        await sleep(25);
    }
    throw new Error(`no ${type} after ${JSON.stringify(mock.posted.slice(from).map(({ type, content }) => [type, content?.message]))}`);
}

/** Edits, adds and deletes a row of `item` like the grid does. False when the result is read-only. */
export async function editRows(node: Node, select: string) {
    const { type, tab, content } = await run(select, node);
    assert.equal(type, "DATA", content?.message);
    const target: Target = { dbType: node.dbType, database: content.database, table: content.table, tableRef: content.tableRef, columns: content.columnList, primaryKeys: content.primaryKeyList };
    if (!target.table || !target.primaryKeys?.length) return false;
    const spelled = (name: string) => content.fields.find((f: any) => f.name.toLowerCase() == name)?.name;
    const id = spelled("id") ?? "_id", name = spelled("name"), tricky = "it's \\ \"ü\" 100%";
    const { extra, defaultValue } = content.columnList.find((c: any) => c.name == id) ?? {};
    const generated = id == "_id" || extra || defaultValue != null; // as in RowDialog
    const save = async (statement: string, expected: (rows: any[]) => boolean) => {
        const from = mock.posted.length;
        mock.resultsView.send({ type: "mutate", tab, content: { statements: [statement] } });
        let answer: any;
        for (let i = 0; i < 400 && !(answer = mock.posted.slice(from).find(m => m.type.startsWith("MUTATE"))); i++) await sleep(25);
        assert.equal(answer?.type, "MUTATED", `${answer?.content?.message}: ${statement}`);
        for (let i = 0; i < 20; i++) { // some engines apply changes later
            if (expected((await run(select, node)).content.data)) return;
            await sleep(200);
        }
        assert.fail(`not applied: ${statement}`);
    };
    const [row, other] = content.data, before = row[name];
    const has = (key: unknown, value: unknown) => (rows: any[]) => rows.some(r => String(r[id]) == String(key) && r[name] === value);
    await save(updateSql(target, row, { [name]: tricky }), rows => has(row[id], tricky)(rows) && (!other || has(other[id], other[name])(rows)));
    await save(updateSql(target, row, { [name]: before }), has(row[id], before));
    let added: any;
    await save(insertSql(target, { ...generated ? {} : { [id]: "99" }, [name]: "new" }), rows => added = rows.find(r => r[name] == "new"));
    await save(deleteSql(target, [added]), rows => !has(added[id], "new")(rows) && rows.length == content.data.length);
    if (ATOMIC.test(serverOf(node.dbType).family + node.dbType)) {
        await assert.rejects(QueryUnit.runBatch(await node.getConnection(), [updateSql(target, row, { [name]: "half" }), "insert into nope values(1)"]));
        assert.ok(has(row[id], before)((await run(select, node)).content.data), "a failed batch leaves nothing behind");
        await QueryUnit.runBatch(await node.getConnection(), [updateSql(target, row, { [name]: "half" }), updateSql(target, row, { [name]: before })]);
        assert.ok(has(row[id], before)((await run(select, node)).content.data));
    }
    return true;
}
const ATOMIC = /^(mysql|postgres|mssql|sqlite(?!Cloudflare))|Oracle|JDBC|DuckDB/;

export async function child(node: Node, label: string | RegExp): Promise<Node> {
    const children = await node.getChildren(true);
    const found = children.find(c => typeof label == "string" ? c.label == label : label.test(c.label));
    assert.ok(found, `${label} not in [${children.map(c => c.label)}]`);
    return found;
}

export const labels = async (node: Node) => (await node.getChildren(true)).map(n => n.label);
export { assert, mock, ConnectionManager };
