import { freshStarts, statementTokens } from "./statements";
import { isName, isSymbol, isWord, plainName, tokenize, type Token } from "./tokens";

/** Finds out which tables a place in a query can use, and what may be written there. Works on unfinished queries. */

export interface TableRef {
    /** `["shop", "item"]`, without quotes. Empty for a subquery. */
    path: string[];
    tokens: Token[];
    alias?: string;
    /** For a subquery or a common table expression: its columns. Null when they are not all named. */
    columns?: string[] | null;
    /** A function that returns rows. */
    call?: boolean;
}
interface Scope { parent?: Scope; tables: TableRef[]; ctes: TableRef[]; /** Names given in a select list. */ aliases: string[] }

export type Clause =
    | "start" | "table" | "after table" | "columns" | "on" | "set" | "into columns" | "values" | "using" | "ddl" | "call" | "other";
interface State { scope: Scope; clause: Clause; /** The table that was joined last. */ joined?: TableRef; /** Not `FROM`: a whole condition can follow. */ join?: boolean }

interface Frame {
    scope: Scope; clause: Clause;
    /** `query`: a subquery, `list`: brackets that share the scope around them. */
    kind: "query" | "list";
    ref?: TableRef; join?: boolean;
    /** Gets the columns of this subquery when it ends. */
    result?: TableRef;
    /** Where its select list starts and ends. */
    list?: [number, number?];
    cte?: boolean; first?: string;
}

/** Words that follow a table, so they are not its alias. */
const NOT_ALIAS = new Set("on using where group order having limit offset fetch for union intersect except minus join inner left right full outer cross natural straight_join set values select window qualify returning into with when lateral tablesample use force ignore partition pivot unpivot option go as from by and or not default output format settings final prewhere sample array asof semi anti global update delete insert connect start".split(" "));
const has = (set: Set<string>, token?: Token) => token?.kind == "word" && set.has(token.text.toLowerCase());

export interface Analysis { tokens: Token[]; /** The state after each token. */ states: State[]; start: State }

