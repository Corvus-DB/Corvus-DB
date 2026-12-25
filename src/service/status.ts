import { window } from "vscode";
import { Global } from "@/common/global";
import { ViewManager } from "@/common/viewManager";
import type { Node } from "@/model/interface/node";
import { serverOf, type Family } from "@/shared/servers";
import type { Chart, Counts, Ending, Listed, ServerInfo } from "@/shared/status";
import { HistoryRecorder } from "./common/historyRecorder";
import { ConnectionManager } from "./connectionManager";
import { assertWritable, connectionOf, policyOf } from "./guard";
import { QueryUnit, type QueryResult } from "./queryUnit";

const series = (labels: Record<string, string>) => Object.entries(labels).map(([id, label]) => ({ id, label }));
/** The names are those that the dialect's `counters` gives. The page leaves out what a server does not have, like Rows_read, which is only in MariaDB. */
const CHARTS: Partial<Record<Family, Chart[]>> = {
    mysql: [
        { title: "Sessions", unit: "connections", series: series({ Threads_connected: "Connected", Threads_running: "Running", sleeping: "Sleeping" }) },
        { title: "Statements", unit: "per second", rate: true, series: series({ Com_select: "Select", Com_insert: "Insert", Com_update: "Update", Com_delete: "Delete" }) },
        { title: "Rows read", unit: "per second", rate: true, series: series({ Innodb_rows_read: "InnoDB", Rows_read: "All engines" }) },
        { title: "Traffic", unit: "bytes per second", rate: true, series: series({ Bytes_received: "Received", Bytes_sent: "Sent" }) },
    ],
    postgres: [
        { title: "Sessions", unit: "connections", series: series({ connected: "Connected", running: "Running", waiting: "Idle in a transaction" }) },
        { title: "Transactions", unit: "per second", rate: true, series: series({ commits: "Committed", rollbacks: "Rolled back" }) },
        { title: "Rows changed", unit: "per second", rate: true, series: series({ inserted: "Inserted", updated: "Updated", deleted: "Deleted" }) },
        { title: "Blocks read", unit: "per second", rate: true, series: series({ cached: "From memory", loaded: "From disk" }) },
    ],
    mssql: [
        { title: "Sessions", unit: "connections", series: series({ connected: "Connected", running: "Running", blocked: "Blocked" }) },
        { title: "Batches", unit: "per second", rate: true, series: series({ batches: "Batches" }) },
        { title: "Transactions", unit: "per second", rate: true, series: series({ transactions: "Transactions" }) },
        { title: "Pages", unit: "per second", rate: true, series: series({ loaded: "Read from disk", written: "Written" }) },
    ],
};
const LISTS: Listed[] = ["processList", "variableList", "statusList"];

export function infoOf(node: Node): ServerInfo {
    const { dialect, dbType, host } = node, charts = dialect!.counters() ? CHARTS[serverOf(dbType).family] ?? [] : [];
    return {
        dbType: dbType!, host, charts, views: [...charts.length ? ["dashBoard" as const] : [], ...LISTS.filter(list => dialect![list]())],
        ends: (["query", "session"] as const).filter(what => dialect!.endSql(1, what)),
    };
}

/** What a server is doing. It has a session of its own: a query that keeps the others busy is what somebody wants to see here. */
export function showStatus(node: Node) {
    const info = infoOf(node), { dialect } = node, sessionId = `${node.getConnectId()}@status`, name = connectionOf(node).label;
    if (!info.views.length) throw new Error(`${serverOf(node.dbType).label} has no status to show.`);
    let processes: Record<string, unknown>[] = [], polling = false;
    const ask = async (sql: string) => QueryUnit.queryPromise<any[]>(await ConnectionManager.getConnection(node, { sessionId }), sql, false);
    const listProcesses = async () => {
        const sql = dialect!.processList(), { rows, fields } = await ask(sql).catch(error => { const simple = dialect!.processList(true); if (simple == sql) throw error; return ask(simple); });
        processes = rows.filter(({ Info }) => Info != sql); // MySQL also lists who asks
        return { fields: fields.map(({ name }) => ({ name })), rows: processes };
    };
    ViewManager.createWebviewPanel({
        title: `Status of ${name}`, type: sessionId, iconPath: Global.getExtPath("resources", "icon", "state.svg"),
        eventHandler: handler => {
            handler.on("init", () => handler.emit("route", "status"))
                .on("route-status", () => handler.emit("info", info))
                .on("dispose", () => ConnectionManager.drop(sessionId))
                .on("processList", async () => handler.emit("processList", await listProcesses()))
                .on("dashBoard", async () => {
                    if (polling || !handler.panel.visible) return; // it asks every second
                    polling = true;
                    try { handler.emit("dashBoard", countsOf((await ask(dialect!.counters())).rows)); } finally { polling = false; }
                })
                .on("end", async ({ id, what }: { id: number; what: Ending }) => {
                    const process = processes.find(({ Id }) => Id == id);
                    if (process && await end(node, process, what, ask)) handler.emit("processList", await listProcesses());
                });
            for (const list of ["variableList", "statusList"] as const) handler.on(list, async () => {
                const { rows, fields } = await ask(dialect![list]());
                handler.emit(list, { fields: fields.map(({ name }) => ({ name })), rows });
            });
        },
    });
}

/** Names and numbers: a row for each, or all of them in one. What is not a number is left out. */
function countsOf(rows: any[]): Counts {
    const all: [string, unknown][] = rows[0]?.Variable_name ? rows.map(({ Variable_name, Value }) => [Variable_name, Value]) : Object.entries(rows[0] ?? {});
    const values = Object.fromEntries(all.filter(([, value]) => value != null && value !== "" && isFinite(Number(value))).map(([name, value]) => [name, Number(value)]));
    if ("Threads_connected" in values) values.sleeping = values.Threads_connected - values.Threads_running;
    return { at: Date.now(), values };
}

/** Always asks, and shows what will run. */
async function end(node: Node, process: Record<string, unknown>, what: Ending, ask: (sql: string) => Promise<QueryResult<any[]>>): Promise<boolean> {
    assertWritable(node);
    const id = Number(process.Id), sql = Number.isSafeInteger(id) && node.dialect!.endSql(id, what);
    if (!sql) return false;
    const production = policyOf(node).environment == "production" ? " on production" : "", running = String(process.Query ?? process.Info ?? "").replace(/\s+/g, " ").trim();
    const button = what == "query" ? "Stop Query" : "End Session";
    const detail = [`${connectionOf(node).label} › ${process.User ?? "session"} ${id}`, running && `It runs: ${running.slice(0, 300)}`, what == "session" && "Its open transaction is rolled back.", sql].filter(Boolean).join("\n\n");
    if (await window.showWarningMessage(what == "query" ? `Stop the query of session ${id}${production}?` : `End session ${id}${production}?`, { modal: true, detail }, button) != button) return false;
    const { rows } = await HistoryRecorder.run(node, sql, () => ask(sql));
    if (Array.isArray(rows) && Object.values(rows[0] ?? {})[0] === false) throw new Error(`Session ${id} is gone already.`); // PostgreSQL
    return true;
}
