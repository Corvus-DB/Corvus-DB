import { ResultSet } from "./common";

/** Printed by the cli for sql NULL, so it cannot be confused with the text "NULL". */
export const NULL_MARK = "__corvusDB_null__";

const FIELD = new RegExp(`(?:"((?:[^"\\\\]|\\\\[^])*)"|(-?(?:\\d|Inf|NaN)[^\\s]*|${NULL_MARK}))( |\\r?\\n|$)`, "y");
const QUOTED_OR_COMMENT = /'[^']*'|"[^"]*"|`[^`]*`|--[^\n]*|\/\*[^]*?\*\//.source;
const TERMINATOR = new RegExp(`(${QUOTED_OR_COMMENT})|;[ \\t]*(?=\\S)`, "g");
/** A comment is only read as one: with two ways to read it, output that is no result takes forever. */
const STATEMENT = new RegExp(`(?:${QUOTED_OR_COMMENT}|(?!--|/\\*)[^;'"\`])*?;[ \\t]*(?:\\r?\\n|$)`, "y");

/** One statement per line: `.echo` prints whole lines, and it is what separates the result sets. */
export function onePerLine(query: string): string {
    return query.replace(/[;\s]+$/, "").replace(TERMINATOR, (_, skipped) => skipped ?? ";\n") + "\n;\n";
}

/**
 * Parse `sqlite3` output written with `.echo on`, `.mode tcl`, `.headers on`:
 * the statement, then a header row and data rows. Older versions quote every
 * field and escape non-ascii bytes as octal; newer ones leave numbers bare.
 */
export function parseResultSet(output: string): ResultSet {
    const resultSet: ResultSet = [];
    let pos = 0;
    while (pos < output.length) {
        STATEMENT.lastIndex = pos;
        const statement = STATEMENT.exec(output);
        if (!statement) break;
        pos = STATEMENT.lastIndex;

        const rows: string[][] = [];
        let row: string[] = [];
        for (; ;) {
            FIELD.lastIndex = pos;
            const field = FIELD.exec(output);
            if (!field) break;
            pos = FIELD.lastIndex;
            const value = field[2] ?? unescape(field[1]);
            row.push(value == NULL_MARK ? null : value);
            if (field[3] != " ") {
                rows.push(row);
                row = [];
            }
            if (pos >= output.length) break;
        }
        resultSet.push({ stmt: statement[0].trim(), header: rows.shift() || [], rows });
    }
    return resultSet;
}

const ESCAPES: { [char: string]: string } = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", a: "\x07" };

function unescape(text: string): string {
    return text.replace(/(?:\\[0-7]{3})+|\\([^])/g, (match, char) => {
        if (char) return ESCAPES[char] ?? char;
        const bytes = Buffer.from(match.slice(1).split("\\").map(octet => parseInt(octet, 8)));
        const decoded = bytes.toString("utf8");
        // not text: show binary data as hex
        return decoded.includes("\ufffd") ? bytes.toString("hex") : decoded;
    });
}
