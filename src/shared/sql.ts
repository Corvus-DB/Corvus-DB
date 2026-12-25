import { DatabaseType, serverOf } from "./servers";
import { BACKSLASH } from "./tokens";

/** Builds the statements behind the result grid. Pure, so the webview, the host and the tests share it. */

export type Row = Record<string, unknown>;

export interface Column {
    name: string;
    type?: string;
    simpleType?: string;
}

/** The table a result was read from. */
export interface Target {
    dbType: string;
    database?: string | null;
    table: string;
    /** The table as the query spelled it: schema and quotes included. */
    tableRef?: string;
    columns: readonly Column[];
    primaryKeys: readonly Column[];
    /** Without a primary key: a row is found by the values it had. See `rowCheck`. */
    byValues?: boolean;
}

/** Quote an identifier. Double quotes are always used, because there they also keep the case. */
export function wrapByDb(origin: string, dbType?: string): string {
    if (origin == null) return origin;
    const { quote } = serverOf(dbType);
    if (!quote) return origin;
    const close = quote == "[" ? "]" : quote;
    const wrap = (name: string) => quote + name.replaceAll(close, close + close) + close;
    if (quote == '"') return origin.split(".").map(wrap).join(".");
    const unusual = !/^[\w$.\u0080-\uffff]+$/.test(origin) || /^(\d.*|if|key|primary|desc|length|group|order|index|table|select|user)$/i.test(origin);
    if (!unusual) return origin;
    return quote == "[" ? origin.split(".").map(wrap).join(".") : wrap(origin);
}

const FOLDS_UP: string[] = [DatabaseType.ORACLE, DatabaseType.DB2, DatabaseType.DAMENG, DatabaseType.SNOWFLAKE, DatabaseType.EXASOL, DatabaseType.JDBC];
export const RESERVED = /^(all|analyse|analyze|and|any|array|as|asc|between|both|by|case|cast|check|collate|column|constraint|create|cross|current_\w+|database|default|delete|desc|distinct|do|drop|else|end|except|exists|false|fetch|for|foreign|from|full|function|grant|group|groups|having|if|in|index|inner|insert|intersect|interval|into|is|join|key|keys|lateral|leading|left|like|limit|localtime\w*|lock|match|natural|not|null|of|offset|on|only|option|or|order|outer|over|partition|placing|primary|procedure|range|rank|references|returning|right|row|rows|schema|select|session_user|set|some|system|table|then|to|top|trailing|trigger|true|union|unique|update|user|using|values|view|when|where|window|with)$/i;
/** An identifier as somebody would type it: only in quotes when it needs them. */
export function nameFor(name: string, dbType: string): string {
    const { quote, family } = serverOf(dbType);
    if (!quote) return name;
    const plain = family == "postgres" ? /^[a-z_][a-z0-9_]*$/ : FOLDS_UP.includes(dbType) ? /^[A-Z][A-Z0-9_]*$/ : /^[A-Za-z_][A-Za-z0-9_]*$/;
    const close = quote == "[" ? "]" : quote;
    return plain.test(name) && !RESERVED.test(name) ? name : quote + name.replaceAll(close, close + close) + close;
}

/** A column name may contain a dot, a table reference may not. */
const column = (name: string, dbType: string) => name.includes(".") ? wrapByDb(name.replaceAll(".", "\0"), dbType).replaceAll("\0", ".") : wrapByDb(name, dbType);

const NUMERIC = /int|dec|numeric|float|double|real|money|serial|number|^bit$|bool|year|^long$/i;
const NUMBER = /^-?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const BYTES = /^((tiny|medium|long)?blob|(var)?binary(?!_)|bytea|(long )?raw|image|bytes)/i;
const SHAPE = /^(geom\w*|(multi)?(point|linestring|polygon))$/i;
const T = DatabaseType;
/** ... and where a doubled quote is not. */
const BACKSLASH_QUOTE: string[] = [T.BIGQUERY, T.DATABRICKS, T.HIVE, T.NEO4J];