export function analyse(tokens: Token[], dbType: string): Analysis {
    const root: Scope = { tables: [], ctes: [], aliases: [] };
    const stack: Frame[] = [{ scope: root, clause: "start", kind: "query" }], states: State[] = [];
    const top = () => stack.at(-1)!;
    const table = (frame: Frame, ref: TableRef) => { frame.scope.tables.push(ref); frame.ref = ref; frame.clause = "after table"; };
    const endList = (frame: Frame, at: number) => { if (frame.list && frame.list[1] == null) { frame.list[1] = at; frame.scope.aliases = labelsOf(tokens.slice(...frame.list), dbType).filter(name => name != null); } };

    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i], frame = top(), word = token.kind == "word" ? token.text.toLowerCase() : "", next = tokens[i + 1], previous = tokens[i - 1];
        const push = () => { const { scope, clause, ref, join } = top(); states.push({ scope, clause, joined: ref, join }); };

        if (isSymbol(token, "(")) {
            let at = i + 1;
            while (isSymbol(tokens[at], "(")) at++;
            if (isWord(tokens[at], "select", "with", "values") && !(frame.clause == "after table" && frame.ref?.path.length && !frame.cte && isWord(tokens[at], "values"))) {
                const result: TableRef | undefined = frame.cte ? frame.ref : frame.clause == "table" ? { path: [], tokens: [], columns: null } : undefined;
                if (result && !frame.cte) table(frame, result);
                stack.push({ scope: { parent: frame.scope, tables: [], ctes: [], aliases: [] }, clause: "start", kind: "query", result });
            } else if (frame.cte && frame.ref) { // with x (a, b) as
                const end = tokens.findIndex((other, j) => j > i && isSymbol(other, ")"));
                frame.ref.columns = tokens.slice(i + 1, end < 0 ? undefined : end).filter(isName).map(plainName);
                stack.push({ ...frame, clause: "other", kind: "list", cte: false });
            } else if (frame.clause == "after table" && frame.ref && frame.first == "into") stack.push({ ...frame, clause: "into columns", kind: "list" });
            else if (frame.clause == "after table" && frame.ref && !frame.ref.alias) { frame.ref.call = true; stack.push({ ...frame, clause: "columns", kind: "list" }); }
            else stack.push({ ...frame, kind: "list", list: undefined });
            push();
            continue;
        }
        if (isSymbol(token, ")")) {
            endList(frame, i);
            if (stack.length > 1) {
                stack.pop();
                if (frame.result && frame.result.columns == null && frame.list) frame.result.columns = namesOf(tokens.slice(...frame.list), dbType);
                const outer = top();
                if (frame.kind == "list" && frame.clause == "after table") Object.assign(outer, { ref: frame.ref, clause: "after table" }); // from (a join b)
                if (frame.clause == "using") outer.clause = "after table";
            }
            push();
            continue;
        }

        if (frame.cte && !["select", "insert", "update", "delete", "merge"].includes(word)) { // with a as (...), b as (...)
            if (isSymbol(token, ",")) frame.ref = undefined;
            else if (!frame.ref && isName(token) && word != "recursive") {
                frame.ref = { path: [plainName(token)], tokens: [token], columns: null };
                frame.scope.ctes.push(frame.ref);
            }
            push();
            continue;
        }

        const isTable = frame.clause == "table";
        if (isTable && isName(token) && !(word && ["only", "lateral", "table", "low_priority", "ignore", "overwrite", "select", "if", "exists"].includes(word)) && !isSymbol(previous, ".")) {
            const path = [token];
            while (isSymbol(tokens[i + 1], ".") && (isName(tokens[i + 2]) || isSymbol(tokens[i + 2], ".") && isName(tokens[i + 3]))) { // db..table
                states.push({ scope: frame.scope, clause: "table", join: frame.join });
                const step = isSymbol(tokens[i + 2], ".") ? 3 : 2;
                for (let j = 1; j < step; j++) states.push({ scope: frame.scope, clause: "table", join: frame.join });
                path.push(tokens[i += step]);
            }
            table(frame, { path: path.map(plainName), tokens: path });
            push();
            continue;
        }
        if (frame.clause == "after table" && frame.ref && !frame.ref.alias && (token.kind == "name" || isName(token) && !has(NOT_ALIAS, token)) && !isSymbol(previous, ".") && (previous == frame.ref.tokens.at(-1) || isWord(previous, "as") || isSymbol(previous, ")"))) {
            frame.ref.alias = plainName(token);
            push();
            continue;
        }
        if (isSymbol(token, ",") && frame.clause == "after table" && frame.first != "into") Object.assign(frame, { clause: "table", join: false });

        const inList = frame.kind == "list", isColumn = isSymbol(previous, ".") || isSymbol(next, ".");
        if (word && !isColumn) switch (word) {
            case "with": if (frame.clause == "start") frame.cte = true; break;
            case "select": case "insert": case "delete": case "merge": {
                if (inList) break;
                frame.cte = false;
                if (frame.scope.tables.length || frame.list) { // after a union, or the next statement where nothing has to be between them
                    endList(frame, i);
                    frame.scope = { parent: frame.scope.parent, tables: [], ctes: frame.scope.ctes, aliases: [] };
                    if (frame.list && frame.result && frame.result.columns == null) frame.result.columns = namesOf(tokens.slice(...frame.list), dbType);
                }
                frame.first = word;
                frame.ref = undefined;
                frame.clause = word == "select" ? "columns" : "other";
                if (word == "select") frame.list = [i + 1];
                break;
            }
            case "update":
                if (isWord(previous, "for", "key", "do", "no", "then")) { frame.clause = isWord(previous, "for", "no") ? "other" : "set"; break; }
                if (inList) break;
                if (isWord(previous, "on")) break; // on update cascade
                Object.assign(frame, { cte: false, first: word, clause: "table" });
                break;
            case "from":
                if (inList && frame.clause != "after table" || isWord(previous, "distinct")) break; // extract(year from x), is distinct from
                endList(frame, i);
                Object.assign(frame, { clause: "table", join: false });
                break;
            case "into":
                if (frame.first == "select") { endList(frame, i); frame.clause = "other"; } else Object.assign(frame, { clause: "table", first: frame.first == "merge" ? "merge" : "into" });
                break;
            case "overwrite": if (isWord(previous, "insert")) Object.assign(frame, { clause: "table", first: "into" }); break;
            case "join": case "straight_join": case "apply": Object.assign(frame, { clause: "table", join: word != "apply" }); break;
            case "using":
                if (frame.first == "delete" || frame.first == "merge") frame.clause = "table"; else if (frame.clause == "after table") frame.clause = "using";
                break;
            case "on": if (frame.clause == "after table") frame.clause = "on"; break;
            case "where": case "having": case "qualify": case "prewhere": endList(frame, i); if (!inList) frame.clause = "columns"; break;
            case "returning": case "output": frame.clause = "columns"; break;
            case "by": endList(frame, i); frame.clause = "columns"; break;
            case "set": if (frame.clause == "start") frame.clause = "other"; else if (!inList) frame.clause = "set"; break;
            case "values": if (!inList) frame.clause = "values"; break;
            case "left": case "right": case "inner": case "outer": case "full": case "cross": case "natural": if (frame.clause == "on") frame.clause = "after table"; break;
            case "limit": case "offset": case "fetch": case "window": case "for": case "option": case "union": case "intersect": case "except": case "minus":
                if (inList) break;
                endList(frame, i);
                frame.clause = "other";
                break;
            case "create": case "alter": case "drop": case "truncate": case "grant": case "revoke": case "rename": case "comment": if (frame.clause == "start") frame.clause = "ddl"; break;
            case "call": case "exec": case "execute": if (frame.clause == "start") frame.clause = "call"; break;
            case "explain": case "analyze": case "verbose": break; // the query follows
            case "describe": case "desc": if (frame.clause == "start") frame.clause = isWord(next, "select", "with", "insert", "update", "delete") ? "start" : "table"; break;
            default: if (frame.clause == "start") frame.clause = "other";
        }
        push();
    }
    for (const frame of stack) endList(frame, tokens.length);
    return { tokens, states, start: { scope: root, clause: "start" } };
}

