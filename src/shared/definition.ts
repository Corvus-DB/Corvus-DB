import { DatabaseType, serverOf } from "./servers";
import { quoteText } from "./sql";
import { statementTokens } from "./statements";
import { isName, isSymbol, isWord, plainName, type Token } from "./tokens";

/**
 * What a table is made of, read from the statement that creates it, and the statements that turn one definition into another.
 * `was` is the name something has on the server. What was added since has none.
 */
export interface ColumnDef {
    was?: string; name: string; type: string; nullable: boolean;
    charset?: string; collation?: string;
    /** An expression, as in DEFAULT 'x'. */
    default?: string;
    /** SQL Server: a default is a constraint of its own. */
    defaultName?: string;
    /** Fills itself with numbers. */
    auto?: boolean;
    /** The expression of a computed column, and whether it is VIRTUAL, STORED or PERSISTED. */
    generated?: string; kept?: string;
    onUpdate?: string; comment?: string;
    /** What is not known here. It stays as it is. */
    rest?: string;
}
export interface IndexColumn { /** A column, or an expression. */ name: string; expression?: boolean; /** `DESC`, or `(10)` for the first characters. */ more?: string }
export interface IndexDef { was?: string; name: string; /** UNIQUE, FULLTEXT, CLUSTERED... */ kind: string; columns: IndexColumn[]; method?: string; rest?: string; /** Made by a UNIQUE constraint. */ constraint?: boolean }
export interface KeyDef { was?: string; name: string; columns: string[]; schema?: string; table: string; toColumns: string[]; onDelete?: string; onUpdate?: string; rest?: string }
export interface CheckDef { was?: string; name: string; expression: string; rest?: string }
export interface Definition {
    schema?: string; name: string; comment?: string;
    columns: ColumnDef[]; primary: { name?: string; columns: string[]; rest?: string };
    indexes: IndexDef[]; keys: KeyDef[]; checks: CheckDef[];
    /** What follows the last bracket. */
    options?: string;
}

/** What can be changed about a table that exists. */
export interface Abilities { /** Columns can be added, dropped and renamed. */ columns: boolean; /** ...and their type, default and the rest changed. */ alter: boolean; order: boolean; indexes: boolean; constraints: boolean; comments: boolean; /** Numbers can be switched on for a column that exists. */ auto: boolean }
export function abilitiesOf(dbType: string): Abilities {
    const { family } = serverOf(dbType), all = family == "mysql" || family == "postgres" || family == "mssql" || dbType == DatabaseType.SQLITE;
    return { columns: true, alter: all, order: family == "mysql" || dbType == DatabaseType.SQLITE, indexes: all || family == "sqlite" || ([DatabaseType.ORACLE, DatabaseType.DUCKDB, DatabaseType.CASSANDRA] as string[]).includes(dbType), constraints: all, comments: all && family != "sqlite", auto: all && family != "mssql" };
}
/** The types that are offered. Any other can be typed. */
export function typesOf(dbType: string): string[] {
    const { family } = serverOf(dbType);
    return (family == "mysql" ? "int|bigint|smallint|tinyint(1)|decimal(10,2)|double|float|varchar(255)|char(36)|text|mediumtext|longtext|json|enum('a','b')|date|datetime|timestamp|time|year|blob|longblob|binary(16)|bit(1)|int unsigned|bigint unsigned"
        : family == "postgres" ? "integer|bigint|smallint|numeric(10,2)|real|double precision|boolean|text|character varying(255)|character(10)|uuid|jsonb|json|date|timestamp with time zone|timestamp without time zone|time without time zone|interval|bytea|inet|text[]|integer[]"
        : family == "mssql" ? "int|bigint|smallint|tinyint|bit|decimal(10,2)|money|float|real|nvarchar(255)|nvarchar(max)|varchar(255)|varchar(max)|char(10)|uniqueidentifier|date|datetime2|datetime|datetimeoffset|time|varbinary(max)|xml"
        : family == "sqlite" ? "INTEGER|TEXT|REAL|NUMERIC|BLOB|VARCHAR(255)|BOOLEAN|DATE|DATETIME" : "INTEGER|BIGINT|DECIMAL(10,2)|DOUBLE|VARCHAR(255)|BOOLEAN|DATE|TIMESTAMP").split("|");
}

// reading

const ATTRIBUTES = ["constraint", "not", "null", "default", "primary", "unique", "check", "references", "collate", "charset", "generated", "as", "auto_increment", "autoincrement", "identity", "comment", "on", "invisible", "visible", "column_format", "storage", "srid", "sparse", "rowguidcol", "deferrable", "initially"];

