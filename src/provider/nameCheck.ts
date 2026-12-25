import { CodeAction, CodeActionKind, Diagnostic, DiagnosticSeverity, Disposable, languages, Range, window, workspace, WorkspaceEdit, type TextDocument } from "vscode";
import { ConfigKey } from "@/common/constants";
import { Global } from "@/common/global";
import type { Node } from "@/model/interface/node";
import { ConnectionManager } from "@/service/connectionManager";
import { columnsOf, findTable, homeOf, tablesOf } from "@/service/schema";
import { Transactions } from "@/service/transactions";
import { checksIn, closest, type ColumnCheck } from "@/shared/names";
import { nameOf, type TableRef } from "@/shared/scope";
import { serverOf } from "@/shared/servers";
import { literal, nameFor } from "@/shared/sql";

/** What the Problems view shows, and how its own marks are known. */
const SOURCE = "Corvus DB";
const PAUSE = 600, LONGEST = 200_000, MOST = 100;
/** How long the server is not asked again about a name. */
const REMEMBERED = 60_000;

/** Asks the server itself, which also knows synonyms, other schemas and what the tree does not show. */
function existsQuery(dbType: string, path: string[], text: string, home: Node): string | undefined {
    const name = literal(path.at(-1), "", dbType);
    switch (serverOf(dbType).family) {
        case "mysql": return `SELECT 1 AS found FROM information_schema.TABLES WHERE TABLE_SCHEMA = ${literal(path.at(-2) ?? home.schema, "", dbType)} AND LOWER(TABLE_NAME) = LOWER(${name}) LIMIT 1`;
        case "postgres": return `SELECT to_regclass(${literal(text, "", dbType)})::text AS found`;
        case "mssql": return `SELECT OBJECT_ID(${literal(text, "nvarchar", dbType)}) AS found`;
        case "sqlite": return `SELECT 1 AS found FROM sqlite_master WHERE lower(name) = lower(${name}) UNION ALL SELECT 1 WHERE lower(${name}) LIKE 'sqlite_%' OR lower(${name}) LIKE 'pragma_%'`;
    }
}

/** Underlines tables and columns that do not exist. Only while the connection is open anyway. */
export class NameCheck {

    private marks = languages.createDiagnosticCollection("corvusDB");
    private timer?: NodeJS.Timeout;
    /** What was asked about a name, and when. */
    private asked = new Map<string, { at: number; missing: boolean }>();
    readonly subscriptions: Disposable[] = [
        this.marks,
        workspace.onDidChangeTextDocument(({ document }) => { if (document == window.activeTextEditor?.document) this.later(document); }),
        window.onDidChangeActiveTextEditor(editor => { if (editor) this.later(editor.document); }),
        workspace.onDidCloseTextDocument(({ uri }) => this.marks.delete(uri)),
        workspace.onDidChangeConfiguration(change => { if (change.affectsConfiguration(`corvusDB.${ConfigKey.CHECK_NAMES}`)) { this.marks.clear(); if (window.activeTextEditor) this.later(window.activeTextEditor.document); } }),
        languages.registerCodeActionsProvider("sql", { provideCodeActions: (document, _, { diagnostics }) => diagnostics.flatMap(mark => fixOf(document, mark) ?? []) }, { providedCodeActionKinds: [CodeActionKind.QuickFix] }),
        new Disposable(() => clearTimeout(this.timer)),
    ];

