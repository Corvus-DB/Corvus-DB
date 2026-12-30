import * as vscode from "vscode";
import { CacheKey } from "@/common/constants";
import { GlobalState, WorkState } from "@/common/state";
import type { Node } from "@/model/interface/node";
import { canBeReadOnly, ENVIRONMENTS, type Environment, type Guard, hasTransactions } from "@/shared/policy";
import { serverOf, type Family } from "@/shared/servers";
import { isSql, isUnsafe, splitStatements } from "@/shared/sql";
import { affectedSql, writes } from "@/shared/writes";
import type { IConnection } from "./connect/connection";
import { ConnectionManager } from "./connectionManager";
import { Transactions } from "./transactions";

interface Policy { environment?: Environment; readOnly: boolean }

/** As it is saved now: a node, or a tab that has one, may be older than the last change of the connection. */
export function policyOf(node: Node): Policy {
    const saved = [GlobalState, WorkState].map(state => state.get<Record<string, Node>>(CacheKey.CONNECTIONS, {})[node.key]).filter(Boolean);
    const known = saved.length ? saved : [node];
    return { environment: known.find(({ environment }) => environment)?.environment || undefined, readOnly: known.some(({ readOnly }) => readOnly) && canBeReadOnly(node.dbType) };
}

export function connectionOf(node: Node): Node {
    let connection = node;
    while (connection.parent && !/connection$/i.test(connection.contextValue)) connection = connection.parent;
    return connection;
}

const nameOf = (node: Node) => { const { label, name } = connectionOf(node); return String(name || label || node.host || node.dbType); };

export const guardOf = (node: Node): Guard => ({ session: node.getConnectId(), connection: nameOf(node), transactions: hasTransactions(node.dbType), ...policyOf(node) });

const refusal = (node: Node) => new Error(`${nameOf(node)} is read-only. Nothing was changed. You can allow changes when you edit the connection.`);

/** Read-only connections refuse here, whatever the statement comes from: the editor, the grid, the tree or an import. */
export function protect(connection: IConnection, node: Node): IConnection {
    const { query, runScript } = connection, refuses = (sql: string) => policyOf(node).readOnly && writes(sql, node.dbType);
    connection.query = function (this: IConnection, sql: string, values?: any, callback?: any) {
        const done = typeof values == "function" ? values : callback;
        if (refuses(sql)) {
            if (!done) throw refusal(node);
            return void setImmediate(done, refusal(node));
        }
        return callback ? query.call(connection, sql, values, callback) : query.call(connection, sql, values);
    } as any;
    if (runScript) connection.runScript = async statements => {
        if (statements.some(refuses)) throw refusal(node);
        return runScript.call(connection, statements);
    };
    return connection;
}

export const READ_ONLY_SESSION: Partial<Record<Family, string>> = { mysql: "SET SESSION TRANSACTION READ ONLY", postgres: "SET default_transaction_read_only = on", sqlite: "PRAGMA query_only = on" };

/** Lets the server refuse as well: it also knows what a function called by a SELECT does. */
export function readOnlySession(node: Node): string | undefined {
    if (!policyOf(node).readOnly) return undefined;
    return READ_ONLY_SESSION[serverOf(node.dbType).family];
}

/** For what does not go through a query: a command line tool, or the api of a server. */
export function assertWritable(node: Node) {
    if (policyOf(node).readOnly) throw refusal(node);
}

/** Thrown when somebody says no. Nothing has to be shown for it. */
export class Cancelled extends Error { constructor() { super("Cancelled"); } }

/** For what is run by itself: a menu command, a page. */
export async function confirmChange(node: Node, statements: string[], about?: string) {
    if (!await mayChange(node, statements, { about })) throw new Cancelled();
}

/** Whether mayChange asks about changes here. */
export const asksFirst = (node: Node) => policyOf(node).environment == "production" && !Transactions.isOpen(node); // in a transaction the commit asks

const IN_TRANSACTION = "Run in a transaction";

/**
 * Asks before something is changed on production. False when it must not run.
 * `about` is what is shown, by default the statements. Statements that only read are never asked about.
 */
export async function mayChange(node: Node, statements: string[], { about, offerTransaction }: { about?: string; offerTransaction?: boolean } = {}): Promise<boolean> {
    const changing = about ? statements : statements.filter(sql => writes(sql, node.dbType));
    if (!changing.length && !about) return true;
    if (policyOf(node).readOnly) {
        vscode.window.showErrorMessage(refusal(node).message);
        return false;
    }
    if (!asksFirst(node)) return true;
    const count = about ? undefined : await rowsOf(node, changing), place = [node.database, node.schema].filter(Boolean).join(".");
    const detail = [
        `${nameOf(node)}${place && place != nameOf(node) ? ` › ${place}` : ""}`,
        about ?? shorten(changing),
        count != null && `${count.toLocaleString()} ${count == 1 ? "row matches" : "rows match"} now.`,
        isSql(node.dbType) && changing.some(sql => isUnsafe(sql, node.dbType)) && "There is no WHERE: this changes every row of a table.",
    ].filter(Boolean).join("\n\n");
    const run = "Run on production", transaction = offerTransaction && hasTransactions(node.dbType);
    const answer = await vscode.window.showWarningMessage(changing.length > 1 ? `This runs ${changing.length} changes on production.` : "This changes production.", { modal: true, detail }, ...transaction ? [run, IN_TRANSACTION] : [run]);
    if (answer == IN_TRANSACTION) await Transactions.begin(node);
    return answer == run || answer == IN_TRANSACTION;
}

export function shorten(statements: string[]): string {
    const shown = statements.slice(0, 8).map(sql => sql.replace(/\s+/g, " ").trim()).map(sql => sql.length > 300 ? sql.slice(0, 300) + "…" : sql);
    return [...shown, statements.length > 8 && `and ${statements.length - 8} more`].filter(Boolean).join("\n");
}

const PATIENCE = 3000;

/** How many rows an UPDATE or DELETE is about, if the server can tell soon. Asked through a connection of its own, which is dropped when it takes too long. */
async function rowsOf(node: Node, statements: string[]): Promise<number | undefined> {
    const sql = statements.length == 1 && affectedSql(splitStatements(statements[0], node.dbType)[0] ?? "", node.dbType);
    if (!sql) return undefined;
    const sessionId = `${node.getConnectId()}@count`;
    let timer: NodeJS.Timeout;
    try {
        const rows = await Promise.race([node.execute<any[]>(sql, sessionId, false), new Promise<never>((_, reject) => { timer = setTimeout(reject, PATIENCE); })]);
        const count = Number(Object.values(rows[0] ?? {})[0]);
        return isNaN(count) ? undefined : count;
    } catch {
        ConnectionManager.cancel(sessionId);
        return undefined; // a wrong statement says so when it runs
    } finally {
        clearTimeout(timer);
        ConnectionManager.drop(sessionId);
    }
}

export const colorOf = (environment?: Environment) => ENVIRONMENTS.find(({ value }) => value == environment)?.color;
export const labelOf = (environment?: Environment) => ENVIRONMENTS.find(({ value }) => value == environment)?.label;