/** As PostgreSQL writes arrays: {"a",NULL}. */
export const pgArray = (values: readonly unknown[]): string => `{${values.map(value => value == null ? "NULL" : Array.isArray(value) ? pgArray(value)
    : `"${(typeof value == "object" ? JSON.stringify(value) : String(value)).replace(/[\\"]/g, "\\$&")}"`).join(",")}}`;
/** Reads json with its numbers as text, which keeps all digits. */
const parseExactly = (text: string) => JSON.parse(text.replace(/"(?:[^"\\]|\\.)*"|-?\d[\d.eE+-]*/g, token => token[0] == '"' ? token : `"${token}"`));

export function literal(value: unknown, type = "", dbType: string = T.MYSQL): string {
    if (value == null) return "NULL";
    if (/^array$|\[\]$/i.test(type) && serverOf(dbType).family == "postgres") {
        if (Array.isArray(value)) return quoteText(pgArray(value), dbType);
        if (/^\s*\[[^]*\]\s*$/.test(String(value))) return quoteText(pgArray(parseExactly(String(value))), dbType);
    }
    if (typeof value == "number" || typeof value == "bigint") return String(value);
    if (typeof value == "boolean") return serverOf(dbType).family == "mssql" ? String(+value) : String(value);
    const bytes = bytesOf(value);
    if (bytes) return hexLiteral(bytes, dbType);
    const text = typeof value == "string" ? value : value instanceof Date ? value.toISOString() : JSON.stringify(value);
    if (BYTES.test(type) && /^0x([0-9a-f]{2})+$/i.test(text)) return hexLiteral(text.slice(2).match(/../g)!.map(pair => parseInt(pair, 16)), dbType);
    const shape = serverOf(dbType).family == "mysql" && /^(?:SRID=(\d+);)?(\w+\([^]*\))$/.exec(text);
    if (shape && SHAPE.test(type)) return `ST_GeomFromText('${shape[2].replaceAll("'", "''")}'${shape[1] ? `, ${shape[1]}, 'axis-order=long-lat'` : ""})`;
    const numeric = NUMERIC.test(type) && !/interval|point|range/i.test(type) && !(/^bit$/i.test(type) && serverOf(dbType).family == "postgres");
    if (numeric && (NUMBER.test(text) || /^(true|false)$/i.test(text) && (/bool/i.test(type) || /^(bit|tinyint)/i.test(type) && serverOf(dbType).family == "mysql"))) return text;
    if (numeric && text == "") return "NULL";
    if (/^\w+\(\)$/.test(text)) return text; // now(), uuid()
    return quoteText(text, dbType, /^n|xml/i.test(type));
}

/** `national` is for characters outside of the code page of a SQL Server. */
export function quoteText(text: string, dbType: string, national = /[^ -~\s]/.test(text)): string {
    const { family } = serverOf(dbType);
    const slashed = family == "mysql" || BACKSLASH.includes(dbType) ? text.replaceAll("\\", "\\\\") : text;
    const quoted = `'${slashed.replaceAll("'", BACKSLASH_QUOTE.includes(dbType) ? "\\'" : "''")}'`;
    return family == "mssql" && national ? "N" + quoted : quoted;
}

/** Drivers give the numbers of some servers as text, to keep every digit. */
export const isNumeric = ({ simpleType, type }: Partial<Column> = {}) => NUMERIC.test(simpleType || type || "") && !/interval|point|bit|range/i.test(simpleType || type || "");

/** Buffers reach the webview as {type: "Buffer", data: number[]}. */
export function bytesOf(value: unknown): number[] | undefined {
    const buffer = value as { type?: string; data?: number[] } | null;
    if (buffer?.type == "Buffer" && Array.isArray(buffer.data)) return buffer.data;
    return value instanceof Uint8Array ? [...value] : undefined;
}
export const hex = (bytes: readonly number[]) => bytes.map(byte => byte.toString(16).padStart(2, "0")).join("");

function hexLiteral(bytes: readonly number[], dbType: string) {
    const { family } = serverOf(dbType);
    if (family == "postgres") return `'\\x${hex(bytes)}'`;
    if (family == "mssql" || dbType == T.CASSANDRA) return `0x${hex(bytes)}`;
    return dbType == T.ORACLE || dbType == T.DAMENG ? `HEXTORAW('${hex(bytes)}')` : `X'${hex(bytes)}'`;
}