/** A list of tokens that is read from the front. */
class Reader {
    at = 0;
    constructor(readonly sql: string, readonly tokens: Token[]) { }
    get next() { return this.tokens[this.at]; }
    get done() { return this.at >= this.tokens.length; }
    take() { return this.tokens[this.at++]; }
    word(...words: string[]) { return isWord(this.next, ...words) ? this.take().text.toUpperCase() : undefined; }
    text(from = this.at, to = this.tokens.length) { const last = this.tokens[to - 1]; return to > from ? this.sql.slice(this.tokens[from].at, last.at + last.text.length) : ""; }
    rest() { const text = this.text(); this.at = this.tokens.length; return text || undefined; }
    /** What is between the brackets that open here. */
    brackets(): Reader {
        const from = ++this.at;
        for (let depth = 1; !this.done; this.at++) {
            if (isSymbol(this.next, "(")) depth++;
            if (isSymbol(this.next, ")") && !--depth) break;
        }
        return new Reader(this.sql, this.tokens.slice(from, this.at++));
    }
    parts(): Reader[] {
        const parts: Token[][] = [[]];
        let depth = 0;
        for (const token of this.tokens.slice(this.at)) {
            if (isSymbol(token, "(")) depth++;
            if (isSymbol(token, ")")) depth--;
            if (!depth && isSymbol(token, ",")) parts.push([]); else parts.at(-1)!.push(token);
        }
        return parts.filter(part => part.length).map(part => new Reader(this.sql, part));
    }
    path(): string[] {
        const path = [plainName(this.take())];
        while (isSymbol(this.next, ".")) { this.at++; path.push(plainName(this.take())); }
        return path;
    }
    /** A value: one word at least, with what belongs to it. */
    value(): string {
        const from = this.at;
        do { if (isSymbol(this.next, "(")) this.brackets(); else this.at++; } while (!this.done && !isAttribute(this));
        return this.text(from, this.at);
    }
}
const isAttribute = ({ next, tokens, at }: Reader) => isWord(next, ...ATTRIBUTES) || isWord(next, "character") && isWord(tokens[at + 1], "set");
const nameList = (reader: Reader) => reader.brackets().parts().map(part => plainName(part.next));
const indexList = (reader: Reader): IndexColumn[] => reader.brackets().parts().map(part => {
    const [first, second] = part.tokens, expression = !isName(first) || isSymbol(second, "(") && !/^\d+$/.test(part.tokens[2]?.text ?? "") || isSymbol(second, ".", "::");
    if (expression) return { name: part.text(), expression };
    part.at++;
    const more = part.rest();
    return { name: plainName(first), ...more && !/^asc$/i.test(more) && { more: more.replace(/\s+asc$/i, "") } };
});
const unquote = (text: string, slashes: boolean) => {
    const inner = text.replace(/^[nN]?'|'$/g, "").replaceAll("''", "'");
    return slashes ? inner.replace(/\\(.)/gs, (_, sign: string) => ({ n: "\n", t: "\t", r: "\r", 0: "\0" } as Record<string, string>)[sign] ?? sign) : inner;
};

function readReference(part: Reader, columns: string[], name: string): KeyDef {
    const path = part.path(), key: KeyDef = { name, columns, table: path.at(-1)!, toColumns: isSymbol(part.next, "(") ? nameList(part) : [] };
    if (path.length > 1) key.schema = path.at(-2);
    const rest: string[] = [];
    while (!part.done && !(isAttribute(part) && !isWord(part.next, "on", "not", "deferrable", "initially"))) {
        if (part.word("on")) {
            const event = part.word("delete", "update"), action = part.word("no", "set") ?? "";
            const rule = [action, part.take()?.text.toUpperCase()].filter(Boolean).join(" ");
            if (rule != "NO ACTION") key[event == "DELETE" ? "onDelete" : "onUpdate"] = rule;
        } else if (isWord(part.next, "not") && isWord(part.tokens[part.at + 1], "null")) break;
        else rest.push(part.take().text);
    }
    if (rest.length) key.rest = rest.join(" ");
    return key;
}

