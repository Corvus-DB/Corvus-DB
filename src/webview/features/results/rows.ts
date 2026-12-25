import { describeBytes } from "@/shared/cells";
import { bytesOf, hex, parseFilter, type Condition, type Filters, type Row, type Sort } from "@/shared/sql";

/** What a cell shows, and what editing it starts with. */
export function cellText(value: unknown): string {
    if (value == null) return "";
    const bytes = bytesOf(value);
    if (bytes) return bytes.length == 1 && bytes[0] <= 1 ? String(bytes[0]) : `0x${hex(bytes)}`; // a bit column, or a blob
    return typeof value == "object" ? JSON.stringify(value) : String(value);
}

const compare = (a: unknown, b: unknown) => {
    if (a == null || b == null) return a == b ? 0 : a == null ? -1 : 1;
    const [x, y] = [Number(a), Number(b)];
    return isNaN(x) || isNaN(y) ? cellText(a).localeCompare(cellText(b)) : x - y;
};

const like = (pattern: string) => new RegExp(`^${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, "[^]*").replace(/_/g, "[^]")}$`, "i");

function matches({ operator, value, values }: Condition, cell: unknown): boolean {
    switch (operator) {
        case "IN": return values!.some(one => one == null ? cell == null : cell != null && compare(cell, one) == 0);
        case "IS": return cell == null;
        case "IS NOT": return cell != null;
        case "LIKE": return cell != null && like(value!).test(cellText(cell));
        case "NOT LIKE": return cell != null && !like(value!).test(cellText(cell));
    }
    if (cell == null) return false;
    const order = compare(cell, value);
    return { "=": order == 0, "<>": order != 0, "<": order < 0, "<=": order <= 0, ">": order > 0, ">=": order >= 0 }[operator] ?? true;
}

/** Indexes of the rows to show. Filters and sort are only given when the server cannot apply them. */
export function visibleRows(rows: readonly Row[], search: string, filters: Filters = {}, sort: Sort | null = null): number[] {
    const needle = search.trim().toLowerCase();
    const conditions = Object.entries(filters).flatMap(([name, text]) => { const condition = parseFilter(text); return condition ? [{ name, condition }] : []; });
    const found = rows.flatMap((row, index) =>
        conditions.every(({ name, condition }) => matches(condition, row[name])) && (!needle || Object.values(row).some(value => cellText(value).toLowerCase().includes(needle))) ? [index] : []);
    return sort ? found.sort((a, b) => compare(rows[a][sort.column], rows[b][sort.column]) * (sort.descending ? -1 : 1)) : found;
}

/** Wide enough for the header and most of the first rows. */
export function columnWidth(name: string, type: string | undefined, rows: readonly Row[], max = 340): number {
    const longest = rows.slice(0, max > 1000 ? undefined : 50).reduce((length, row) => Math.max(length, (describeBytes(row[name]) ?? cellText(row[name])).slice(0, max / 7).length), 0);
    return Math.round(Math.min(max, Math.max(90, name.length * 8 + 46, Math.min(type?.length ?? 0, 24) * 6.5 + 34, longest * 7.4 + 18)));
}

/** The values of a column with how often they occur, the most frequent first. */
export function distinctValues(rows: readonly Row[], name: string): { value: string | null; count: number }[] {
    const counts = new Map<string | null, number>();
    for (const row of rows) {
        const value = row[name] == null ? null : cellText(row[name]);
        counts.set(value, (counts.get(value) ?? 0) + 1);
    }
    return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || cellText(a.value).localeCompare(cellText(b.value), undefined, { numeric: true }));
}

/** The line that closes what a line opens. */
export function foldsOf(lines: readonly string[]): Map<number, number> {
    const ends = new Map<number, number>(), open: number[] = [];
    lines.forEach((line, i) => {
        if (/^\s*[}\]],?$/.test(line)) ends.set(open.pop()!, i);
        else if (/[{[]$/.test(line)) open.push(i);
    });
    return ends;
}
