"use strict";
import * as vscode from "vscode";
import { CodeCommand, ConfigKey, MessageType } from "../common/constants";
import { Console } from "../common/Console";
import { FileManager, FileModel } from "../common/filesManager";
import { Node } from "../model/interface/node";
import { QueryPage } from "./result/query";
import { DataResponse, DMLResponse, ErrorResponse, MessageResponse, RunResponse } from "./result/queryResponse";
import { ConnectionManager } from "./connectionManager";
import { HistoryRecorder } from "./common/historyRecorder";
import { DelimiterHolder } from "./common/delimiterHolder";
import { NodeUtil } from "@/model/nodeUtil";
import { IConnection } from "./connect/connection";
import { FieldInfo } from "@/common/typeDef";
import { Util } from "@/common/util";
import { forgetForeignKeys } from "./result/foreignKeys";
import { Global } from "@/common/global";
import { SQLParser } from "@/provider/parser/sqlParser";
import { type Origin, RunMarks } from "@/provider/codelen/runMarks";
import { BLOCKS, isSql, isUnlimited, isUnsafe, splitStatements } from "@/shared/sql";
import { asksForPlan } from "@/shared/plan";
import { hasTransactions } from "@/shared/policy";
import { serverOf } from "@/shared/servers";
import { commitsByItself, transactionControl, writes, type Control } from "@/shared/writes";
import { fillIn, type Values } from "@/shared/parameters";
import { asksFirst, mayChange, policyOf } from "./guard";
import { askFor } from "./parameters";
import { ServiceManager } from "./serviceManager";
import { Transactions } from "./transactions";

export class QueryUnit {

    private static runs = 0;

    public static queryPromise<T>(connection: IConnection, sql: string, showError = true): Promise<QueryResult<T>> {
        return new Promise((resolve, reject) => {
            connection.query(sql, (err: Error, rows, fields, total) => {
                if (err) {
                    if (showError) {
                        Console.log(`Execute sql fail : ${sql}`);
                        Console.log(err);
                    }
                    reject(err);
                } else {
                    resolve(({ rows, fields, total }));
                }
            });
        });
    }