/** Reads a CREATE TABLE and the CREATE INDEX statements after it. */
export function readDefinition(sql: string, dbType: string): Definition {
    const { family } = serverOf(dbType), mysql = family == "mysql";
    if (mysql) sql = sql.replace(/\/\*[!M]!?\d*\s?([^]*?)\s?\*\//g, "$1"); // what only newer versions read
    const table: Definition = { name: "", columns: [], primary: { columns: [] }, indexes: [], keys: [], checks: [] };
    for (const tokens of statementTokens(sql, dbType)) {
        const reader = new Reader(sql, tokens);
        if (!reader.word("create")) continue;
        const kinds: string[] = [];
        while (!reader.done && !isWord(reader.next, "table", "index")) kinds.push(reader.take().text.toUpperCase());
        const what = reader.word("table", "index");
        if (reader.word("if")) reader.at += 2;
        reader.word("concurrently");
        if (what == "TABLE" && !table.name) readTable(reader, table, family);
        else if (what == "INDEX") {
            const name = reader.path().at(-1)!;
            reader.word("on");
            reader.word("only");
            reader.path();
            const method = reader.word("using") && reader.take().text;
            table.indexes.push(clean({ was: name, name, kind: kinds.filter(kind => kind != "NONCLUSTERED").join(" "), columns: indexList(reader), method: method == "btree" ? undefined : method, rest: reader.rest() }));
        }
    }
    if (!table.name) throw new Error("The definition of this table could not be read.");
    for (const [i, part] of [...table.keys, ...table.checks, ...table.indexes].entries()) part.was ??= part.name || `#${i}`; // SQLite has constraints without a name
    return table;
}

function readTable(reader: Reader, table: Definition, family: string) {
    const mysql = family == "mysql", path = reader.path();
    table.name = path.at(-1)!;
    if (path.length > 1) table.schema = path.at(-2);
    if (!isSymbol(reader.next, "(")) return;
    for (const part of reader.brackets().parts()) {
        const name = part.word("constraint") ? plainName(part.take()) : "";
        const kind = !name && !mysql && isWord(part.next, "key", "index", "fulltext", "spatial") ? undefined : part.word("primary", "unique", "foreign", "check", "key", "index", "fulltext", "spatial");
        if (!kind) { table.columns.push(readColumn(part, table, family)); continue; }
        if (kind == "CHECK") { table.checks.push(clean({ name, expression: part.brackets().text(0), rest: part.rest() })); continue; }
        const spelled = part.word("key", "index");
        if (kind == "PRIMARY") {
            part.word("clustered", "nonclustered");
            table.primary = clean({ name: name || undefined, columns: indexList(part).map(column => column.name), rest: part.rest() });
            continue;
        }
        const own = !isSymbol(part.next, "(") && !isWord(part.next, "clustered", "nonclustered") ? plainName(part.take()) : name;
        if (kind == "FOREIGN") {
            const columns = nameList(part);
            part.word("references");
            table.keys.push(readReference(part, columns, name || own));
            continue;
        }
        const clustered = part.word("clustered", "nonclustered") == "CLUSTERED";
        table.indexes.push(clean({ name: own, kind: [["KEY", "INDEX"].includes(kind) ? "" : kind, clustered && "CLUSTERED"].filter(Boolean).join(" "), columns: indexList(part), rest: part.rest(), constraint: !mysql && kind == "UNIQUE" && !spelled || undefined }));
    }
    table.options = reader.rest();
    const comment = mysql && /\bCOMMENT\s*=\s*('(?:[^'\\]|\\.|'')*')/i.exec(table.options ?? "")?.[1];
    if (comment) table.comment = unquote(comment, true);
}

function readColumn(part: Reader, table: Definition, family: string): ColumnDef {
    const mysql = family == "mysql", name = plainName(part.take()), column: ColumnDef = { was: name, name, type: "", nullable: true }, rest: string[] = [];
    if (!part.done && !isAttribute(part)) column.type = part.value();
    let constraint = "";
    while (!part.done) {
        if (part.word("constraint")) { constraint = plainName(part.take()); continue; }
        if (part.word("not")) { if (part.word("null")) column.nullable = false; else rest.push("NOT", part.take()?.text ?? ""); }
        else if (part.word("null")) column.nullable = true;
        else if (part.word("default")) { column.default = part.value(); if (constraint) column.defaultName = constraint; }
        else if (part.word("collate")) column.collation = plainName(part.take());
        else if (part.word("character", "charset")) { part.word("set"); column.charset = plainName(part.take()); }
        else if (part.word("comment")) column.comment = unquote(part.take().text, mysql);
        else if (part.word("auto_increment", "autoincrement")) column.auto = true;
        else if (part.word("identity")) { column.auto = true; if (isSymbol(part.next, "(")) part.brackets(); }
        else if (part.word("on")) { if (part.word("update")) column.onUpdate = part.value(); else rest.push("ON"); }
        else if (isWord(part.next, "generated", "as")) {
            while (part.word("generated", "always", "by", "default", "as"));
            if (part.word("identity")) { column.auto = true; if (isSymbol(part.next, "(")) part.brackets(); }
            else if (isSymbol(part.next, "(")) { column.generated = part.brackets().text(0); column.kept = part.word("virtual", "stored", "persisted"); }
        } else if (part.word("primary")) {
            part.word("key"); part.word("clustered", "nonclustered", "asc", "desc");
            table.primary = clean({ name: constraint || undefined, columns: [name] });
        } else if (part.word("unique")) { part.word("key"); table.indexes.push({ name: constraint, kind: "UNIQUE", columns: [{ name }], constraint: true }); }
        else if (!mysql && part.word("check")) table.checks.push({ name: constraint, expression: part.brackets().text(0) });
        else if (part.word("references")) table.keys.push(readReference(part, [name], constraint));
        else { const from = part.at; part.at++; if (isSymbol(part.next, "(")) part.brackets(); rest.push(part.text(from, part.at)); continue; }
        constraint = "";
    }
    if (/^null$/i.test(column.default ?? "")) delete column.default;
    if (rest.length) column.rest = rest.join(" ");
    return column;
}
/** Without what is not set. */
const clean = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;

// editing

/** Drops a column, and it from whatever uses it. */
export function withoutColumn(table: Definition, name: string): Definition {
    return {
        ...table, columns: table.columns.filter(column => column.name != name), primary: { ...table.primary, columns: table.primary.columns.filter(column => column != name) },
        indexes: table.indexes.flatMap(index => { const columns = index.columns.filter(column => column.expression || column.name != name); return columns.length ? [columns.length == index.columns.length ? index : { ...index, columns }] : []; }),
        keys: table.keys.filter(({ columns }) => !columns.includes(name)),
    };
}
/** Renames a column wherever it is used. */
export function withColumnName(table: Definition, at: number, name: string): Definition {
    const old = table.columns[at].name, to = (other: string) => other == old && old ? name : other;
    return {
        ...table, columns: table.columns.map((column, i) => i == at ? { ...column, name } : column), primary: { ...table.primary, columns: table.primary.columns.map(to) },
        indexes: table.indexes.map(index => ({ ...index, columns: index.columns.map(column => column.expression ? column : { ...column, name: to(column.name) }) })),
        keys: table.keys.map(key => ({ ...key, columns: key.columns.map(to), ...key.table == table.name && !key.schema && { toColumns: key.toColumns.map(to) } })),
    };
}

