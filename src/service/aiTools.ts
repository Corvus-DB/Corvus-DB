import * as vscode from "vscode";
import { CodeCommand, ModelType } from "@/common/constants";
import { Global } from "@/common/global";
import type { Node } from "@/model/interface/node";
import { serverOf } from "@/shared/servers";
import { isSql, isUnlimited, splitStatements } from "@/shared/sql";
import { writes } from "@/shared/writes";
import { HistoryRecorder } from "./common/historyRecorder";
import { ConnectionManager } from "./connectionManager";
import { assertWritable, policyOf, READ_ONLY_SESSION } from "./guard";
import { QueryUnit } from "./queryUnit";
import { columnsOf, homeOf, isSystemSchema, named, schemasOf, tablesOf } from "./schema";
import { ServiceManager } from "./serviceManager";

/**
 * What an AI model in VS Code can do here. What it asks for is not trusted: it reads, one statement at a time, in a session
 * of its own that the server keeps read-only where it can. Changes have to be allowed in the settings, and are asked about every time.
 */

export interface Input { connection?: string; database?: string; schema?: string; table?: string; sql?: string; maxRows?: number }
type Token = { isCancellationRequested: boolean; onCancellationRequested: (listener: () => void) => { dispose(): void } };

const PATIENCE = 60_000, CELL = 500, NAMES = 1000;
const mode = () => Global.getConfig<"off" | "read" | "change">("aiTools", "read");
const listed = (names: string[]) => names.slice(0, 100).join(", ") || "none";

/** Two can have the same label. Then the key tells them apart: a wrong guess could be production. */
async function connections(): Promise<{ name: string; node: Node }[]> {
    const nodes = (await ServiceManager.instance.provider.getConnectionNodes()).filter(({ dbType }) => isSql(dbType!));
    return nodes.map(node => ({ node, name: nodes.some(other => other != node && other.label.toLowerCase() == node.label.toLowerCase()) ? `${node.label} #${node.key}` : node.label }));
}
async function connectionNamed(name = ""): Promise<Node> {
    const all = await connections(), found = all.find(each => each.name == name) ?? all.find(each => each.name.toLowerCase() == name.toLowerCase());
    if (!found) throw new Error(`There is no connection "${name}". There are: ${listed(all.map(each => each.name))}`);
    if ((found.node as any).disable) throw new Error(`${name} was closed by the user. Ask them to open it.`);
    return found.node;
}

const readable = new Set<string>();
/** What is read goes to the model, so production is asked about once, also when VS Code is told to allow every tool. */
async function mayRead(connection: Node) {
    if (policyOf(connection).environment != "production" || readable.has(connection.key)) return;
    const allow = "Allow Until VS Code Closes";
    if (await vscode.window.showWarningMessage(`Let the AI read from ${connection.label}?`, { modal: true, detail: "This is a production connection. The AI model gets the names of its tables and the rows that it asks for." }, allow) != allow) throw new Error("The user does not want this connection to be read.");
    readable.add(connection.key);
}

const databasesOf = async (connection: Node) => (await connection.getChildren()).filter(({ contextValue }) => contextValue == ModelType.CATALOG || contextValue == ModelType.SCHEMA);
/** The node that has the tables. */
async function ownerNamed(connection: Node, { database, schema }: Input): Promise<Node> {
    const { tree } = serverOf(connection.dbType);
    if (tree == "tables") return connection;
    const databases = await databasesOf(connection), name = (tree == "schemas" && schema) || database || connection.database, found = name ? named(databases, name) : databases.length == 1 ? databases[0] : undefined;
    if (!found) throw new Error(`${name ? `There is no database "${name}"` : "Say which database"}. There are: ${listed(databases.map(({ label }) => label))}`);
    if (tree != "catalogs") return found;
    const schemas = await schemasOf(found), owner = schema ? named(schemas, schema) : await homeOf(found) ?? schemas.find(({ label }) => !isSystemSchema(label));
    if (!owner) throw new Error(`${schema ? `There is no schema "${schema}"` : "Say which schema"}. There are: ${listed(schemas.map(({ label }) => label))}`);
    return owner;
}

async function listDatabases({ connection: name }: Input) {
    if (!name) return { connections: (await connections()).map(({ name, node }) => { const { environment, readOnly } = policyOf(node); return { name, type: serverOf(node.dbType).label, environment, readOnly: readOnly || mode() != "change" }; }) };
    const connection = await connectionNamed(name);
    await mayRead(connection);
    if (serverOf(connection.dbType).tree == "tables") return { databases: [], note: "This connection is a single database. Leave the database out." };
    return { databases: (await databasesOf(connection)).map(({ label }) => label) };
}

