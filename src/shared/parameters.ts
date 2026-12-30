import { serverOf } from "./servers";
import { isSql, quoteText } from "./sql";
import { statementTokens } from "./statements";
import { isSymbol, isWord, type Token } from "./tokens";

/** Values that are left open in a query: `WHERE id = :id`. */

interface Parameter { name: string; from: number; to: number; /** `IN (:ids)` takes several, with commas between them. */ list: boolean }

/** What is typed for each. */
export type Values = Record<string, string>;

/** From here on names are those of a program, not of tables and parameters. ponytail: the rest of the script counts as its body */
export function startsBody([first, ...more]: Token[]): boolean {
    if (isWord(first, "create", "alter")) return more.slice(0, 12).some(token => isWord(token, "trigger", "procedure", "proc", "function", "package", "event"));
    return isWord(first, "declare", "do", "delimiter") || isWord(first, "begin") && !!more.length && !isWord(more[0], "transaction", "tran", "work", "isolation", "read", "deferred", "immediate", "exclusive");
}

function parametersOf(sql: string, dbType: string): Parameter[] {
    const found: Parameter[] = [];
    if (!isSql(dbType)) return found;
    for (const tokens of statementTokens(sql, dbType)) {
        if (startsBody(tokens)) break;
        tokens.forEach((token, i) => {
            const name = tokens[i + 1], before = tokens[i - 1];
            if (!isSymbol(token, ":") || name?.kind != "word" || name.at != token.at + 1 || !/^[\p{L}_]/u.test(name.text)) return;
            if (before && before.at + before.text.length == token.at && (before.kind != "symbol" || isSymbol(before, "[", "]", ")", "}", "?", ":"))) return; // a[1:n], json:path
            found.push({ name: name.text, from: token.at, to: name.at + name.text.length, list: isSymbol(before, "(") && isWord(tokens[i - 2], "in") && isSymbol(tokens[i + 2], ")") });
        });
    }
    return found;
}

/** Each name once, in the order they are asked for. */
export const parametersIn = (sql: string, dbType: string) => [...new Set(parametersOf(sql, dbType).map(({ name }) => name))];
export const isList = (sql: string, name: string, dbType: string) => parametersOf(sql, dbType).some(parameter => parameter.name == name && parameter.list);

export function fillIn(sql: string, values: Values, dbType: string): string {
    for (const { name, from, to, list } of parametersOf(sql, dbType).reverse()) if (name in values) sql = sql.slice(0, from) + valueOf(values[name], dbType, list) + sql.slice(to);
    return sql;
}

/** Numbers, true, false and null are what they look like. Everything else is text, and so is whatever stands in quotes. */
function valueOf(typed: string, dbType: string, list: boolean): string {
    const text = typed.trim(), parts = list ? text.match(/'(?:[^']|'')*'(?=\s*(?:,|$))|[^,]+/g) ?? [] : [text];
    return parts.map(part => part.trim()).filter(part => part || !list).map(part => {
        if (/^-?(0|[1-9]\d*)(\.\d+)?$/.test(part) || /^null$/i.test(part)) return part;
        if (/^(true|false)$/i.test(part)) return serverOf(dbType).family == "mssql" ? String(+/^true$/i.test(part)) : part;
        return quoteText(/^'[^]*'$/.test(part) && part.length > 1 ? part.slice(1, -1).replaceAll("''", "'") : part, dbType);
    }).join(", ") || "NULL";
}