/** What somebody typed as a default, as an expression: `new` becomes 'new', `uuid()` becomes (uuid()) where that is needed. */
export function asDefault(text: string, dbType: string): string | undefined {
    const value = text.trim(), { family } = serverOf(dbType);
    if (!value || /^null$/i.test(value)) return undefined;
    if (/^([nNbBxX]?'.*'|".*"|\(.*\)|[-+]?\d[\d.]*(e[-+]?\d+)?|0x[\da-f]+|true|false|current_\w+(\(\d*\))?|(now|localtime|localtimestamp|sysdate)(\(\d*\))?)$/is.test(value) || /::[\w\s."[\]()]+$/.test(value)) return value;
    if (/^[\w.]+\(.*\)$/s.test(value)) return family == "mysql" || family == "sqlite" ? `(${value})` : value;
    return quoteText(value, dbType);
}

// writing

const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) == JSON.stringify(sorted(b));
const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted) : value && typeof value == "object" ? Object.fromEntries(Object.entries(value).filter(([key, item]) => key != "was" && item != null && item !== "" && item !== false).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => [key, sorted(item)])) : value;

/** How many things are different, for the button that saves them. */
export function countChanges(before: Definition, after: Definition): number {
    const lists = [[before.columns, after.columns], [before.indexes, after.indexes], [before.keys, after.keys], [before.checks, after.checks]] as [{ was?: string }[], { was?: string }[]][];
    const order = after.columns.flatMap(({ was }) => was ?? []), moved = !same(order, before.columns.flatMap(({ was }) => was != null && order.includes(was) ? was : []));
    return lists.reduce((sum, [old, now]) => sum + old.filter(({ was }) => !now.some(item => item.was == was)).length + now.filter(item => item.was == null || !same(item, old.find(({ was }) => was == item.was))).length, 0)
        + +moved + +!same(before.primary.columns.map(name => before.columns.find(column => column.name == name)?.was), after.primary.columns.map(name => { const column = after.columns.find(column => column.name == name); return column && (column.was ?? `new ${name}`); })) + +(before.name != after.name) + +((before.comment ?? "") != (after.comment ?? ""));
}

/** What one kind of server calls things. */
function writer(dbType: string) {
    const { family } = serverOf(dbType), mysql = family == "mysql";
    const { quote = "" } = serverOf(dbType), close = quote == "[" ? "]" : quote, id = (name: string) => quote + (close ? name.replaceAll(close, close + close) : name) + close;
    const text = (value: string) => quoteText(value, dbType);
    const list = (names: string[]) => `(${names.map(id).join(", ")})`;
    const indexed = (columns: IndexColumn[]) => `(${columns.map(({ name, expression, more }) => (expression ? name : id(name)) + (more ? more[0] == "(" ? more : ` ${more}` : "")).join(", ")})`;
    const join = (...parts: (string | false | undefined | null)[]) => parts.filter(Boolean).join(" ");
    const named = (name: string | undefined, rest: string) => name ? `CONSTRAINT ${id(name)} ${rest}` : rest;
    return {
        family, id, text, list, indexed, join, named,
        table: ({ schema, name }: Definition) => [schema, name].filter(Boolean).map(part => id(part!)).join("."),
        column: ({ name, type, charset, collation, generated, kept, nullable, default: value, auto, onUpdate, comment, rest }: ColumnDef, numbers = "") => join(id(name), type, charset && `CHARACTER SET ${charset}`, collation && `COLLATE ${family == "postgres" ? id(collation) : collation}`,
            generated && (family == "mssql" ? `AS (${generated})` : `GENERATED ALWAYS AS (${generated})`), generated && kept, !(family == "mssql" && generated) && (nullable ? mysql && !generated && "NULL" : "NOT NULL"), value && `DEFAULT ${value}`, onUpdate && `ON UPDATE ${onUpdate}`,
            auto && (mysql ? "AUTO_INCREMENT" : family == "mssql" ? "IDENTITY(1,1)" : family == "postgres" ? "GENERATED BY DEFAULT AS IDENTITY" : numbers), mysql && comment && `COMMENT ${text(comment)}`, rest),
        primary: ({ name, columns, rest }: Definition["primary"]) => named(name, join("PRIMARY KEY", list(columns), rest)),
        key: ({ name, columns, schema, table, toColumns, onDelete, onUpdate, rest }: KeyDef) => named(name, join("FOREIGN KEY", list(columns), "REFERENCES", [schema, table].filter(Boolean).map(part => id(part!)).join("."), toColumns.length > 0 && list(toColumns), onDelete && `ON DELETE ${onDelete}`, onUpdate && `ON UPDATE ${onUpdate}`, rest)),
        check: ({ name, expression, rest }: CheckDef) => named(name, join(`CHECK (${expression})`, rest)),
        index: (table: string, { name, kind, columns, method, rest }: IndexDef) => join("CREATE", kind, "INDEX", id(name), "ON", table, family == "postgres" && method && `USING ${method}`, indexed(columns), rest),
    };
}

