import { isSql } from "./servers";
import { isSymbol, isWord, tokenize, type Token } from "./tokens";

const END = "[^\\S\\n]*(?:;|\\n|--|$)", NAME = "(?:\"[^\"]*\"|`[^`]*`|\\[[^\\]]*\\]|[^\\s(\"`[]+)";
const CTE = `with\\s+(?:recursive\\s+)?${NAME}\\s*(?:\\([^()]*\\)\\s*)?as\\b`;
const at = (...patterns: string[]) => new RegExp(`(?:${patterns.join("|")})`, "iy");

/** The first words of a statement, with enough after them that no clause of another one looks the same: `UPDATE a = 1`, `USE INDEX (a)`, `WITH ROLLUP`, `DESC LIMIT 1`. SCOPE_IDENTITY only knows the INSERT it is sent with. */
const STARTS = at("select\\b(?!\\s+scope_identity\\b)", CTE, "insert\\s+(?!on\\b|values\\b)[^\\s(]", "replace\\s+into\\b", "merge\\s+into\\b",
    "update\\s+(?!(?:on|of|or|set|cascade|restrict)\\b)[^\\s=,]+\\s+[^\\s=]", "delete\\s+(?!(?:where|on|in|or|cascade|restrict)\\b)[^\\s,=]",
    "(?:create|alter|drop|grant|revoke|pragma)\\s+\\w", "truncate\\s+(?!(?:sub)?partition\\b)[^\\s(]", "(?:optimize|rename)\\s+table\\b", "comment\\s+on\\b", "refresh\\s+materialized\\b",
    "show[^\\S\\n]+\\w", "explain\\b", `desc(?:ribe)?[^\\S\\n]+(?!(?:limit|nulls|offset|fetch|for|union)\\b)[^\\s,;()]+${END}`, `analy[sz]e[^\\S\\n]+(?:table[^\\S\\n]+)?[^\\s(;]+${END}`, "vacuum\\b",
    `use[^\\S\\n]+(?!(?:index|key)\\b)[^\\s(;]+${END}`, "set\\s+\\S", "call\\s+[^\\s(]", "exec(?:ute)?\\s+(?!(?:on|as|function|procedure)\\b)[^\\s(]",
    `(?:commit|rollback)(?:\\s+(?:work|tran|transaction))?${END}`, "start\\s+transaction\\b", "begin\\s+(?:work|tran|transaction)\\b");
/** Statements with others inside of them. */
const BODIES = at("(?:create|alter)\\s+(?:(?!(?:table|view|index|database|schema|user|role|sequence|type|domain|extension|materialized)\\b)\\S+\\s+){0,6}?(?:function|procedure|proc|trigger|event|package|rule|task|type\\s+body)\\b", "insert\\s+(?:all|first)\\b");
/** The start of a script whose parts belong together. `IF EXISTS name` is only a part of a DROP. */
const CONTROL = at("begin\\b(?!\\s+(?:work|tran|transaction)\\b)", "declare\\b", "while\\b", "go\\b", "if\\b(?!\\s+(?:not\\s+)?exists\\s+[^\\s(])");
const WITH = at(CTE);
/** After these a statement goes on. */
const UNFINISHED = ["union", "all", "distinct", "except", "intersect", "minus", "as", "for", "on", "then", "else", "when", "case", "do", "instead", "from", "by", "select", "where", "having", "and", "or", "not", "in", "into", "like", "between", "join", "using", "set", "values", "to", "of", "key", "before", "after"];

/**
 * The indexes of the words that begin a statement although the one before has no semicolon: they are on a new line, and what is before them is complete.
 * When in doubt there is none, and the text stays in one piece, as it does for functions, procedures, triggers and blocks.
 */
export function freshStarts(tokens: readonly Token[], sql: string, dbType: string): Set<number> {
    const found = new Set<number>();
    if (!isSql(dbType)) return found; // cypher begins its clauses with the same words
    const is = (pattern: RegExp, token: Token) => { pattern.lastIndex = token.at; return pattern.test(sql); };
    /** `waits` for the query of an INSERT, WITH, EXPLAIN or CREATE TABLE. */
    let begin = 0, depth = 0, splits = false, waits: "" | "query" | "table" = "";

    /** Whether the statement may end before this token. */
    const complete = (i: number) => {
        const last = tokens[i - 1], first = tokens[begin];
        if (last.kind == "symbol" && !isSymbol(last, ")", "]", "}", "?")) return false;
        if (i - begin == 1) return isWord(last, "commit", "rollback", "vacuum");
        if (isWord(last, "name") && isWord(tokens[i - 2], "by") && isWord(tokens[i - 3], "union", "all")) return false; // DuckDB
        return isWord(first, "set") || !isWord(last, ...UNFINISHED); // SET NOCOUNT ON
    };
    /** Whether it is a clause of the statement it would end. */
    const belongs = (i: number) => {
        const [first, second] = tokens.slice(begin, begin + 2), token = tokens[i];
        if (isWord(token, "set")) return isWord(first, "update", "merge", "insert", "replace", "alter", "create", "with", "explain");
        if (!isWord(first, "alter")) return false;
        return isWord(token, "grant", "revoke") && isWord(second, "default")
            || isWord(token, "alter", "drop") && !(isWord(second, "table") && isWord(tokens[i + 1], "table", "view", "database", "schema", "function", "procedure", "sequence", "type", "user", "role"));
    };

    tokens.forEach((token, i) => {
        if (isSymbol(token, ";")) { begin = i + 1; depth = 0; return; }
        if (isSymbol(token, "(")) { depth++; if (waits == "table") waits = ""; }
        if (isSymbol(token, ")")) depth = Math.max(0, depth - 1);
        if (i != begin && (depth || token.kind != "word")) return;
        if (i != begin && splits && !waits && complete(i)) {
            if (is(CONTROL, token)) splits = false;
            else if (is(STARTS, token) && !belongs(i) && sql.slice(tokens[i - 1].at + tokens[i - 1].text.length, token.at).includes("\n")) found.add(begin = i);
        }
        if (i == begin) {
            splits = token.kind == "word" && (isWord(token, "with") || is(STARTS, token)) && !is(BODIES, token);
            waits = isWord(token, "with", "insert", "replace", "explain") ? "query" : "";
        } else if (isWord(token, "with") && is(WITH, token)) waits = "query";
        else if (isWord(token, "table") && isWord(tokens[begin], "create") && i - begin < 5) waits = "table";
        else if (waits && isWord(token, "select", "values", "value", "set", "update", "delete", "merge", "exec", "execute", "call") || waits == "table" && isWord(token, "like", "clone")) waits = "";
    });
    return found;
}

/** The words of each statement. One ends at a semicolon, or where the next one clearly begins. */
export function statementTokens(sql: string, dbType: string): Token[][] {
    const statements: Token[][] = [[]], tokens = tokenize(sql, dbType), fresh = freshStarts(tokens, sql, dbType);
    tokens.forEach((token, i) => {
        if (isSymbol(token, ";")) statements.push([]);
        else if (fresh.has(i)) statements.push([token]);
        else statements.at(-1)!.push(token);
    });
    return statements.filter(statement => statement.length);
}