const typeOf = (target: Target, name: string) => {
    const found = target.columns.find(c => c.name == name);
    return found?.simpleType || found?.type || "";
};
const tableOf = (target: Target) => target.tableRef || wrapByDb(target.table, target.dbType);
const equals = (target: Target, name: string, value: unknown) =>
    `${column(name, target.dbType)}${value == null ? " IS NULL" : ` = ${literal(value, typeOf(target, name), target.dbType)}`}`;
/** Types whose values cannot be compared, or not exactly. */
const VAGUE = /json|xml|clob|image|blob|bytea|binary|raw|geom|point|polygon|linestring|float|real|double|variant|object|array|\[\]|map|struct/i;
const keyOf = (target: Target, row: Row) => {
    if (target.byValues) {
        const known = target.columns.filter(({ name, type, simpleType }) => name in row && !VAGUE.test(`${simpleType} ${type}`) && !(["mssql", "oracle"].includes(serverOf(target.dbType).family) && /text/i.test(type ?? "")));
        if (!known.length) throw new Error(`${target.table} has no primary key, and no column that tells its rows apart`);
        return known.map(({ name }) => equals(target, name, row[name])).join(" AND ");
    }
    if (!target.primaryKeys.length) throw new Error(`${target.table} has no primary key, so a single row cannot be addressed`);
    return target.primaryKeys.map(({ name }) => equals(target, name, row[name])).join(" AND ");
};

