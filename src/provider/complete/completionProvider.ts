import { CompletionItem, CompletionItemKind, type CompletionItemLabel, type CompletionItemProvider, type Position, Range, SnippetString, type TextDocument } from "vscode";
import { DatabaseType, ModelType } from "@/common/constants";
import type { Node } from "@/model/interface/node";
import type { ColumnNode } from "@/model/other/columnNode";
import { ConnectionManager } from "@/service/connectionManager";
import { relationsOf, type Relation } from "@/service/result/foreignKeys";
import { columnsOf, findTable, functionsOf, homeOf, named, proceduresOf, schemasOf, tablesOf } from "@/service/schema";
import { ctesOf, nameOf, placeAt, visibleTables, type Place, type TableRef } from "@/shared/scope";
import { nameFor } from "@/shared/sql";
import { isWord } from "@/shared/tokens";
import { COLUMN_WORDS, FUNCTIONS, KEYWORDS, TARGETS } from "./words";

// ponytail: of a very long file only what is around the cursor is looked at
const AROUND = 50_000;

/** Suggests what fits at the cursor: tables after FROM, joins along the foreign keys after JOIN, and columns of the tables in the query elsewhere. */
export class CompletionProvider implements CompletionItemProvider {

    async provideCompletionItems(document: TextDocument, position: Position): Promise<CompletionItem[]> {
        const node = ConnectionManager.tryGetConnection();
        const offset = document.offsetAt(position), from = Math.max(0, offset - AROUND);
        const text = document.getText(new Range(document.positionAt(from), document.positionAt(offset + AROUND)));
        const { place, items } = await itemsAt(text, offset - from, node);
        if (!place) return [];

        // a quote is part of the name, and VS Code would only replace the letters
        const quote = /^["`[]/.exec(place.partial)?.[0];
        if (!quote) return items;
        const range = new Range(document.positionAt(from + place.from), position), close = quote == "[" ? "]" : quote;
        return items.filter(({ kind }) => kind != CompletionItemKind.Keyword && kind != CompletionItemKind.Function).map(item => Object.assign(item, { range, filterText: quote + filterOf(item), insertText: /^["`[]/.test(String(item.insertText)) ? item.insertText : quote + filterOf(item) + close }));
    }
}

async function itemsAt(text: string, offset: number, node: Node | undefined): Promise<{ place?: Place; items: CompletionItem[] }> {
    const dbType = node?.dbType ?? DatabaseType.MYSQL, place = dbType == DatabaseType.MONGO_DB ? undefined : placeAt(text, offset, dbType);
    if (!place) return { items: [] };
    let items: CompletionItem[] = [];
    try { items = await suggest(place, await homeOf(node), dbType); } catch (error) { console.error(error); } // the server is away: the words of the language remain
    return { place, items: place.qualifier.length ? items : items.concat(wordsFor(place)) };
}

/** The same for the query box of the results, best ones first. A tab stop is written as $1. */
export async function suggestionsAt(sql: string, offset: number, node: Node): Promise<{ from: number; items: Suggestion[] }> {
    const { place, items } = await itemsAt(sql, offset, node), quote = /^["`[]/.exec(place?.partial ?? "")?.[0], close = quote == "[" ? "]" : quote;
    const order = (item: CompletionItem) => item.sortText ?? labelOf(item);
    return {
        from: place?.from ?? offset,
        items: items.filter(({ kind }) => !quote || kind != CompletionItemKind.Keyword && kind != CompletionItemKind.Function).sort((a, b) => order(a) < order(b) ? -1 : 1).slice(0, 2000).map(item => {
            const { insertText, kind, label } = item, text = insertText instanceof SnippetString ? insertText.value : String(insertText ?? labelOf(item));
            return {
                label: labelOf(item), text: !quote || /^["`[]/.test(text) ? text : quote + filterOf(item) + close, filter: (quote ?? "") + filterOf(item), detail: typeof label == "string" ? undefined : label.description, info: item.detail, snippet: insertText instanceof SnippetString || undefined,
                kind: KINDS[kind!] ?? "text",
            };
        }),
    };
}
export interface Suggestion { label: string; text: string; filter: string; detail?: string; info?: string; snippet?: boolean; kind: string }
const KINDS: Partial<Record<CompletionItemKind, string>> = { [CompletionItemKind.Keyword]: "keyword", [CompletionItemKind.Function]: "function", [CompletionItemKind.Method]: "function", [CompletionItemKind.Field]: "property", [CompletionItemKind.Struct]: "class", [CompletionItemKind.Interface]: "interface", [CompletionItemKind.Folder]: "namespace", [CompletionItemKind.Reference]: "constant", [CompletionItemKind.TypeParameter]: "type" };

const labelOf = ({ label }: CompletionItem) => typeof label == "string" ? label : label.label;
const filterOf = (item: CompletionItem) => item.filterText ?? labelOf(item);

function wordsFor({ clause, first, previous }: Place): CompletionItem[] {
    switch (clause) {
        case "table": case "into columns": case "using": return [];
        case "columns": case "on": case "set": case "values": return [...FUNCTIONS, ...KEYWORDS];
        case "ddl": return previous == first ? TARGETS : isWord(first, "create") ? COLUMN_WORDS : KEYWORDS.concat(COLUMN_WORDS);
        default: return KEYWORDS;
    }
}

function item(label: string | CompletionItemLabel, kind: CompletionItemKind, insertText: string, sortText: string, more: Partial<CompletionItem> = {}): CompletionItem {
    return Object.assign(new CompletionItem(label, kind), { insertText, sortText, ...more });
}

const tableItems = (nodes: Node[], order = "2") => nodes.map(node => item(node.label, node.contextValue == ModelType.VIEW ? CompletionItemKind.Interface : CompletionItemKind.Struct, nameFor(node.label, node.dbType), order + node.label, { detail: String(node.description ?? "").trim() || undefined }));
const schemaItems = (nodes: Node[]) => nodes.map(node => item(node.label, CompletionItemKind.Folder, nameFor(node.label, node.dbType), `5${node.label}`));

/** `owner` goes in front of the names, when there is more than one table. */
const columnItems = (columns: ColumnNode[], owner?: string, order = "1") => columns.map(({ column: { name, type, comment }, dbType }, i) => item(
    owner ? { label: name, description: `${owner} · ${type}` } : { label: name, description: type }, CompletionItemKind.Field, (owner ? `${owner}.` : "") + nameFor(name, dbType), order + String(i).padStart(4, "0"), { detail: comment || undefined, filterText: name }));

async function suggest(place: Place, home: Node | undefined, dbType: string): Promise<CompletionItem[]> {
    const { clause, scope, qualifier, first, joined } = place, name = (text: string) => nameFor(text, dbType);
    if (!home) return [];
    const tables = visibleTables(scope);
    /** The columns of a table in the query, from the server or from the query itself. */
    const itemsOf = async (ref: TableRef, owner?: string, order?: string): Promise<CompletionItem[]> => {
        if (ref.columns !== undefined) return (ref.columns ?? []).map((column, i) => item(owner ? { label: column, description: owner } : column, CompletionItemKind.Field, (owner ? `${owner}.` : "") + name(column), `${order ?? 1}${String(i).padStart(4, "0")}`, { filterText: column }));
        const node = !ref.call && ref.path.length && await findTable(home, ref.path);
        return node ? columnItems(await columnsOf(node), owner, order) : [];
    };

    if (qualifier.length) {
        const last = qualifier.at(-1)!.toLowerCase();
        const ref = clause != "table" && tables.find(table => nameOf(table).toLowerCase() == last);
        if (ref) return itemsOf(ref);
        const table = clause != "table" && await findTable(home, qualifier);
        if (table) return columnItems(await columnsOf(table));
        const schema = named(await schemasOf(home), last);
        return schema ? tableItems(await tablesOf(schema)) : [];
    }

    switch (clause) {
        case "table": {
            const [joins, all, schemas] = await Promise.all([place.join ? joinItems(home, tables, dbType) : [], tablesOf(home), schemasOf(home)]);
            return [...joins, ...ctesOf(scope).map(cte => item(nameOf(cte), CompletionItemKind.Struct, name(nameOf(cte)), `1${nameOf(cte)}`)), ...tableItems(all), ...schemaItems(schemas)];
        }
        case "into columns": case "using": {
            const into = joined ?? tables[0], columns = into ? await itemsOf(into) : [];
            const list = columns.map(({ insertText }) => insertText).join(", ");
            return clause == "using" || columns.length < 2 ? columns : [...columns, item("All columns", CompletionItemKind.Snippet, list, "0", { detail: list })];
        }
        case "columns": case "on": case "set": case "values": {
            const many = tables.length > 1, inOrder = tables.map((ref, i) => itemsOf(ref, many ? name(nameOf(ref)) : undefined, String(Math.min(i + 1, 6))));
            const [keys, functions, ...columns] = await Promise.all([clause == "on" && joined ? conditionItems(home, joined, tables, dbType) : [], functionsOf(home).catch((): Node[] => []), ...inOrder]);
            const names = many ? tables.filter(ref => nameOf(ref)).map(ref => item(nameOf(ref), CompletionItemKind.Struct, name(nameOf(ref)), "7")) : [];
            const all = columns.flat(), list = all.map(({ insertText }) => insertText).join(", ");
            if (isWord(place.previous, "select", "distinct") && all.length > 1) all.push(item("All columns", CompletionItemKind.Snippet, list, "7", { detail: list.slice(0, 300) }));
            const own = isWord(place.previous, "by") || clause == "columns" ? scope.aliases.map(alias => item(alias, CompletionItemKind.Variable, name(alias), "0" + alias)) : [];
            const taken = new Set(all.map(filterOf)); // a column in the select list is called like itself
            return [...keys, ...own.filter(({ label }) => !taken.has(label as string)), ...all, ...names, ...functions.map(node => item(node.label, CompletionItemKind.Function, `${name(node.label)}(`, `7${node.label}`))];
        }
        case "ddl": {
            if (place.previous == first || isWord(first, "create")) return [];
            return [...tableItems(await tablesOf(home)), ...schemaItems(await schemasOf(home))];
        }
        case "call": return (await proceduresOf(home)).map(node => item(node.label, CompletionItemKind.Method, name(node.label), `1${node.label}`));
    }
    return [];
}

const isTable = (ref: TableRef, table: string, schema: string | undefined, home: Node) => ref.columns === undefined && ref.path.at(-1)?.toLowerCase() == table.toLowerCase() && (ref.path.at(-2) ?? home.label).toLowerCase() == (schema ?? home.label).toLowerCase();
const conditionOf = (left: string, columns: string[], right: string, others: string[], dbType: string) => columns.map((column, i) => `${left}.${nameFor(column, dbType)} = ${right}.${nameFor(others[i], dbType)}`).join(" AND ");

/** Whole joins, for the tables that have something to do with those in the query. */
async function joinItems(home: Node, tables: TableRef[], dbType: string): Promise<CompletionItem[]> {
    const relations = await relationsOf(home), items: CompletionItem[] = [], taken = new Set(tables.map(ref => nameOf(ref).toLowerCase()));
    for (const ref of tables) {
        const add = (schema: string | undefined, table: string, columns: string[], others: string[]) => {
            const path = [schema, table].filter((part): part is string => !!part).map(part => nameFor(part, dbType)).join("."), short = shortFor(table, taken);
            const alias = ref.alias || taken.has(table.toLowerCase()) ? short : "", text = `${path}${alias && ` ${alias}`} ON ${conditionOf(alias || nameFor(table, dbType), columns, nameFor(nameOf(ref), dbType), others, dbType)}`;
            items.push(item(text, CompletionItemKind.Reference, text, `0${table}`, { filterText: `${table} ${text}`, detail: "Join along the foreign key" }));
        };
        for (const { table, columns, toSchema, toTable, toColumns } of relations) {
            if (isTable(ref, table, undefined, home)) add(toSchema, toTable, toColumns, columns);
            if (isTable(ref, toTable, toSchema, home) && !(table == toTable && !toSchema)) add(undefined, table, columns, toColumns);
        }
    }
    return items;
}

/** What two tables have in common, once both are in the query. */
async function conditionItems(home: Node, joined: TableRef, tables: TableRef[], dbType: string): Promise<CompletionItem[]> {
    const name = (ref: TableRef) => nameFor(nameOf(ref), dbType);
    return (await relationsOf(home)).flatMap(({ table, columns, toSchema, toTable, toColumns }: Relation) => tables.filter(ref => ref != joined && nameOf(ref) != nameOf(joined)).flatMap(ref => [
        ...isTable(joined, table, undefined, home) && isTable(ref, toTable, toSchema, home) ? [conditionOf(name(joined), columns, name(ref), toColumns, dbType)] : [],
        ...isTable(ref, table, undefined, home) && isTable(joined, toTable, toSchema, home) ? [conditionOf(name(ref), columns, name(joined), toColumns, dbType)] : [],
    ])).map(text => item(text, CompletionItemKind.Reference, text, "0", { detail: "The foreign key" }));
}

/** `order_item` is oi, and oi2 when there is one already. */
export function shortFor(table: string, taken: Set<string>): string {
    const letters = table.split(/[^A-Za-z0-9]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean).map(part => part[0].toLowerCase()).join("") || "t";
    let name = letters;
    for (let i = 2; taken.has(name) || /^(as|in|is|on|or|by|to|if|do|of|no|go)$/.test(name); i++) name = letters + i;
    return name;
}