    /** Runs a query, or what is selected in the editor, and shows what came of it. A script runs one statement at a time. */
    public static async runQuery(sql: string, connectionNode: Node, queryOption: QueryOption = {}): Promise<void> {

        if (!connectionNode) {
            vscode.window.showErrorMessage("Not active database connection found!")
            return;
        }

        const node = NodeUtil.of(connectionNode);
        const { to } = queryOption, active = queryOption.origin || to ? undefined : this.inEditor(sql, queryOption.runAll), origin = queryOption.origin ?? active;
        sql ||= active?.sql;
        if (!sql) {
            vscode.window.showErrorMessage("Not sql found!")
            return;
        }
        const { raw } = queryOption;
        if (!raw) sql = sql.replace(/^\s*--.+/igm, '').trim();

        const viewId = to ? "" : String(queryOption.viewId ?? QueryPage.tabFor(queryOption.newTab)), run = this.nextRun();
        const option = { ...queryOption, viewId, run, unlimited: raw || queryOption.unlimited };
        const send = (outcome: Outcome, more: QueryOption = {}) => to ? to.show(outcome) : QueryPage.send({ connection: node, queryOption: { ...option, ...more }, ...outcome });
        const parseResult = raw ? { sql, replace: false } : DelimiterHolder.parseBatch(sql, node.getConnectId())
        sql = parseResult.sql
        if (!sql && parseResult.replace) {
            await send({ type: MessageType.MESSAGE, res: { message: `change delimiter success`, success: true } as MessageResponse });
            return;
        }
        if (isSql(node.dbType) && !raw) {
            option.flipped = /\\G\s*;?\s*$/.test(sql);
            sql = sql.replace(/\\G\s*;?\s*$/, "");
            option.values = await askFor(sql, node.dbType, queryOption.values);
            if (!option.values) return;
        }
        const written = sql; // the tab keeps it like this
        if (isSql(node.dbType)) {
            if (!raw) sql = fillIn(sql, option.values, node.dbType);
            if (!asksFirst(node) && isUnsafe(sql, node.dbType) && Global.getConfig(ConfigKey.CONFIRM_UNSAFE) && await vscode.window.showWarningMessage(
                "This changes every row of a table: it has no WHERE.", { modal: true, detail: sql.slice(0, 500) }, "Run anyway") != "Run anyway") return;
        }

        // a read-only connection says so itself, in the results
        const statements = !raw && isSql(node.dbType) && !(hasTransactions(node.dbType) ? sql.replace(BEGIN, "") : sql).match(BLOCKS) ? splitStatements(sql, node.dbType) : [sql];
        if (!policyOf(node).readOnly && !await mayChange(node, statements, { offerTransaction: !statements.some(statement => transactionControl(statement, node.dbType)) })) return;

        if (!to) QueryPage.send({ connection: node, type: MessageType.RUN, queryOption: option, res: { sql: written, inBox: queryOption.inBox } as RunResponse });
        const marks = origin && RunMarks.begin(origin, statements.length, node.dbType);
        /** Runs one of them and marks how it went, unless it was stopped. */
        const step = async (statement: string, index: number) => {
            marks?.set(index, "busy");
            const outcome = await this.runStatement(statement, node, option);
            marks?.set(index, !isCurrent(option) ? undefined : outcome.type == MessageType.ERROR ? "failed" : "ok");
            return outcome;
        };
        if (statements.length < 2) {
            await send(await step(sql, 0));
            return;
        }

        // every result gets a tab, the first one the tab that was asked for. What has no rows is summed up in one.
        const free = to ? () => viewId : QueryPage.tabsAfter(viewId), done = { count: 0, costTime: 0, affectedRows: 0 };
        const show = (outcome: Outcome) => {
            const id = free();
            return send(outcome, { viewId: id, background: id != viewId });
        };
        for (const [index, statement] of statements.entries()) {
            if (!isCurrent(option)) return; // stopped, or the tab was closed
            const outcome = await step(statement, index);
            if ([MessageType.DATA, MessageType.PLAN].includes(outcome.type)) { await show(outcome); continue; }
            if (outcome.type == MessageType.ERROR) {
                if (done.count) outcome.res.message += `\n\nThe ${done.count == 1 ? "statement" : `${done.count} statements`} before it went through.`;
                await show(outcome);
                return;
            }
            done.count++;
            done.costTime += outcome.res.costTime;
            done.affectedRows += outcome.res.affectedRows ?? 0;
        }
        if (done.count) await show({ type: MessageType.DML, res: { sql: `${done.count} ${done.count == 1 ? "statement" : "statements"}`, costTime: done.costTime, affectedRows: done.affectedRows } as DMLResponse });
    }

    public static nextRun() { return ++this.runs; }