/** What the columns of a select list are called. Null when there is a star, or one without a name. */
function namesOf(list: Token[], dbType: string): string[] | null {
    const names = labelsOf(list, dbType);
    return names.every(name => name != null) ? names : null;
}
function labelsOf(list: Token[], dbType: string): (string | null)[] {
    const names: (string | null)[] = [], ends: (Token | undefined)[][] = [[]];
    let depth = 0;
    for (const token of list) {
        if (isSymbol(token, ")", "]", "}")) depth--;
        if (!depth && isSymbol(token, ",")) ends.push([]);
        else ends.at(-1)!.push(depth || isSymbol(token, "(", ")") ? undefined : token);
        if (isSymbol(token, "(", "[", "{")) depth++;
    }
    for (const part of ends) {
        const last = part.at(-1), before = part.at(-2);
        const named = isName(last) && (part.length == 1 || part.length == 2 && isWord(before, "distinct", "all") || isSymbol(before, ".") || isWord(before, "as") || !before || before.kind != "symbol" && !isWord(before, "and", "or", "not", "is", "like", "in", "then", "else", "case", "when", "between")) && !(isWord(last, "end", "null") && !isWord(before, "as"));
        const first = dbType == "SqlServer" && isSymbol(part[1], "=") && isName(part[0]) ? part[0] : undefined;
        names.push(first ? plainName(first) : named ? plainName(last!) : null);
    }
    return names;
}

/** The tables of a scope and of the ones around it, the nearest first. A common table expression has its columns. */
export function visibleTables(scope: Scope): TableRef[] {
    const tables: TableRef[] = [];
    for (let at: Scope | undefined = scope; at; at = at.parent) tables.push(...at.tables.map(ref => resolve(ref, scope)));
    return tables;
}
const same = (a: string, b?: string) => a.toLowerCase() == b?.toLowerCase();
export function resolve(ref: TableRef, scope: Scope): TableRef {
    if (ref.path.length != 1) return ref;
    const cte = ctesOf(scope).find(({ path }) => same(path[0], ref.path[0]));
    return cte ? { ...ref, columns: cte.columns ?? null } : ref;
}
export function ctesOf(scope: Scope | undefined): TableRef[] {
    const found: TableRef[] = [];
    for (let at = scope; at; at = at.parent) found.push(...at.ctes);
    return found;
}
/** What a table is called in the rest of the query. */
export const nameOf = ({ alias, path }: TableRef) => alias ?? path.at(-1) ?? "";

