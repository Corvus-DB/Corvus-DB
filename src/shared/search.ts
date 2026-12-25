import { inputOf, type ColumnDetails } from "./cells";
import { DatabaseType, serverOf } from "./servers";
import { quoteText, tableIn, wrapByDb } from "./sql";

/** Looks for a text in every column of a table. */

const T = DatabaseType;
const TEXT_TYPES: Partial<Record<string, string>> = { [T.CLICKHOUSE]: "Nullable(String)", [T.BIGQUERY]: "STRING", [T.DATABRICKS]: "STRING", [T.HIVE]: "STRING", [T.ORACLE]: "VARCHAR2(4000)" };
/** Types that do not become a text, or not one that somebody would look for. */
const SHAPE = /^(geo|(multi)?(point|linestring|polygon)|hierarchyid|sql_variant)/i;

/** How a column can hold it, or nothing when it cannot. Numbers have to be the same, everything else contains the text. */
export function conditionOf(column: ColumnDetails & { name: string }, text: string, dbType: string): string | undefined {
    const { kind } = inputOf(column, dbType), { family } = serverOf(dbType), name = wrapByDb(column.name, dbType), type = String(column.type || column.simpleType || "");
    if (kind == "bytes" || kind == "bool" || SHAPE.test(type)) return undefined;
    if (kind == "number" && /^-?\d+(\.\d+)?$/.test(text.trim()) && !/money/i.test(type)) return `${name} = ${text.trim()}`;
    if (kind == "number" && family != "sqlite") return undefined; // that has texts in them too
    const pattern = (value: string) => quoteText(`%${value.replace(/[!%_[]/g, sign => sign == "[" && family != "mssql" ? sign : `!${sign}`)}%`, dbType, family == "mssql");
    if (family == "sqlite") return `CAST(${name} AS TEXT) LIKE ${pattern(text)} ESCAPE '!'`; // its LOWER only knows a to z, and its LIKE does not care about the case of those
    const as = TEXT_TYPES[dbType] ?? (family == "mysql" ? "CHAR" : family == "postgres" ? "text" : family == "mssql" ? "nvarchar(max)" : "VARCHAR");
    return `LOWER(CAST(${name} AS ${as})) LIKE ${pattern(text.toLowerCase())}${dbType == T.CLICKHOUSE ? "" : " ESCAPE '!'"}`;
}

/** `page` reads the first rows of the table. The answer is how many there were, and then for each condition how many of them it fits. */
export const searchSql = (page: string, conditions: string[]) =>
    `SELECT count(*) AS total, ${conditions.map((condition, i) => `SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END) AS c${i}`).join(", ")} FROM (${page.replace(/\s*;\s*$/, "")}) s`;

export const foundSql = (page: string, conditions: string[]) => `SELECT * FROM ${tableIn(page)!.ref} WHERE ${conditions.join(" OR ")}`;