    /** Never rejects: an error is an outcome like any other. */
    private static async runStatement(sql: string, node: Node, option: QueryOption): Promise<Outcome> {
        const size = Global.getConfig<number>(ConfigKey.DEFAULT_LIMIT);
        const limited = !option.unlimited && size && Global.getConfig(ConfigKey.LIMIT_SELECTS) && isUnlimited(sql, node.dbType);
        const query = limited ? ServiceManager.getPageService(node.dbType).build(sql, 1, size) : sql;
        const start = Date.now(), record = (outcome?: number) => { if (!option.quiet) HistoryRecorder.record(node, sql, outcome); };
        const control = hasTransactions(node.dbType) ? transactionControl(sql, node.dbType) : undefined;
        try {
            const connection = await ConnectionManager.getConnection(node);
            if (control && await this.runControl(control, sql, node, connection)) {
                record(Date.now() - start);
                return { type: MessageType.MESSAGE_BLOCK, res: { sql, costTime: Date.now() - start } as DMLResponse };
            }
            if (Transactions.isOpen(node) && commitsByItself(sql, node.dbType)) throw new Error(`${serverOf(node.dbType).label} commits what is open before a statement like this one. Commit or roll back the transaction first.`);
            const { rows: data, fields, total } = await new Promise<QueryResult<any>>((resolve, reject) =>
                connection.query(query, (error: Error, rows, columns, count) => error ? reject(error) : resolve({ rows, fields: columns, total: count })));
            const costTime = Date.now() - start;
            record(costTime);
            if (Transactions.isOpen(node) && writes(sql, node.dbType)) Transactions.wrote(connection, [sql]);
            if (/(create|drop|alter)\s+(table|procedure|function|view)/i.test(sql)) { forgetForeignKeys(); vscode.commands.executeCommand(CodeCommand.Refresh); }
            const plan = !option.to && isSql(node.dbType) && asksForPlan(sql) && await (await import("./explain")).planIn(sql, node, data);
            if (plan) return { type: MessageType.PLAN, res: { sql, title: "Plan", costTime, ...plan } };
            const outcome = outcomeOf({ sql: query, costTime, data, fields, total, flipped: option.flipped });
            return option.to ? { ...outcome, value: data } : outcome;
        } catch (error) {
            // our limit may be what the server does not take: the query as it was written decides. PostgreSQL answers nothing more in a transaction that has failed
            const over = Transactions.isOpen(node) && serverOf(node.dbType).family == "postgres";
            if (limited && !over && Date.now() - start < 2000 && isCurrent(option)) return this.runStatement(sql, node, { ...option, unlimited: true });
            record();
            Transactions.acknowledge(node, error);
            return { type: MessageType.ERROR, res: { sql, message: error?.message ?? String(error) } as ErrorResponse };
        }
    }

    /** A statement that starts or ends a transaction. False when there is nothing to end, which is up to the server. */
    private static async runControl(control: Control, sql: string, node: Node, connection: IConnection): Promise<boolean> {
        const open = Transactions.isOpen(node);
        if (control != "begin") {
            if (open && !await Transactions.end(node, control)) throw new Error("Not committed. The transaction is still open.");
            return open;
        }
        // the other servers know what else is said, like the isolation level
        if (open || !["mysql", "postgres"].includes(serverOf(node.dbType).family)) await Transactions.begin(node);
        else {
            await this.queryPromise(connection, sql, false);
            Transactions.started(node, connection);
        }
        return true;
    }

    /** All statements or none, on servers that have transactions. In an open one they become a part of it. */
    public static async runBatch(connection: IConnection, sqlList: string[]) {
        const statements = sqlList.map(sql => sql.trim()).filter(Boolean);
        if (connection.runScript) {
            await connection.runScript(statements);
            return true;
        }
        if (Transactions.ofConnection(connection)) {
            const [save, back] = connection.savepoint;
            await this.queryPromise(connection, save);
            try { for (const sql of statements) await this.queryPromise(connection, sql); }
            catch (error) {
                await this.queryPromise(connection, back).catch(() => { }); // the first error is the one to report
                throw error;
            }
            Transactions.wrote(connection, statements);
            return true;
        }
        await new Promise<void>((resolve, reject) => connection.beginTransaction(err => err ? reject(err) : resolve()));
        try {
            for (const sql of statements) await this.queryPromise(connection, sql);
            await connection.commit();
            return true;
        } catch (error) {
            try { await connection.rollback(); } catch { /* the first error is the one to report */ }
            throw error;
        }
    }

