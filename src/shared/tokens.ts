import { DatabaseType, serverOf } from "./servers";

/** Splits sql into words. Whatever looks at a query has to know what is text and what is not, and that differs per server. */

export interface Token {
    /** `name` is a quoted identifier, `text` a string. */
    kind: "word" | "name" | "text" | "number" | "symbol";
    /** As it is written, quotes included. */
    text: string;
    at: number;
}

const T = DatabaseType;
/** Engines where a backslash inside quotes is an escape character. */
export const BACKSLASH: string[] = [T.CLICKHOUSE, T.BIGQUERY, T.DATABRICKS, T.HIVE, T.NEO4J, T.TDENGINE];

const scanners = new Map<string, RegExp>();

function scannerOf(dbType: string): RegExp {
    const { type, family, quote } = serverOf(dbType), key = `${type}`;
    let scanner = scanners.get(key);
    if (scanner) return scanner;
    const mysql = family == "mysql", slashes = mysql || BACKSLASH.includes(type), dollars = family == "postgres" || [T.DUCKDB, T.SNOWFLAKE].includes(type);
    const quoted = (mark: string, escapes: boolean) => `${mark}(?:[^${mark}${escapes ? "\\\\" : ""}]|${escapes ? "\\\\[^]|" : ""}${mark}${mark})*(?:${mark}|$)`;
    const texts = [quoted("'", slashes)], names = [quoted("`", false)];
    if (family == "postgres") texts.unshift(quoted("'", true).replace(/^/, "[eE]"));
    if (dollars) texts.push("(\\$(?:[A-Za-z_]\\w*)?\\$)[^]*?(?:\\k<dollar>|$)".replace("(\\$", "(?<dollar>\\$"));
    (mysql || slashes && quote == "`" ? texts : names).push(quoted("\"", slashes));
    if (quote == "[" || family == "sqlite") names.push("\\[[^\\]]*(?:\\]|$)");
    const comments = [mysql ? "--(?=\\s|$)[^\\n]*" : "--[^\\n]*", mysql ? "\\/\\*(?![!M])[^]*?(?:\\*\\/|$)" : "\\/\\*[^]*?(?:\\*\\/|$)"];
    if (mysql || type == T.BIGQUERY) comments.push("#[^\\n]*");
    const words = `${family == "mssql" ? "#{1,2}" : "(?!)"}[\\w$]+|[\\p{L}_@$][\\p{L}\\p{N}_@$#]*`;
    scanner = new RegExp(`(?<comment>${comments.join("|")})|(?<text>${texts.join("|")})|(?<name>${names.join("|")})|(?<number>\\d[\\w.]*)|(?<word>${words})|(?<symbol>\\/\\*[!M]|::|:=|<=>|<>|!=|<=|>=|\\|\\||->>|->|[^\\s])`, "gu");
    scanners.set(key, scanner);
    return scanner;
}

/** The words of a query, without its comments. MySQL runs what is in a comment that starts with an exclamation mark, so that one is not left out. */
export function tokenize(sql: string, dbType: string): Token[] {
    const tokens: Token[] = [];
    for (const { 0: text, index, groups } of sql.matchAll(scannerOf(dbType))) {
        const kind = (["text", "name", "word", "number", "symbol"] as const).find(name => groups![name] != null);
        if (kind) tokens.push({ kind, text, at: index });
    }
    return tokens;
}

/** The words of each statement. */
export function statementTokens(sql: string, dbType: string): Token[][] {
    const statements: Token[][] = [[]];
    for (const token of tokenize(sql, dbType)) {
        if (token.kind == "symbol" && token.text == ";") statements.push([]);
        else statements.at(-1)!.push(token);
    }
    return statements.filter(statement => statement.length);
}

/** Whether a token is one of these words, whatever their case. Quoted ones are names. */
export const isWord = (token: Token | undefined, ...words: string[]) => token?.kind == "word" && words.includes(token.text.toLowerCase());
export const isSymbol = (token: Token | undefined, ...symbols: string[]) => token?.kind == "symbol" && symbols.includes(token.text);

export const isName = (token?: Token) => token?.kind == "name" || token?.kind == "word" && /^[^\d@$]/.test(token.text);

/** The name in an identifier, without its quotes. */
export function plainName({ kind, text }: Pick<Token, "kind" | "text">): string {
    if (kind != "name") return text;
    const close = text[0] == "[" ? "]" : text[0];
    return text.slice(1, text.endsWith(close) && text.length > 1 ? -1 : undefined).replaceAll(close + close, close);
}