function problemOf({ name, columns, primary, indexes, keys, checks }: Definition): string | undefined {
    if (!name.trim()) return "The table needs a name.";
    if (!columns.length) return "A table needs at least one column.";
    const seen = new Set<string>();
    for (const column of columns) {
        if (!column.name.trim()) return "Every column needs a name.";
        if (seen.has(column.name.toLowerCase())) return `There are two columns called ${column.name}.`;
        seen.add(column.name.toLowerCase());
    }
    const lost = primary.columns.find(column => !columns.some(({ name: other }) => other == column));
    if (lost) return `The primary key has a column ${lost} that is not there.`;
    for (const index of indexes) if (!index.name && !index.was || !index.columns.length) return `The index ${index.name || "that was added"} needs a name and a column.`;
    for (const key of keys) if (!key.columns.length || !key.table || key.toColumns.length != key.columns.length && !(key.was && !key.toColumns.length)) return `The foreign key ${key.name || "that was added"} needs a table, and a column of it for each of its own.`;
    if (checks.some(({ expression }) => !expression.trim())) return "A check needs a condition.";
}

interface Extra {
    /** SQLite: the triggers of the table, which go away with it. */
    triggers?: string[];
    /** How the server adds a column, with [column] and [type] in it. */
    addColumn?: string;
}