    /** What to run in the active file, and where it is. A given query only counts when it is the selected text. */
    public static inEditor(sql: string, runAll: boolean): Origin & { sql: string } | undefined {
        const editor = vscode.window.activeTextEditor;
        if (!editor) {
            if (sql) return undefined;
            throw new Error("No SQL file selected!");
        }
        const { document, selection } = editor;
        if (runAll) return { document, sql: document.getText() };
        if (!selection.isEmpty) {
            const text = document.getText(selection);
            return !sql || sql == text ? { document, range: selection, sql: text } : undefined;
        }
        const block = !sql && SQLParser.parseBlockSingle(document, selection.active);
        return block ? { document, ...block } : undefined;
    }

    public static async showSQLTextDocument(node: Node, sql: string, template = "template.sql", fileMode: FileModel = FileModel.WRITE): Promise<vscode.TextEditor> {

        const document = await vscode.workspace.openTextDocument(await FileManager.record(`${node.uid}/${template}`, sql, fileMode));
        return await vscode.window.showTextDocument(document);
    }

}



export interface QueryResult<T> {
    rows: T; fields: FieldInfo[];
    total?: number;
}


export interface Outcome { type: MessageType; res: any; /** What the server answered, for a receiver. */ value?: unknown }

const isCurrent = ({ to, viewId, run }: QueryOption) => to ? !to.stopped() : QueryPage.isCurrent(viewId, run);

const BEGIN = /\bbegin(?=\s*(;|$(?![^])|transaction\b|tran\b|work\b|isolation\b|read\b))/gi;

function outcomeOf(res: DataResponse): Outcome {
    const { sql, costTime, data, fields } = res;
    if ((data as any)?.affectedRows) return { type: MessageType.DML, res: { sql, costTime, affectedRows: (data as any).affectedRows } as DMLResponse };
    if (Array.isArray(fields)) {
        const isQuery = fields[0]?.name != undefined;
        const isEmptyQuery = fields.length == 0 && /\bselect\b|\.collection\b/i.test(sql) && !/^\s*(create|insert|update|delete|replace|merge)\b/i.test(sql); // sqlite and mongo
        if (isQuery || isEmptyQuery) return { type: MessageType.DATA, res };
    }
    // several statements in one piece: what the last one with rows found
    const at = Array.isArray(data) && Array.isArray(fields) ? fields.findLastIndex((each, i) => Array.isArray(each) && Array.isArray(data[i])) : -1;
    if (at >= 0) return { type: MessageType.DATA, res: { ...res, data: data[at], fields: fields[at] as any as FieldInfo[], readonly: true } as DataResponse };
    // a mysql procedure: its rows, then a header
    if (Array.isArray(data) && Util.is(data.at(-1), 'ResultSetHeader') && Array.isArray(data.at(-2))) {
        return { type: MessageType.DATA, res: { ...res, data: data.at(-2), fields: fields.at(-2) as any as FieldInfo[] } };
    }
    return { type: MessageType.MESSAGE_BLOCK, res: { sql, costTime } as DMLResponse };
}

export interface QueryOption {
    /** Gets the results instead of the results view. */
    to?: { show(outcome: Outcome): Promise<void>; stopped(): boolean };
    viewId?: any;
    /** Show the result in a new tab, whatever is open. */
    newTab?: boolean;
    /** Run by a timer: not in the history, and the view stays as it is. */
    quiet?: boolean;
    /** What the parameters of the query stand for. The others are asked for. */
    values?: Values;
    /** `\\G` at the end of a query: show a row per column. */
    flipped?: boolean;
    /** From the query box, which may hold more than what runs. */
    inBox?: boolean;
    /** Sent as it is, in one piece: no parameters, no comments taken out, no limit. For what our parser does not understand. */
    raw?: boolean;
    /** Leave the query as it is, see ConfigKey.LIMIT_SELECTS. */
    unlimited?: boolean;
    /** One of several results: its tab opens behind the first. */
    background?: boolean;
    /** Where in a file it is, to mark how it went. */
    origin?: Origin;
    /** Which run a message belongs to, see QueryPage.send. */
    run?: number;
    /**
     * runAll if get sql from editor.
     */
    runAll?: boolean;
}