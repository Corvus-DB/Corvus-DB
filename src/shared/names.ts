import { startsBody } from "./parameters";
import { analyse, nameOf, resolve, visibleTables, type TableRef } from "./scope";
import { RESERVED } from "./sql";
import { statementTokens } from "./statements";
import { isName, isSymbol, isWord, plainName, type Token } from "./tokens";

/** Which names of a script have to be tables or columns. What could be something else is left out: a wrong warning is worse than none. */

interface Spot { from: number; to: number }
export interface TableCheck extends Spot { path: string[]; /** As it is written. */ text: string }
/** Has to be a column of one of the tables. No tables: its `alias` belongs to none of the query. */
export interface ColumnCheck extends Spot { name: string; tables: TableRef[]; alias?: string }

const READS = ["select", "with", "insert", "update", "delete", "explain"];
/** An operand follows these. */
const BEFORE_SYMBOLS = [",", "(", "=", "<", ">", "<=", ">=", "<>", "!=", "+", "-", "*", "/", "%", "||"], BEFORE_WORDS = ["select", "distinct", "where", "and", "or", "not", "by", "on", "having", "when", "then", "else", "between", "like", "case", "set"];
const isOperand = (before?: Token) => isSymbol(before, ...BEFORE_SYMBOLS) || isWord(before, ...BEFORE_WORDS);
/** Words without brackets or quotes that are no columns: units of time, types, constants and what goes with a clause. */
const OTHER = new Set(("microsecond millisecond second minute hour day week month quarter year decade century epoch dow doy isodow isoyear weekday dayofyear iso_week yy yyyy qq mm dd dy wk ww hh mi ss ms mcs ns "
    + "int integer bigint smallint tinyint char varchar nchar nvarchar text decimal numeric float double real bit boolean bool blob date time timestamp timestamptz datetime datetime2 json jsonb uuid signed unsigned binary varbinary money bytea "
    + "interval row array exists unbounded preceding following current sysdate systimestamp rownum level both top percent ties nulls first last nowait rollup cube grouping sets conflict duplicate nothing next prior "
    + "ctid xmin xmax cmin cmax tableoid oid rowid _rowid_ sql_calc_found_rows sql_no_cache straight_join high_priority sql_big_result sql_small_result new old excluded inserted deleted").split(" "));
const RECORDS = new Set("new old excluded inserted deleted".split(" "));

export function checksIn(sql: string, dbType: string): { tables: TableCheck[]; columns: ColumnCheck[] } {
    const tables: TableCheck[] = [], columns: ColumnCheck[] = [];
    /** What the script makes itself. */
    const made = new Set<string>(), make = (tokens: Token[]) => { for (const token of tokens) if (isName(token)) made.add(plainName(token).toLowerCase()); };
    const spot = (first: Token, last = first): Spot => ({ from: first.at, to: last.at + last.text.length });

    for (const tokens of statementTokens(sql, dbType)) {
        if (startsBody(tokens)) break;
        const first = tokens.find(token => !isSymbol(token, "("));
        if (!isWord(first, ...READS)) { make(tokens); continue; }
        const { states } = analyse(tokens, dbType), seen = new Set<TableRef>();
        tokens.forEach((token, i) => { if (isWord(token, "into") && !isWord(first, "insert")) make([tokens[i + 1], ...isSymbol(tokens[i + 2], ".") ? [tokens[i + 3]] : []].filter(Boolean)); }); // select into

        for (const { scope } of states) for (const ref of scope.tables) {
            if (seen.has(ref)) continue;
            seen.add(ref);
            const { path, call, tokens: parts } = ref;
            if (path.length && !call && resolve(ref, scope).columns === undefined && !/^[#@]/.test(path.at(-1)!) && !made.has(path.at(-1)!.toLowerCase())) tables.push({ path, text: parts.map(({ text }) => text).join("."), ...spot(parts[0], parts.at(-1)) });
        }

        // names for what is selected: they do not stand where an operand does, but for `total = 1` on SQL Server
        const given = new Set(tokens.filter((token, i) => isName(token) && i && (!isOperand(tokens[i - 1]) && !isSymbol(tokens[i - 1], ".") || dbType == "SqlServer" && (isWord(tokens[i - 1], "select", "top") || isSymbol(tokens[i - 1], ",")) && isSymbol(tokens[i + 1], "="))).map(token => plainName(token).toLowerCase()));
        tokens.forEach((token, i) => {
            const { scope, clause, joined } = states[i], before = tokens[i - 1], after = tokens[i + 1], name = isName(token) ? plainName(token) : "";
            if (!name || /^[$#@]/.test(name) || made.has(name.toLowerCase()) || isSymbol(after, "(", ".", ":=") || isSymbol(after, "=") && isSymbol(tokens[i + 2], ">") && tokens[i + 2].at == after.at + 1) return;
            if (clause == "into columns") { if (joined && isSymbol(before, "(", ",")) columns.push({ name, tables: [joined], ...spot(token) }); return; }
            if (clause != "columns" && clause != "on" && clause != "set") return;
            const all = visibleTables(scope), is = (ref: TableRef, text: string) => nameOf(ref).toLowerCase() == text.toLowerCase();
            if (isSymbol(before, ".")) {
                const owner = tokens[i - 2];
                if (!isName(owner) || isSymbol(tokens[i - 3], ".")) return;
                const alias = plainName(owner), ref = all.find(table => is(table, alias));
                if (ref?.call) return;
                if (ref) columns.push({ name, tables: [ref], ...spot(token) });
                else if (all.length && !isWord(first, "insert") && !RECORDS.has(alias.toLowerCase()) && !made.has(alias.toLowerCase())) columns.push({ name, tables: [], alias, ...spot(owner) });
                return;
            }
            if (!isOperand(before) || after?.kind == "text" || token.kind == "word" && (RESERVED.test(name) || OTHER.has(name.toLowerCase()))) return;
            if (!all.length || all.some(table => is(table, name) || table.call) || given.has(name.toLowerCase())) return;
            columns.push({ name, tables: all, ...spot(token) });
        });
    }
    return { tables, columns };
}

/** The name that was probably meant. */
export function closest(name: string, names: string[]): string | undefined {
    const text = name.toLowerCase();
    let best: string | undefined, least = Math.max(1, Math.floor(text.length / 3)) + 1;
    for (const other of names) {
        const steps = distance(text, other.toLowerCase());
        if (steps < least && steps < text.length) [best, least] = [other, steps];
    }
    return best;
}
/** How many letters have to be changed, added, left out or swapped with the next. */
function distance(a: string, b: string): number {
    let above: number[] = [], row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const next = [i];
        for (let j = 1; j <= b.length; j++) {
            next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + Number(a[i - 1] != b[j - 1]));
            if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) next[j] = Math.min(next[j], above[j - 2] + 1);
        }
        [above, row] = [row, next];
    }
    return row[b.length];
}