/** The statements that make the table look like `after`. None when nothing was changed. */
export function changesOf(before: Definition, after: Definition, dbType: string, { triggers = [], addColumn }: Extra = {}): string[] {
    const problem = problemOf(after);
    if (problem) throw new Error(problem);
    const write = writer(dbType), { family, id, text, join } = write, table = write.table(before);
    const kept = new Map(after.columns.filter(({ was }) => was != null).map(column => [column.was!, column])), now = (name: string) => kept.get(name)?.name ?? name;
    const renames = before.columns.flatMap(({ name }) => kept.has(name) && now(name) != name ? [{ from: name, to: now(name) }] : []);
    const dropped = before.columns.filter(({ name }) => !kept.has(name)), added = after.columns.filter(({ was }) => was == null);
    // the server renames a column in its own indexes and keys
    const renamed = { ...before, columns: before.columns.map(column => ({ ...column, name: now(column.name) })), primary: { ...before.primary, columns: before.primary.columns.map(now) }, indexes: before.indexes.map(index => ({ ...index, columns: index.columns.map(column => column.expression ? column : { ...column, name: now(column.name) }) })), keys: before.keys.map(key => ({ ...key, columns: key.columns.map(now), toColumns: key.table == before.name && !key.schema ? key.toColumns.map(now) : key.toColumns })) };
    const compare = <T extends { was?: string }>(old: T[], next: T[]) => ({ gone: old.filter(item => !next.some(other => other.was == item.was && same(item, other))), fresh: next.filter(item => !old.some(other => item.was != null && other.was == item.was && same(item, other))) });
    const indexes = compare(renamed.indexes, after.indexes), keys = compare(renamed.keys, after.keys), checks = compare(before.checks, after.checks);
    let primary = !same(renamed.primary, after.primary);
    const altered = after.columns.flatMap(column => { const old = renamed.columns.find(({ was }) => column.was != null && was == column.was); return old && !same(old, column) ? [{ old, column }] : []; });
    if (family == "mssql") { // it does not change a column that an index or a check uses: those go away before, and come back after
        const size = (type: string) => /^(n?varchar|varbinary)\((\d+)\)$/i.exec(type), widened = (old: ColumnDef, column: ColumnDef) => { const [, name, from] = size(old.type) ?? [], [, same, to] = size(column.type) ?? []; return !!name && name == same && +to >= +from && column.nullable == old.nullable && column.collation == old.collation; };
        const retyped = altered.filter(({ old, column }) => column.type != old.type || column.nullable != old.nullable || column.collation != old.collation), names = retyped.filter(({ old, column }) => !widened(old, column)).map(({ column }) => column.name), uses = (columns: string[]) => columns.some(name => names.includes(name));
        for (const index of after.indexes) if (!indexes.fresh.includes(index) && uses(index.columns.map(({ name }) => name))) { indexes.gone.push(before.indexes.find(({ was }) => was == index.was)!); indexes.fresh.push(index); }
        for (const check of after.checks) if (!checks.fresh.includes(check) && names.some(name => mentions(name, [check.expression]))) { checks.gone.push(before.checks.find(({ was }) => was == check.was)!); checks.fresh.push(check); }
        primary ||= retyped.some(({ column }) => after.primary.columns.includes(column.name)); // also when it only gets wider
    }
    const isRenamed = after.name != before.name, newTable = write.table({ ...before, name: after.name });

    if (family == "mysql") {
        const first = keys.gone.map(key => `DROP FOREIGN KEY ${id(key.name)}`), order = before.columns.filter(({ name }) => kept.has(name)).map(({ name }) => now(name));
        const clauses = [
            ...checks.gone.map(({ name }) => `DROP CONSTRAINT ${id(name)}`), ...indexes.gone.map(({ name }) => `DROP INDEX ${id(name)}`),
            ...primary && before.primary.columns.length ? ["DROP PRIMARY KEY"] : [], ...dropped.map(({ name }) => `DROP COLUMN ${id(name)}`),
            ...after.columns.flatMap((column, i) => {
                const place = i ? `AFTER ${id(after.columns[i - 1].name)}` : "FIRST", moved = order[i] != column.name;
                if (column.was == null) { const last = i >= order.length; order.splice(i, 0, column.name); return [join("ADD COLUMN", write.column(column), !last && place)]; }
                if (moved) { order.splice(order.indexOf(column.name), 1); order.splice(i, 0, column.name); }
                const changed = column.name != column.was || altered.some(other => other.column == column);
                return changed || moved ? [join("CHANGE COLUMN", id(column.was), write.column(column), moved && place)] : [];
            }),
            ...primary && after.primary.columns.length ? [`ADD PRIMARY KEY ${write.list(after.primary.columns)}`] : [],
            ...indexes.fresh.map(({ name, kind, columns, rest }) => join("ADD", kind, "INDEX", id(name), write.indexed(columns), rest)),
            ...checks.fresh.map(check => `ADD ${write.check(check)}`), ...keys.fresh.map(key => `ADD ${write.key(key)}`),
            ...(after.comment ?? "") != (before.comment ?? "") ? [`COMMENT = ${text(after.comment ?? "")}`] : [], ...isRenamed ? [`RENAME TO ${newTable}`] : [],
        ];
        // in one statement it is all or nothing. A foreign key cannot be dropped and added in the same one
        return [first, clauses].filter(part => part.length).map(part => `ALTER TABLE ${table}\n  ${part.join(",\n  ")}`);
    }

    const alter = (change: string) => `ALTER TABLE ${table} ${change}`, drop = (name?: string) => alter(`DROP CONSTRAINT ${id(name ?? "")}`);
    const last = [...primary && after.primary.columns.length ? [alter(`ADD ${write.primary(after.primary)}`)] : [], ...indexes.fresh.map(index => index.constraint ? alter(`ADD ${write.named(index.name, join("UNIQUE", index.kind.replace("UNIQUE", "").trim(), write.indexed(index.columns), index.rest))}`) : write.index(table, index)),
        ...checks.fresh.map(check => alter(`ADD ${write.check(check)}`)), ...keys.fresh.map(key => alter(`ADD ${write.key(key)}`))];

    if (family == "postgres") {
        const schema = before.schema ? `${id(before.schema)}.` : "";
        return [
            ...[...keys.gone, ...checks.gone].map(({ name }) => drop(name)), ...indexes.gone.map(({ name, constraint }) => constraint ? drop(name) : `DROP INDEX ${schema}${id(name)}`), ...primary && before.primary.columns.length ? [drop(before.primary.name)] : [],
            ...dropped.map(({ name }) => alter(`DROP COLUMN ${id(name)}`)), ...renames.map(({ from, to }) => alter(`RENAME COLUMN ${id(from)} TO ${id(to)}`)),
            ...altered.flatMap(({ old, column }) => {
                const change = (what: string) => alter(`ALTER COLUMN ${id(column.name)} ${what}`), retyped = column.type != old.type || column.collation != old.collation;
                return [
                    ...old.auto && !column.auto ? [change("DROP IDENTITY")] : [], ...old.default && (retyped || !column.default) ? [change("DROP DEFAULT")] : [], // the default may not fit the new type
                    ...retyped ? [change(join("TYPE", column.type, column.collation && `COLLATE ${id(column.collation)}`, `USING ${id(column.name)}::${column.type}`))] : [],
                    ...column.default && (retyped || column.default != old.default) ? [change(`SET DEFAULT ${column.default}`)] : [], ...column.nullable != old.nullable ? [change(column.nullable ? "DROP NOT NULL" : "SET NOT NULL")] : [],
                    ...column.auto && !old.auto ? [change("ADD GENERATED BY DEFAULT AS IDENTITY")] : [],
                ];
            }),
            ...added.map(column => alter(`ADD COLUMN ${write.column(column)}`)), ...last,
            ...after.columns.flatMap(column => { const old = before.columns.find(({ name }) => name == column.was)?.comment ?? ""; return (column.comment ?? "") != old ? [`COMMENT ON COLUMN ${table}.${id(column.name)} IS ${column.comment ? text(column.comment) : "NULL"}`] : []; }),
            ...(after.comment ?? "") != (before.comment ?? "") ? [`COMMENT ON TABLE ${table} IS ${after.comment ? text(after.comment) : "NULL"}`] : [], ...isRenamed ? [alter(`RENAME TO ${id(after.name)}`)] : [],
        ];
    }

    if (family == "mssql") {
        const n = (value: string) => `N'${value.replaceAll("'", "''")}'`, inside = (name: string) => `[${name.replaceAll("]", "]]")}]`, path = [before.schema, before.name].filter(Boolean).map(name => inside(name!)).join(".");
        const describe = (old = "", next = "", column?: string) => old == next ? [] : [`EXEC sys.${!next ? "sp_dropextendedproperty" : old ? "sp_updateextendedproperty" : "sp_addextendedproperty"} @name = N'MS_Description', ${next ? `@value = ${n(next)}, ` : ""}@level0type = N'SCHEMA', @level0name = ${n(before.schema ?? "dbo")}, @level1type = N'TABLE', @level1name = ${n(before.name)}${column ? `, @level2type = N'COLUMN', @level2name = ${n(column)}` : ""}`];
        return [
            ...[...keys.gone, ...checks.gone].map(({ name }) => drop(name)), ...indexes.gone.map(({ name, constraint }) => constraint ? drop(name) : `DROP INDEX ${id(name)} ON ${table}`), ...primary && before.primary.columns.length ? [drop(before.primary.name)] : [],
            ...dropped.flatMap(({ name, default: value, defaultName }) => [...value && defaultName ? [drop(defaultName)] : [], alter(`DROP COLUMN ${id(name)}`)]), ...renames.map(({ from, to }) => `EXEC sp_rename ${n(`${path}.${inside(from)}`)}, ${n(to)}, 'COLUMN'`),
            ...altered.flatMap(({ old, column }) => {
                const retyped = column.type != old.type || column.nullable != old.nullable || column.collation != old.collation, again = retyped || column.default != old.default;
                if (column.auto != old.auto) throw new Error("SQL Server cannot switch the numbering of a column on or off. Add a new column for it.");
                return [...old.default && old.defaultName && again ? [drop(old.defaultName)] : [], ...retyped ? [alter(join("ALTER COLUMN", id(column.name), column.type, column.collation && `COLLATE ${column.collation}`, column.nullable ? "NULL" : "NOT NULL"))] : [],
                    ...column.default && again ? [alter(`ADD ${write.named(old.defaultName, `DEFAULT ${column.default}`)} FOR ${id(column.name)}`)] : []];
            }),
            ...added.map(column => alter(`ADD ${write.column(column)}`)), ...last,
            ...after.columns.flatMap(column => describe(before.columns.find(({ name }) => name == column.was)?.comment, column.comment, column.name)), ...describe(before.comment, after.comment), ...isRenamed ? [`EXEC sp_rename ${n(path)}, ${n(after.name)}`] : [],
        ];
    }

    // servers that can only do the usual, and SQLite for what it can
    const order = [...before.columns.filter(({ name }) => kept.has(name)).map(({ name }) => now(name)), ...added.map(({ name }) => name)], isMoved = after.columns.some(({ name }, i) => name != order[i]);
    const used = (name: string) => before.primary.columns.includes(name) || before.indexes.some(({ constraint, columns }) => constraint && columns.some(column => column.name == name)) || before.keys.some(({ columns }) => columns.includes(name)) || mentions(name, before.checks.map(({ expression }) => expression)) || mentions(name, before.columns.map(({ generated }) => generated));
    const plain = !altered.length && !isMoved && !primary && !keys.gone.length && !keys.fresh.length && !checks.gone.length && !checks.fresh.length && ![...indexes.gone, ...indexes.fresh].some(({ constraint }) => constraint);
    const add = (column: ColumnDef) => addColumn ? addColumn.replace("[column]", id(column.name)).replace("[type]", join(column.type, column.default && `DEFAULT ${column.default}`, !column.nullable && "NOT NULL")).replace(/\s*;\s*$/, "") : alter(`ADD COLUMN ${write.column(column)}`);
    const word = dbType == DatabaseType.CASSANDRA ? "" : "COLUMN ";
    const simple = () => [...indexes.gone.map(({ name }) => `DROP INDEX ${id(name)}`), ...dropped.map(({ name }) => alter(`DROP ${word}${id(name)}`)), ...renames.map(({ from, to }) => alter(`RENAME ${word}${id(from)} TO ${id(to)}`)), ...added.map(add), ...indexes.fresh.map(index => write.index(table, index)), ...isRenamed ? [dbType == DatabaseType.CLICKHOUSE ? `RENAME TABLE ${table} TO ${newTable}` : alter(`RENAME TO ${id(after.name)}`)] : []];
    if (dbType != DatabaseType.SQLITE) {
        if (!plain) throw new Error(`${serverOf(dbType).label} can only add, drop and rename columns of a table that exists.`);
        return simple();
    }
    if (plain && !dropped.some(({ name }) => used(name)) && added.every(({ nullable, auto, kept: how, default: value }) => !auto && how != "STORED" && (value ? !/\(|^current_/i.test(value) : nullable))) return simple();

    // SQLite cannot change the rest of a table: a new one takes its place, https://www.sqlite.org/lang_altertable.html#otheralter
    const texts = [...triggers, ...after.checks.map(({ expression }) => expression), ...after.columns.map(({ generated }) => generated), ...after.indexes.flatMap(({ columns, rest }) => [rest, ...columns.map(({ expression, name }) => expression ? name : "")])];
    const stale = renames.find(({ from }) => mentions(from, texts)) ?? (isRenamed && mentions(before.name, triggers) ? { from: before.name } : undefined);
    if (stale) throw new Error(`Save the new name of ${stale.from} first, and then the other changes: something else in this table uses the name, and SQLite only changes it there when that is all there is to do.`);
    const made = { ...after, schema: undefined, name: `corvusDB_new_${after.name}` }, name = write.table(made), copied = after.columns.filter(({ was, generated }) => was != null && !generated);
    // what is alone in the key and counts by itself has to say so in its own line
    const counting = after.primary.columns.length == 1 ? after.columns.find(({ name: column, auto }) => auto && column == after.primary.columns[0]) : undefined;
    const lines = [...after.columns.map(column => write.column({ ...column, comment: undefined }, column == counting ? "PRIMARY KEY AUTOINCREMENT" : "")), ...after.primary.columns.length && !counting ? [write.primary(after.primary)] : [], ...after.indexes.filter(({ constraint }) => constraint).map(index => write.named(index.name, join("UNIQUE", write.indexed(index.columns), index.rest))), ...after.checks.map(write.check), ...after.keys.map(write.key)];
    return [
        "PRAGMA foreign_keys = OFF", "PRAGMA legacy_alter_table = ON",
        `CREATE TABLE ${name} (\n  ${lines.join(",\n  ")}\n)${after.options ? ` ${after.options}` : ""}`,
        ...copied.length ? [`INSERT INTO ${name} ${write.list(copied.map(column => column.name))} SELECT ${copied.map(({ was }) => id(was!)).join(", ")} FROM ${table}`] : [],
        `DROP TABLE ${table}`, `ALTER TABLE ${name} RENAME TO ${id(after.name)}`, ...after.indexes.filter(({ constraint }) => !constraint).map(index => write.index(id(after.name), index)), ...triggers,
    ];
}
const mentions = (name: string, texts: (string | undefined)[]) => texts.some(text => text && RegExp(`(^|[^\\w$])${name.replace(/[$()*+.?[\\\]^{|}]/g, "\\$&")}($|[^\\w$])`, "i").test(text));

/** The statements that make another table like this one. */
export function copyOf(source: Definition, name: string, dbType: string, withRows: boolean): string[] {
    const write = writer(dbType), { family, id, join } = write, from = write.table(source), target = { ...source, name }, to = write.table(target);
    const columns = source.columns.filter(({ generated }) => !generated), auto = columns.filter(({ auto }) => auto), list = columns.map(column => id(column.name)).join(", ");
    const insert = (more = "") => withRows ? [`INSERT INTO ${to} (${list}) ${more}SELECT ${list} FROM ${from}`] : [];
    if (family == "mysql") return [`CREATE TABLE ${to} LIKE ${from}`, ...insert()];
    if (family == "postgres") return [`CREATE TABLE ${to} (LIKE ${from} INCLUDING ${dbType == DatabaseType.REDSHIFT ? "DEFAULTS" : "ALL"})`, ...insert(auto.length ? "OVERRIDING SYSTEM VALUE " : ""),
        // the copy counts by itself, and goes on after the rows it was given
        ...withRows ? auto.map(column => `SELECT setval(pg_get_serial_sequence(${write.text(to)}, ${write.text(column.name)}), (SELECT max(${id(column.name)}) FROM ${to}))`) : []];
    if (family != "mssql" && family != "sqlite") return dbType == DatabaseType.CLICKHOUSE ? [`CREATE TABLE ${to} AS ${from}`, ...insert()] : [`CREATE TABLE ${to} AS SELECT * FROM ${from}${withRows ? "" : " WHERE 1 = 0"}`];

    // names of constraints are taken by the first table
    const counting = family == "sqlite" && source.primary.columns.length == 1 ? auto.find(column => column.name == source.primary.columns[0]) : undefined, own = <T extends { schema?: string; table: string }>(key: T) => key.table == source.name ? { ...key, table: name } : key;
    const lines = [...source.columns.map(column => write.column({ ...column, comment: undefined }, column == counting ? "PRIMARY KEY AUTOINCREMENT" : "")), ...source.primary.columns.length && !counting ? [write.primary({ ...source.primary, name: undefined })] : [],
        ...source.indexes.filter(({ constraint }) => constraint).map(({ kind, columns, rest }) => join("UNIQUE", kind.replace("UNIQUE", "").trim(), write.indexed(columns), rest)), ...source.checks.map(check => write.check({ ...check, name: "" })), ...source.keys.map(key => write.key(own({ ...key, name: "" })))];
    const numbers = family == "mssql" && auto.length > 0, [copy] = insert();
    return [`CREATE TABLE ${to} (\n  ${lines.join(",\n  ")}\n)${family == "sqlite" && source.options ? ` ${source.options}` : ""}`,
        ...source.indexes.filter(({ constraint }) => !constraint).map(index => write.index(family == "sqlite" ? id(name) : to, family == "sqlite" ? { ...index, name: `${index.name}_${name}` } : index)),
        // in one, because the switch only lasts as long as what it is sent with
        ...copy ? [numbers ? `SET IDENTITY_INSERT ${to} ON; ${copy}; SET IDENTITY_INSERT ${to} OFF` : copy] : []];
}