async function listTables(input: Input) {
    const connection = await connectionNamed(input.connection);
    await mayRead(connection);
    const owner = await ownerNamed(connection, input), tables = await tablesOf(owner);
    if (input.table) {
        const table = named(tables, input.table);
        if (!table) throw new Error(`There is no table "${input.table}" in ${owner.label}.`);
        return { table: table.label, columns: (await columnsOf(table)).map(({ column: { name, type, nullable, key, comment, defaultValue } }) => ({ name, type, nullable: nullable == "YES", key: key || undefined, default: defaultValue ?? undefined, comment: comment || undefined })) };
    }
    const others = serverOf(connection.dbType).tree == "catalogs" && !input.schema ? (await schemasOf(owner)).map(({ label }) => label).filter(label => label != owner.label && !isSystemSchema(label)) : [];
    return {
        ...connection != owner && { [owner.contextValue == ModelType.SCHEMA && serverOf(connection.dbType).tree == "catalogs" ? "schema" : "database"]: owner.label },
        tables: tables.slice(0, NAMES).map(({ label, contextValue }) => contextValue == ModelType.VIEW ? { name: label, view: true } : { name: label }),
        ...tables.length > NAMES && { note: `Only ${NAMES} of ${tables.length}.` }, ...others.length && { otherSchemas: others },
    };
}

const shown = (_: string, value: any) => typeof value == "bigint" ? String(value) : value?.type == "Buffer" ? `<${value.data.length} bytes>` : typeof value == "string" && value.length > CELL ? `${value.slice(0, CELL)}… (${value.length} characters)` : value;

let runs = 0;
async function runQuery(input: Input, token?: Token) {
    const connection = await connectionNamed(input.connection), statements = splitStatements(input.sql ?? "", connection.dbType!);
    if (statements.length != 1) throw new Error("Give one statement at a time.");
    const [sql] = statements, dbType = connection.dbType!, changes = writes(sql, dbType);
    if (changes) {
        assertWritable(connection);
        if (mode() != "change") throw new Error("Only statements that read are allowed. The user can allow changes with the setting corvusDB.aiTools.");
    }
    await mayRead(connection);
    const owner = await ownerNamed(connection, input);
    if (changes) {
        const run = policyOf(connection).environment == "production" ? "Run on production" : "Run";
        const detail = [`${connection.label}${owner == connection ? "" : ` › ${owner.label}`}`, sql].join("\n\n");
        if (await vscode.window.showWarningMessage(`The AI wants to change ${policyOf(connection).environment == "production" ? "production" : connection.label}.`, { modal: true, detail }, run) != run) throw new Error("The user does not want this to run.");
    }
    const limit = Math.min(Math.max(Math.trunc(Number(input.maxRows)) || 100, 1), 1000), sessionId = `${owner.getConnectId()}@ai${++runs}`;
    const query = isUnlimited(sql, dbType) ? ServiceManager.getPageService(dbType).build(sql, 1, limit + 1) : sql;
    let stop: (why: string) => void;
    const stopped = new Promise<never>((_, reject) => { stop = why => { ConnectionManager.cancel(sessionId); reject(new Error(why)); }; });
    stopped.catch(() => { }); // it may come after the answer
    const timer = setTimeout(() => stop(`Stopped after ${PATIENCE / 1000} seconds.`), PATIENCE), cancel = token?.onCancellationRequested(() => stop("Stopped by the user."));
    try {
        const answer = async () => {
            const session = await ConnectionManager.getConnection(owner, { sessionId }), setup = READ_ONLY_SESSION[serverOf(dbType).family];
            if (setup && !changes) await QueryUnit.queryPromise(session, setup, false).catch(() => { }); // not every server of a family has it
            if (token?.isCancellationRequested) throw new Error("Stopped by the user.");
            return QueryUnit.queryPromise<any>(session, query, false);
        };
        const { rows, fields } = await HistoryRecorder.run(owner, sql, () => Promise.race([answer(), stopped]));
        if (changes && /^\s*(create|drop|alter|truncate)\b/i.test(sql)) vscode.commands.executeCommand(CodeCommand.Refresh);
        if (!Array.isArray(rows)) return { done: true, affectedRows: rows?.affectedRows };
        return { columns: fields?.map(({ name }) => name), rows: rows.slice(0, limit), ...rows.length > limit && { note: `Only the first ${limit} rows. Ask for less, or count and group in the query.` } };
    } finally {
        clearTimeout(timer); cancel?.dispose();
        ConnectionManager.drop(sessionId);
    }
}

const TOOLS: Record<string, (input: Input, token?: Token) => Promise<unknown>> = { corvusDB_list_databases: listDatabases, corvusDB_list_tables: listTables, corvusDB_run_query: runQuery };

/** The answer as json. What goes wrong is thrown: the model reads why. */
export async function invoke(tool: string, input: Input, token?: Token): Promise<string> {
    if (mode() == "off") throw new Error("The user turned these tools off.");
    return JSON.stringify(await TOOLS[tool](input ?? {}, token), shown);
}

/** What VS Code shows before. It asks about every query, and before something connects. */
export async function prepare(tool: string, input: Input = {}) {
    const { connection: name = "", sql = "" } = input, place = [name, input.database, input.schema].filter(Boolean).join(" › ");
    if (tool == "corvusDB_run_query") return { invocationMessage: `Running a query on ${place}`, confirmationMessages: { title: `Run this query on ${place}?`, message: new vscode.MarkdownString().appendCodeblock(sql, "sql") } };
    if (!name) return { invocationMessage: "Looking at the connections" };
    const node = (await connections()).find(each => each.name.toLowerCase() == name.toLowerCase())?.node, asks = node && !ConnectionManager.isOpen(node);
    return { invocationMessage: `Looking at ${place}`, ...asks && { confirmationMessages: { title: `Connect to ${name}?`, message: "The AI wants to see what is in it." } } };
}