/** The table whose name, alias or qualifier is at a position. Not `sure`: only a word that may be the name of one. */
export function tableAt(sql: string, offset: number, dbType: string): { path: string[]; from: number; to: number; sure: boolean } | undefined {
    const end = (token: Token) => token.at + token.text.length, isHit = (token: Token) => token.at <= offset && offset <= end(token) && isName(token);
    const tokens = statementTokens(sql, dbType).find(statement => statement.some(isHit));
    if (!tokens) return undefined;
    const at = tokens.findIndex(isHit), token = tokens[at];
    const { states } = analyse(tokens, dbType), { scope, clause } = states[at], isCte = (path: string[]) => path.length == 1 && ctesOf(scope).some(cte => same(cte.path[0], path[0]));
    const place = (first: Token, last: Token) => ({ from: first.at, to: end(last) });
    const ref = [...new Set(states.flatMap(state => state.scope.tables))].find(table => table.tokens.includes(token));
    if (ref) return ref.call || isCte(ref.path) ? undefined : { path: ref.path, ...place(ref.tokens[0], ref.tokens.at(-1)!), sure: true };
    if (!isSymbol(tokens[at - 1], ".")) {
        const named = visibleTables(scope).find(table => same(nameOf(table), plainName(token)));
        if (named) return named.columns !== undefined || named.call || !named.path.length ? undefined : { path: named.path, ...place(token, token), sure: true };
    }
    if (!["ddl", "other", "start", "after table", "table"].includes(clause)) return undefined;
    let first = at, last = at;
    while (isSymbol(tokens[first - 1], ".") && isName(tokens[first - 2])) first -= 2;
    while (isSymbol(tokens[last + 1], ".") && isName(tokens[last + 2])) last += 2;
    const path = tokens.slice(first, last + 1).filter((_, i) => i % 2 == 0).map(plainName);
    return isCte(path) ? undefined : { path, ...place(tokens[first], tokens[last]), sure: false };
}

export interface Place extends State {
    /** What is typed so far, and where it starts. */
    partial: string; from: number;
    /** The names before the dot. Empty when there is none. */
    qualifier: string[];
    previous?: Token;
    first?: Token;
}

/** What can be written at a position. Null inside of a text or a comment. */
export function placeAt(sql: string, offset: number, dbType: string): Place | null {
    const all = tokenize(sql, dbType);
    // a quote that is still open takes the rest of the query with it, up to the next one
    const open = all.find(({ kind, at, text }) => kind == "name" && at < offset && offset < at + text.length && /\s/.test(sql.slice(offset, at + text.length)));
    if (open) return placeAt(sql.slice(0, offset) + (open.text[0] == "[" ? "]" : open.text[0]) + " " + sql.slice(offset), offset, dbType);
    let from = 0, to = all.length;
    const fresh = freshStarts(all, sql, dbType);
    all.forEach((token, i) => {
        if (isSymbol(token, ";")) { if (token.at < offset) from = i + 1; else to = Math.min(to, i); }
        else if (fresh.has(i)) { if (token.at <= offset) from = i; else to = Math.min(to, i); }
    });
    const tokens = all.slice(from, to), before = tokens.filter(({ at }) => at < offset), last = before.at(-1), end = last ? last.at + last.text.length : from ? all[from - 1].at + all[from - 1].text.length : 0;
    if (/--|\/\*|^\s*#/.test(sql.slice(end, offset))) return null;
    const inside = !!last && end >= offset;
    if (inside && last.kind == "text" && (end > offset || last.text.length == 1 || last.text.at(-1) != last.text[0])) return null;
    if (inside && last.kind == "number") return null;
    const typing = inside && (last.kind == "word" || last.kind == "name");
    let at = before.length - (typing ? 1 : 0);
    const qualifier: string[] = [];
    while (isSymbol(before[at - 1], ".") && isName(before[at - 2])) { qualifier.unshift(plainName(before[at - 2])); at -= 2; }
    if (!qualifier.length && isSymbol(before[at - 1], ".")) return null;

    // the word that is being typed is no table yet, and hides no alias
    const { states, start } = analyse([...tokens.slice(0, at), ...tokens.slice(before.length)], dbType);
    return { ...at ? states[at - 1] : start, partial: typing ? sql.slice(last.at, offset) : "", from: typing ? last.at : offset, qualifier, previous: before[at - 1], first: tokens[0] };
}