    private later(document: TextDocument) {
        if (document.languageId != "sql") return;
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.check(document).catch(error => console.error(error)), PAUSE);
    }

    private async check(document: TextDocument) {
        const node = ConnectionManager.tryGetConnection(), { version } = document;
        const wanted = Global.getConfig(ConfigKey.CHECK_NAMES) && node && serverOf(node.dbType).family != "other" && ConnectionManager.isOpen(node) && !Transactions.isOpen(node);
        const found = wanted ? await this.problems(document.getText(), node) : [];
        if (document.version != version || document != window.activeTextEditor?.document) return;
        this.marks.set(document.uri, found.map(({ from, to, message }) => {
            const mark = new Diagnostic(new Range(document.positionAt(from), document.positionAt(to)), message, DiagnosticSeverity.Warning);
            mark.source = SOURCE;
            return mark;
        }));
    }

    async problems(sql: string, node: Node): Promise<{ from: number; to: number; message: string }[]> {
        if (sql.length > LONGEST) return [];
        const home = await homeOf(node), { dbType } = node;
        if (!home || !(await tablesOf(home)).length) return []; // there are none, or they could not be read
        const { tables, columns } = checksIn(sql, dbType), problems: { from: number; to: number; message: string }[] = [];
        const guess = (name: string, names: string[]) => { const other = closest(name, names); return other ? ` Did you mean ${nameFor(other, dbType)}?` : ""; };

        for (const { path, text, from, to } of tables) {
            if (await findTable(home, path) || !await this.isMissing(home, path, text)) continue;
            problems.push({ from, to, message: `There is no table ${text} in ${home.label}.${path.length == 1 ? guess(path[0], (await tablesOf(home)).map(({ label }) => label)) : ""}` });
        }
        for (const { name, tables: refs, alias, from, to } of columns) {
            if (alias) { problems.push({ from, to, message: `No table of this query is called ${alias}.${guess(alias, refsNear(columns, from))}` }); continue; }
            const names = await this.namesOf(home, refs, name);
            if (names) problems.push({ from, to, message: `${refs.length == 1 ? `${nameOf(refs[0]) || "The subquery"} has no column ${name}.` : `No table of this query has a column ${name}.`}${guess(name, names)}` });
            if (problems.length >= MOST) break;
        }
        return problems;
    }

    /** Undefined when one of them has the column, or when it is not known what they have. */
    private async namesOf(home: Node, refs: TableRef[], name: string): Promise<string[] | undefined> {
        const all: string[] = [], has = (names: string[]) => names.some(other => other.toLowerCase() == name.toLowerCase());
        for (const ref of refs) {
            if (ref.call || ref.columns === null) return undefined;
            const table = ref.columns ? undefined : await findTable(home, ref.path);
            if (!ref.columns && !table) return undefined;
            let names = ref.columns ?? (await columnsOf(table!)).map(({ column }) => column.name);
            if (table && !has(names) && !this.recent(`${table.uid}.${name}`)) { // added since the tree was read?
                this.asked.set(`${table.uid}.${name}`, { at: Date.now(), missing: true });
                await table.getChildren(true);
                names = (await columnsOf(table)).map(({ column }) => column.name);
            }
            if (!names.length || has(names)) return undefined;
            all.push(...names);
        }
        return all;
    }

    private async isMissing(home: Node, path: string[], text: string): Promise<boolean> {
        const key = `${home.uid}|${text}`, last = this.recent(key);
        if (last) return last.missing;
        const query = existsQuery(home.dbType, path, text, home), rows = query && await home.execute<{ found: unknown }[]>(query, undefined, false).catch((): undefined => undefined);
        const missing = Array.isArray(rows) && !rows.some(({ found }) => found != null);
        this.asked.set(key, { at: Date.now(), missing });
        return missing;
    }

    private recent(key: string) {
        const last = this.asked.get(key);
        return last && Date.now() - last.at < REMEMBERED ? last : undefined;
    }
}

const refsNear = (columns: ColumnCheck[], from: number) => [...new Set(columns.filter(check => Math.abs(check.from - from) < 5000).flatMap(({ tables }) => tables.map(nameOf)))].filter(Boolean);

function fixOf(document: TextDocument, mark: Diagnostic): CodeAction | undefined {
    const [, name] = /Did you mean (.+)\?$/.exec(mark.message) ?? [];
    if (!name || mark.source != SOURCE) return undefined;
    const fix = new CodeAction(`Change to ${name}`, CodeActionKind.QuickFix);
    fix.edit = new WorkspaceEdit();
    fix.edit.replace(document.uri, mark.range, name);
    fix.diagnostics = [mark];
    fix.isPreferred = true;
    return fix;
}