const collection = (target: Target) => `db('${target.database}').collection('${target.table}')`;
const mongoId = (id: unknown) => typeof id == "string" && !/^ObjectID\(/i.test(id) ? JSON.stringify(id) : String(id);
/** Documents say what they mean: `{"$oid":…}` and `{"$date":…}` are what json has no word for. */
function mongoValue(target: Target, name: string, value: unknown): string {
    if (typeof value == "string" && /^ObjectID\('[0-9a-f]{24}'\)$/i.test(value)) return value;
    if (typeof value == "string" && typeOf(target, name) == "datetime" && !isNaN(Date.parse(value))) return `new Date(${JSON.stringify(value)})`;
    return JSON.stringify(value).replace(/\{"\$oid":"([0-9a-f]{24})"\}/gi, "ObjectID('$1')").replace(/\{"\$date":("[^"\\]+")\}/g, "new Date($1)");
}
const mongoDocument = (target: Target, row: Row) => `{${Object.entries(row).map(([name, value]) => `${JSON.stringify(name)}:${mongoValue(target, name, value)}`).join(",")}}`;
/** Fields elasticsearch adds to every hit. */
const ES_META = ["_XID", "_index", "_type", "_score", "_id"];
const without = (row: Row, names: readonly string[]) => Object.fromEntries(Object.entries(row).filter(([name]) => !names.includes(name)));

export function insertSql(target: Target, row: Row): string {
    const values = Object.entries(row).filter(([, value]) => value !== undefined);
    if (target.dbType == T.ES) return `POST /${target.table}/_doc\n${JSON.stringify(without(Object.fromEntries(values), ES_META))}`;
    if (target.dbType == T.MONGO_DB) return `${collection(target)}.insertOne(${mongoDocument(target, Object.fromEntries(values.filter(([name, value]) => name != "_id" || value != null)))})`;
    if (!values.length) throw new Error("Fill in at least one column");
    return `INSERT INTO ${tableOf(target)} (${values.map(([name]) => column(name, target.dbType)).join(", ")}) VALUES (${values.map(([name, value]) => literal(value, typeOf(target, name), target.dbType)).join(", ")})`;
}

/** `changes` holds only the columns that differ from `row`. */
export function updateSql(target: Target, row: Row, changes: Row): string {
    if (target.dbType == T.ES) return `POST /${target.table}/_doc/${row._id}\n${JSON.stringify(without({ ...row, ...changes }, ES_META))}`;
    if (target.dbType == T.MONGO_DB) return `${collection(target)}.updateOne({_id:${mongoId(row._id)}},{$set:${mongoDocument(target, without(changes, ["_id"]))}})`;
    const where = keyOf(target, row);
    const set = Object.entries(changes).map(([name, value]) => `${column(name, target.dbType)} = ${literal(value, typeOf(target, name), target.dbType)}`).join(", ");
    return `UPDATE ${tableOf(target)} SET ${set} WHERE ${where}`;
}

export function deleteSql(target: Target, rows: readonly Row[]): string {
    if (target.dbType == T.ES) {
        return rows.length == 1 ? `DELETE /${target.table}/_doc/${rows[0]._id}`
            : `POST /_bulk\n${rows.map(row => JSON.stringify({ delete: { _index: target.table, _id: row._id } })).join("\n")}`;
    }
    if (target.dbType == T.MONGO_DB) return `${collection(target)}.deleteMany({_id:{$in:[${rows.map(row => mongoId(row._id)).join(",")}]}})`;
    const [key, ...more] = target.primaryKeys;
    const where = key && !more.length && rows.length > 1 && rows.every(row => row[key.name] != null)
        ? `${column(key.name, target.dbType)} IN (${rows.map(row => literal(row[key.name], typeOf(target, key.name), target.dbType)).join(", ")})`
        : rows.map(row => rows.length > 1 ? `(${keyOf(target, row)})` : keyOf(target, row)).join(" OR ");
    return `DELETE FROM ${tableOf(target)} WHERE ${where}`;
}

/** Has to give `expected` before a row that is found by its values may be changed: there can be more like it, or it was changed by somebody else. */
export interface RowCheck { sql: string; expected: number }
export const rowCheck = (target: Target, rows: readonly Row[]): RowCheck =>
    ({ sql: `SELECT count(*) AS total FROM ${tableOf(target)} WHERE ${rows.map(row => `(${keyOf(target, row)})`).join(" OR ")}`, expected: rows.length });

export interface Condition { operator: string; value: string | null; /** For IN: the values, null included. */ values?: (string | null)[] }

/** What may be typed in a filter box: `x`, `>5`, `!=x`, `%x%`, `!%x%`, `null`, `!null`, `=%` for a literal, and `["a",null]` for one of several. */
export function parseFilter(text: string): Condition | null {
    const input = text.trim();
    if (!input) return null;
    if (/^\[.*\]$/s.test(input)) {
        try {
            const values = (JSON.parse(input) as unknown[]).map(value => value == null ? null : String(value));
            return { operator: "IN", value: null, values };
        } catch { /* a value that starts with a bracket */ }
    }
    if (/^null$/i.test(input)) return { operator: "IS", value: null };
    if (/^!=?\s*null$/i.test(input)) return { operator: "IS NOT", value: null };
    const [, sign = "", value = ""] = /^(<=|>=|<>|!=|=|<|>|!)?\s*([^]*)$/.exec(input)!;
    if ((!sign || sign == "!") && value.includes("%")) return { operator: sign ? "NOT LIKE" : "LIKE", value };
    return { operator: { "": "=", "!": "<>", "!=": "<>" }[sign] ?? sign, value };
}

export type Filters = Record<string, string>;
export interface Sort { column: string; descending: boolean }

/** Can these results be filtered and sorted by the server? Otherwise the grid does it on the rows it has. */
export const refinesOnServer = (dbType: string) => ![T.MONGO_DB, T.NEO4J, T.CASSANDRA].includes(dbType as DatabaseType);

interface Select { head: string; from: string; where: string; group: string; order: string; tail: string }

/** Splits a query at its outermost clauses. Null when it is no plain select. */
export function splitSelect(sql: string): Select | null {
    const text = sql.trim().replace(/;\s*$/, "");
    const found: { word: string; at: number; end: number }[] = [];
    const token = /--[^\n]*|#[^\n]*|\/\*[^]*?\*\/|'(?:[^'\\]|\\.|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|[()]|\b(select|from|where|group\s+by|having|window|qualify|partition\s+by|interval|order\s+by|limit|offset|fetch|for|settings|format|union|intersect|except|minus)\b/gi;
    let depth = 0;
    for (const match of text.matchAll(token)) {
        if (match[0] == "(") depth++;
        else if (match[0] == ")") depth--;
        else if (match[1] && !depth) found.push({ word: match[1].toLowerCase().replace(/\s+/g, " "), at: match.index, end: match.index + match[0].length });
    }
    if (found[0]?.word != "select" || found[0].at || found.some(({ word }) => /union|intersect|except|minus/.test(word))) return null;
    const from = found.find(({ word }) => word == "from");
    if (!from) return null;
    const after = found.filter(({ at }) => at > from.at);
    const start = (words: RegExp) => after.find(({ word }) => words.test(word))?.at ?? text.length;
    const tail = start(/^(limit|offset|fetch|for|settings|format)$/);
    const order = Math.min(start(/^order by$/), tail), group = Math.min(start(/^(group by|having|window|qualify|partition by|interval)$/), order);
    const where = Math.min(start(/^where$/), group);
    const slice = (a: number, b: number) => text.slice(a, b).trim();
    return {
        head: slice(0, from.at), from: slice(from.at, where), where: slice(where, group).replace(/^where\s+/i, ""),
        group: slice(group, order), order: slice(order, tail), tail: slice(tail, text.length),
    };
}

/** Adds filters and an order to the query the user wrote. */
export function refineSql(sql: string, filters: Filters, sort: Sort | null, columns: readonly Column[], dbType: string): string {
    const conditions = Object.entries(filters).flatMap(([name, text]) => {
        const condition = parseFilter(text);
        const type = columns.find(c => c.name == name);
        if (condition?.values) {
            const some = condition.values.filter(value => value != null).map(value => literal(value, type?.simpleType || type?.type, dbType));
            const parts = [some.length && `${column(name, dbType)} IN (${some.join(", ")})`, some.length < condition.values.length && `${column(name, dbType)} IS NULL`].filter(Boolean);
            return [parts.length ? `(${parts.join(" OR ")})` : "1 = 0"];
        }
        return condition ? [`${column(name, dbType)} ${condition.operator} ${literal(condition.value, /LIKE/.test(condition.operator) ? "" : type?.simpleType || type?.type, dbType)}`] : [];
    });
    if (!conditions.length && !sort) return sql;
    const parts = splitSelect(sql);
    const grouped = !parts || parts.group && conditions.length;
    const { head, from, where, group, order, tail }: Select = grouped
        ? { head: "SELECT *", from: `FROM (${sql.trim().replace(/;\s*$/, "")}) corvusDB_result`, where: "", group: "", order: "", tail: "" } : parts!;
    const all = [...where ? [conditions.length ? `(${where})` : where] : [], ...conditions].join(" AND ");
    return [head, from, all && `WHERE ${all}`, group, sort ? `ORDER BY ${column(sort.column, dbType)} ${sort.descending ? "DESC" : "ASC"}` : order, tail].filter(Boolean).join(" ") + ";";
}

/** Counts all rows of a query, ignoring its limit. */
export function countSql(sql: string): string | null {
    const parts = splitSelect(sql);
    if (!parts) return null;
    const body = `${parts.from}${parts.where && ` WHERE ${parts.where}`}`;
    return parts.group || /^select\s+(distinct|all)\b/i.test(parts.head)
        ? `SELECT count(*) AS total FROM (${parts.head.replace(/^(select\s+(?:distinct\s+)?)top\s*\(?\d+\)?/i, "$1")} ${body} ${parts.group}) corvusDB_result`
        : `SELECT count(*) AS total ${body}`;
}

/** The query without its limit, for exports. */
export function unlimitedSql(sql: string): string {
    const parts = splitSelect(sql);
    if (!parts) return sql;
    const tail = parts.tail.replace(/^(limit\s+\d+(\s*,\s*\d+)?|offset\s+\d+(\s+rows?)?|fetch\s+(first|next)\s+\d+\s+rows?\s+only|\s)+/i, "");
    return [parts.head.replace(/^(select\s+(?:distinct\s+)?)top\s*\(?\d+\)?/i, "$1"), parts.from, parts.where && `WHERE ${parts.where}`, parts.group, parts.order, tail].filter(Boolean).join(" ");
}

/** Comments and quoted text, where words mean nothing. */
const TEXT = /--[^\n]*|\/\*[^]*?\*\/|'(?:[^'\\]|\\.|'')*'/g;

/** Splits a script. Text in quotes, comments and $$ bodies may hold a semicolon. */
export const splitStatements = (sql: string): string[] => statementsAt(sql).map(({ text }) => text);

/** The statements and where they are, without the comments in front of them. */
export function statementsAt(sql: string): { text: string; from: number; to: number }[] {
    const found: { text: string; from: number; to: number }[] = [];
    let from = 0;
    const cut = (to: number) => {
        const part = sql.slice(from, to), text = part.trim();
        if (text.replace(TEXT, match => match[0] == "'" ? match : "").trim()) found.push({ text, from: from + /^(\s+|--[^\n]*|\/\*[^]*?\*\/)*/.exec(part)![0].length, to: from + part.trimEnd().length });
        from = to + 1;
    };
    for (const { 0: token, index } of sql.matchAll(/--[^\n]*|\/\*[^]*?\*\/|'(?:[^'\\]|\\.|'')*'|"[^"]*"|`[^`]*`|(\$\w*\$)[^]*?\1|;/g)) if (token == ";") cut(index);
    cut(sql.length);
    return found;
}

/** Scripts in which a semicolon does not end a statement. They are sent as a whole. */
export const BLOCKS = /\b(delimiter|declare|begin)\b|^\s*go\s*$/im;
/** What runs when the cursor is at a place: its statement, or the last one before it. */
export function statementAt(sql: string, offset: number): { text: string; from: number; to: number } | undefined {
    if (BLOCKS.test(sql)) return undefined;
    const all = statementsAt(sql);
    return all.findLast(({ from }) => from <= offset) ?? all[0];
}

/** Whether a script changes every row of a table: an UPDATE or DELETE without a WHERE. */
export const isUnsafe = (sql: string) => splitStatements(sql).map(statement => statement.replace(TEXT, "").trim())
    .some(statement => /^(update|delete)\b/i.test(statement) && !/\bwhere\b/i.test(statement));

/** A select that would load a whole table, and to which a limit can be added. */
export function isUnlimited(sql: string, dbType: string): boolean {
    if (!isSql(dbType) || splitStatements(sql).length != 1) return false;
    const select = splitSelect(sql);
    if (!select || select.tail || /\b(top|into)\b/i.test(select.head.replace(TEXT, ""))) return false;
    return !(serverOf(dbType).family == "mssql" && /^select\s+distinct\b/i.test(select.head)); // its paging needs an order by a selected column
}

/** Servers that are asked in sql, with a WHERE and a LIMIT of some kind. */
export const isSql = (dbType: string) => serverOf(dbType).tree != "resources" && ![T.ES, T.MONGO_DB, T.REDIS, T.NEO4J, T.CASSANDRA, T.SSH, T.FTP].includes(dbType as DatabaseType);

/** Can a row be added or, when its key is taken, changed? */
export const canUpsert = ({ dbType, primaryKeys }: Pick<Target, "dbType" | "primaryKeys">) => !!primaryKeys.length
    && (["mysql", "postgres", "sqlite"].includes(serverOf(dbType).family) || [T.DUCKDB, T.MONGO_DB, T.ES].includes(dbType as DatabaseType));

export function upsertSql(target: Target, row: Row): string {
    const { dbType, primaryKeys } = target, isKey = (name: string) => primaryKeys.some(key => key.name == name);
    if (dbType == T.ES) return row._id == null ? insertSql(target, row) : `PUT /${target.table}/_doc/${row._id}\n${JSON.stringify(without(row, ES_META))}`;
    if (dbType == T.MONGO_DB) return row._id == null ? insertSql(target, row) : `${collection(target)}.updateOne({_id:${mongoId(row._id)}},{$set:${mongoDocument(target, without(row, ["_id"]))}},{upsert:true})`;
    const names = Object.keys(row).filter(name => row[name] !== undefined && !isKey(name)).map(name => column(name, dbType));
    const insert = insertSql(target, row);
    if (serverOf(dbType).family == "mysql") {
        const key = column(primaryKeys[0].name, dbType);
        return `${insert} ON DUPLICATE KEY UPDATE ${names.map(name => `${name} = VALUES(${name})`).join(", ") || `${key} = ${key}`}`;
    }
    const change = names.length ? `UPDATE SET ${names.map(name => `${name} = excluded.${name}`).join(", ")}` : "NOTHING";
    return `${insert} ON CONFLICT (${primaryKeys.map(({ name }) => column(name, dbType)).join(", ")}) DO ${change}`;
}

/** How the checks of foreign keys are paused for an import, where that is possible. */
export function foreignKeySwitch({ dbType, ...target }: Pick<Target, "dbType" | "table" | "tableRef">): { off: string; on: string } | undefined {
    switch (serverOf(dbType).family) {
        case "mysql": return { off: "SET FOREIGN_KEY_CHECKS = 0", on: "SET FOREIGN_KEY_CHECKS = 1" };
        case "postgres": return { off: "SET session_replication_role = replica", on: "SET session_replication_role = DEFAULT" };
        case "mssql": {
            const table = target.tableRef || wrapByDb(target.table, dbType);
            return { off: `ALTER TABLE ${table} NOCHECK CONSTRAINT ALL`, on: `ALTER TABLE ${table} CHECK CONSTRAINT ALL` };
        }
    }
}

/** The first table a query reads and how many it reads. */
export function tableIn(sql: string): { ref: string; name: string; count: number } | null {
    const refs = [...sql.replace(TEXT, "''").matchAll(/\b(?:from|join)\s+((?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[^\s;,()'"`[\]]+?)(?=[.\s;,()]|$)(?:\.(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|[^\s;,()."`[\]]+))*|\()/gi)].map(match => match[1]);
    if (!refs.length || refs[0] == "(") return null;
    const last = /(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([^."`[\]]+))$/.exec(refs[0])!;
    return { ref: refs[0], name: last[1] ?? last[2] ?? last[3] ?? last[4], count: refs.length };
}

/** The same for elasticsearch, whose queries are json. */
export function refineEs(request: string, filters: Filters, sort: Sort | null): string {
    const [line, ...rest] = request.split("\n");
    const body = JSON.parse(rest.join("\n").trim() || "{}");
    const must: unknown[] = [], must_not: unknown[] = [];
    for (const [name, text] of Object.entries(filters)) {
        const condition = parseFilter(text);
        if (!condition) continue;
        const { operator, value, values } = condition;
        if (values) {
            const should = values.map(one => one == null ? { bool: { must_not: { exists: { field: name } } } } : { match: { [name]: one } });
            must.push({ bool: { should, minimum_should_match: 1 } });
            continue;
        }
        const range = { "<": "lt", "<=": "lte", ">": "gt", ">=": "gte" }[operator];
        if (range) must.push({ range: { [name]: { [range]: value } } });
        else if (operator.endsWith("LIKE")) (operator == "LIKE" ? must : must_not).push({ wildcard: { [name]: value!.replaceAll("%", "*") } });
        else if (value == null) (operator == "IS" ? must_not : must).push({ exists: { field: name } });
        else (operator == "=" ? must : must_not).push({ match: { [name]: value } });
    }
    if (must.length || must_not.length) body.query = { bool: { must: body.query ? [body.query, ...must] : must, must_not } };
    if (sort) body.sort = [{ [sort.column]: { order: sort.descending ? "desc" : "asc" } }];
    return `${line}\n${JSON.stringify(body)}`;
}

/** Documents are typed by their values: what was a number stays one after editing. */
export function coerceLike(original: unknown, text: string | null, type = ""): unknown {
    if (text == null) return null;
    original ??= { object: {}, array: {}, number: 0, bool: true }[type];
    if (typeof original == "number" && NUMBER.test(text)) return Number(text);
    if (typeof original == "boolean" && /^(true|false)$/.test(text)) return text == "true";
    if (original && typeof original == "object") try { return JSON.parse(text); } catch { return text; }
    return text;
}
