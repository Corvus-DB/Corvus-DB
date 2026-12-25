import { ModelType } from "@/common/constants";
import type { Node } from "@/model/interface/node";
import { ColumnNode } from "@/model/other/columnNode";
import { readDefinition, type Definition } from "@/shared/definition";
import { serverOf } from "@/shared/servers";
import { literal, quoteText, wrapByDb } from "@/shared/sql";

export interface TableSource {
    definition: Definition;
    /** The statements that make the table. */
    ddl: string;
    /** SQLite: its triggers, which go away with it. */
    triggers?: string[];
}
type Rows = Record<string, any>[];
const text = (value: string) => literal(value);

/** Reads what a table is made of, from the statement that the server has for it, or from its catalog. */
export async function definitionOf(node: Node): Promise<TableSource> {
    const { dbType, schema, label: name } = node, { family } = serverOf(dbType), ask = (sql: string) => node.execute<Rows>(sql, undefined, false);
    if (node.contextValue == ModelType.VIEW) return fromTree(node, ask);
    switch (family) {
        case "mysql": {
            const [row] = await ask(`SHOW CREATE TABLE ${[schema, name].map(part => `\`${part.replaceAll("`", "``")}\``).join(".")}`), ddl: string = row["Create Table"];
            return { ddl: `${ddl};`, definition: { ...readDefinition(ddl, dbType), schema } };
        }
        case "sqlite": {
            const rows = await ask(`SELECT type, sql FROM sqlite_master WHERE tbl_name = ${text(name)} COLLATE NOCASE AND sql IS NOT NULL ORDER BY type = 'table' DESC, type, name`), of = (type: string) => rows.filter(row => row.type == type).map(row => String(row.sql).replaceAll("\\n", "\n"));
            const ddl = [...of("table"), ...of("index")].join(";\n");
            return { ddl: rows.map(({ sql }) => `${String(sql).replaceAll("\\n", "\n")};`).join("\n"), definition: { ...readDefinition(ddl, dbType), name }, triggers: of("trigger") };
        }
        case "postgres": return fromPostgres(ask, dbType, schema, name);
        case "mssql": return fromMssql(ask, dbType, schema, name);
    }
    return fromTree(node, ask);
}

// ponytail: Map.groupBy, once the oldest VS Code that is supported has Node 21
function groupBy(rows: Rows, keyOf: (row: Rows[number]) => string): Map<string, Rows> {
    const groups = new Map<string, Rows>();
    for (const row of rows) groups.set(keyOf(row), [...groups.get(keyOf(row)) ?? [], row]);
    return groups;
}

/** Puts a table together from its parts, and reads it again. So there is one way to read them all. */
function assemble(dbType: string, schema: string, name: string, { lines, indexes = [], comment, comments = new Map(), describe }: {
    lines: string[]; indexes?: string[]; comment?: string; comments?: Map<string, string>; describe: (comment: string, column?: string) => string;
}): TableSource {
    const table = [schema, name].map(part => quoted(part, dbType)).join("."), statements = [`CREATE TABLE ${table} (\n  ${lines.join(",\n  ")}\n)`, ...indexes];
    const definition: Definition = { ...readDefinition(statements.join(";\n"), dbType), schema, name, comment: comment || undefined };
    for (const column of definition.columns) if (comments.get(column.name)) column.comment = comments.get(column.name);
    return { definition, ddl: [...statements, ...comment ? [describe(comment)] : [], ...[...comments].filter(([, text]) => text).map(([column, text]) => describe(text, column))].map(statement => `${statement};`).join("\n") };
}
const quoted = (name: string, dbType: string) => { const { quote } = serverOf(dbType), close = quote == "[" ? "]" : quote; return quote + name.replaceAll(close, close + close) + close; };

async function fromPostgres(ask: (sql: string) => Promise<Rows>, dbType: string, schema: string, name: string): Promise<TableSource> {
    const table = [schema, name].map(part => quoted(part, dbType)).join("."), oid = `${text(table)}::regclass`, id = (part: string) => quoted(part, dbType);
    // through json, because the older relatives do not have every one of these columns
    const columnsQuery = (more: string) => `SELECT a.attname AS n, format_type(a.atttypid, a.atttypmod) AS t, a.attnotnull AS nn, pg_get_expr(d.adbin, d.adrelid) AS d, col_description(a.attrelid, a.attnum) AS c, ${more}
        FROM pg_attribute a JOIN pg_type y ON y.oid = a.atttypid LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum LEFT JOIN pg_collation l ON l.oid = a.attcollation AND a.attcollation <> y.typcollation
        WHERE a.attrelid = ${oid} AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`;
    const [columns, constraints, indexes, [about]] = await Promise.all([
        ask(columnsQuery("to_jsonb(a) ->> 'attidentity' AS i, to_jsonb(a) ->> 'attgenerated' AS g, l.collname AS l")).catch(() => ask(columnsQuery("NULL AS i, NULL AS g, NULL AS l").replace(/LEFT JOIN pg_collation.*typcollation/, ""))),
        ask(`SELECT conname AS n, pg_get_constraintdef(oid) AS d FROM pg_constraint WHERE conrelid = ${oid} AND contype IN ('p', 'u', 'f', 'c', 'x') ORDER BY CASE contype WHEN 'p' THEN 1 WHEN 'u' THEN 2 WHEN 'c' THEN 3 ELSE 4 END, conname`),
        ask(`SELECT pg_get_indexdef(i.indexrelid) AS d FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE i.indrelid = ${oid} AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conrelid = i.indrelid AND k.conname = c.relname AND k.contype IN ('p', 'u', 'x')) ORDER BY c.relname`),
        ask(`SELECT obj_description(${oid}, 'pg_class') AS c`),
    ]);
    if (!columns.length) throw new Error(`There is no table ${name} in ${schema}.`);
    const lines = columns.map(({ n, t, nn, d, i, g, l }) => [id(n), t, l && `COLLATE ${id(l)}`, i && `GENERATED ${i == "a" ? "ALWAYS" : "BY DEFAULT"} AS IDENTITY`, g ? `GENERATED ALWAYS AS (${d}) ${g == "v" ? "VIRTUAL" : "STORED"}` : d != null && `DEFAULT ${d}`, nn === true || nn == "t" || nn == "true" ? "NOT NULL" : ""].filter(Boolean).join(" "));
    // an EXCLUDE is no column, and nothing that can be changed here
    return assemble(dbType, schema, name, { lines: [...lines, ...constraints.filter(({ d }) => !/^EXCLUDE/i.test(d)).map(({ n, d }) => `CONSTRAINT ${id(n)} ${d}`)], indexes: indexes.map(({ d }) => d), comment: about?.c, comments: new Map(columns.map(({ n, c }) => [n, c])), describe: (comment, column) => `COMMENT ON ${column ? `COLUMN ${table}.${id(column)}` : `TABLE ${table}`} IS ${quoteText(comment, dbType)}` });
}

async function fromMssql(ask: (sql: string) => Promise<Rows>, dbType: string, schema: string, name: string): Promise<TableSource> {
    const id = (part: string) => quoted(part, dbType), oid = `OBJECT_ID(${quoteText(`${id(schema)}.${id(name)}`, dbType, true)})`, rows = (sql: string) => ask(sql);
    const [columns, indexes, keys, checks, [about]] = await Promise.all([
        rows(`SELECT c.name n, t.name t, t.is_user_defined u, SCHEMA_NAME(t.schema_id) ts, c.max_length m, c.precision p, c.scale s, c.is_nullable nn, c.is_identity i, IDENT_SEED(${quoteText(`${schema}.${name}`, dbType, true)}) i1, IDENT_INCR(${quoteText(`${schema}.${name}`, dbType, true)}) i2, d.name dn, d.definition d, k.definition g, k.is_persisted gp,
            CASE WHEN c.collation_name <> CAST(DATABASEPROPERTYEX(DB_NAME(), 'Collation') AS nvarchar(128)) THEN c.collation_name END l, CAST(e.value AS nvarchar(4000)) c
            FROM sys.columns c JOIN sys.types t ON t.user_type_id = c.user_type_id LEFT JOIN sys.default_constraints d ON d.object_id = c.default_object_id LEFT JOIN sys.computed_columns k ON k.object_id = c.object_id AND k.column_id = c.column_id
            LEFT JOIN sys.extended_properties e ON e.class = 1 AND e.major_id = c.object_id AND e.minor_id = c.column_id AND e.name = 'MS_Description' WHERE c.object_id = ${oid} ORDER BY c.column_id`),
        rows(`SELECT i.name n, i.type t, i.is_unique u, i.is_primary_key p, i.is_unique_constraint uc, i.filter_definition f, c.name c, x.is_descending_key d, x.is_included_column x FROM sys.indexes i JOIN sys.index_columns x ON x.object_id = i.object_id AND x.index_id = i.index_id
            JOIN sys.columns c ON c.object_id = x.object_id AND c.column_id = x.column_id WHERE i.object_id = ${oid} AND i.type IN (1, 2) ORDER BY i.is_primary_key DESC, i.name, x.key_ordinal, x.index_column_id`),
        rows(`SELECT f.name n, p.name c, SCHEMA_NAME(r.schema_id) s, r.name t, q.name r, f.delete_referential_action_desc od, f.update_referential_action_desc ou FROM sys.foreign_keys f JOIN sys.foreign_key_columns k ON k.constraint_object_id = f.object_id
            JOIN sys.columns p ON p.object_id = k.parent_object_id AND p.column_id = k.parent_column_id JOIN sys.tables r ON r.object_id = k.referenced_object_id JOIN sys.columns q ON q.object_id = k.referenced_object_id AND q.column_id = k.referenced_column_id
            WHERE f.parent_object_id = ${oid} ORDER BY f.name, k.constraint_column_id`),
        rows(`SELECT name n, definition d FROM sys.check_constraints WHERE parent_object_id = ${oid} ORDER BY name`),
        rows(`SELECT CAST(value AS nvarchar(4000)) c FROM sys.extended_properties WHERE class = 1 AND major_id = ${oid} AND minor_id = 0 AND name = 'MS_Description'`),
    ]);
    if (!columns.length) throw new Error(`There is no table ${name} in ${schema}.`);
    const typeOf = ({ t, u, ts, m, p, s }: any) => u && ts != "sys" ? `${id(ts)}.${id(t)}` : /^(var)?(char|binary)$/.test(t) ? `${t}(${m < 0 ? "max" : m})` : /^n(var)?char$/.test(t) ? `${t}(${m < 0 ? "max" : m / 2})` : /^(decimal|numeric)$/.test(t) ? `${t}(${p},${s})` : /^(datetime2|datetimeoffset|time)$/.test(t) && s != 7 ? `${t}(${s})` : t;
    const lines = columns.map(row => [id(row.n), row.g ? `AS ${row.g}${row.gp ? " PERSISTED" : ""}` : typeOf(row), !row.g && row.l && `COLLATE ${row.l}`, row.i && `IDENTITY(${row.i1 ?? 1},${row.i2 ?? 1})`, row.d && `CONSTRAINT ${id(row.dn)} DEFAULT ${row.d}`, !row.g && !row.nn && "NOT NULL"].filter(Boolean).join(" "));
    const grouped = (list: Rows) => [...groupBy(list, ({ n }) => n).values()], names = (list: Rows) => `(${list.map(({ c, d }) => id(c) + (d ? " DESC" : "")).join(", ")})`;
    const action = (what: string, how: string) => how && how != "NO_ACTION" && `ON ${what} ${how.replace("_", " ")}`;
    const isKey = ([first]: Rows) => first.p || first.uc, clustering = ([{ t, p }]: Rows) => t == 1 && !p ? "CLUSTERED" : t == 2 && p ? "NONCLUSTERED" : "";
    return assemble(dbType, schema, name, {
        lines: [...lines, ...grouped(indexes).filter(isKey).map(list => `CONSTRAINT ${id(list[0].n)} ${[list[0].p ? "PRIMARY KEY" : "UNIQUE", clustering(list), names(list)].filter(Boolean).join(" ")}`),
            ...grouped(keys).map(list => [`CONSTRAINT ${id(list[0].n)} FOREIGN KEY`, names(list), `REFERENCES ${id(list[0].s)}.${id(list[0].t)}`, `(${list.map(({ r }) => id(r)).join(", ")})`, action("DELETE", list[0].od), action("UPDATE", list[0].ou)].filter(Boolean).join(" ")),
            ...checks.map(({ n, d }) => `CONSTRAINT ${id(n)} CHECK ${d}`)],
        indexes: grouped(indexes).filter(list => !isKey(list)).map(list => { const included = list.filter(({ x }) => x); return ["CREATE", list[0].u && "UNIQUE", clustering(list), "INDEX", id(list[0].n), "ON", `${id(schema)}.${id(name)}`, names(list.filter(({ x }) => !x)), included.length && `INCLUDE ${names(included)}`, list[0].f && `WHERE ${list[0].f}`].filter(Boolean).join(" "); }),
        comment: about?.c, comments: new Map(columns.map(({ n, c }) => [n, c])),
        describe: (comment, column) => `EXEC sys.sp_addextendedproperty @name = N'MS_Description', @value = ${quoteText(comment, dbType, true)}, @level0type = N'SCHEMA', @level0name = ${quoteText(schema, dbType, true)}, @level1type = N'TABLE', @level1name = ${quoteText(name, dbType, true)}${column ? `, @level2type = N'COLUMN', @level2name = ${quoteText(column, dbType, true)}` : ""}`,
    });
}

/** What the tree knows of the columns. Enough to add, drop and rename them. */
async function fromTree(node: Node, ask: (sql: string) => Promise<Rows>): Promise<TableSource> {
    const { dbType, schema, label: name } = node, columns = (await node.getChildren()).filter((child): child is ColumnNode => child instanceof ColumnNode);
    if (!columns.length) throw new Error(`The columns of ${name} could not be read.`);
    const query = node.dialect.showIndex(schema, name), indexes = query ? await ask(query).catch((): Rows => []) : [];
    const definition: Definition = {
        schema: serverOf(dbType).tree == "tables" ? undefined : schema, name, keys: [], checks: [], primary: { columns: columns.filter(({ isPrimaryKey }) => isPrimaryKey).map(({ column }) => column.name) },
        columns: columns.map(({ column }) => ({ was: column.name, name: column.name, type: column.type, nullable: column.nullable != "NO", default: column.defaultValue ?? undefined, comment: column.comment || undefined, auto: column.isAutoIncrement || undefined })),
        indexes: [...groupBy(indexes, row => String(row.index_name))].map(([was, rows]) => ({ was, name: was, kind: /^unique/i.test(rows[0].index_type ?? "") ? "UNIQUE" : "", columns: rows.flatMap(({ column_name }) => column_name ? [{ name: String(column_name) }] : []) })),
    };
    const source = node.dialect.showTableSource(schema, name), [row] = source ? await ask(source).catch((): Rows => []) : [];
    const ddl = row && (row["Create Table"] ?? row.create_statement);
    return { definition, ddl: ddl ?? `CREATE TABLE ${wrapByDb(name, dbType)} (\n  ${definition.columns.map(column => [wrapByDb(column.name, dbType), column.type, column.default && `DEFAULT ${column.default}`, !column.nullable && "NOT NULL"].filter(Boolean).join(" ")).join(",\n  ")}\n);` };
}
