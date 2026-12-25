import { useMemo, useState, type ReactNode } from "react";
import { Checkbox, Icon } from "./controls";

export interface TableColumn<T> {
    id: string;
    label: string;
    /** What the column sorts by, and shows unless `render` is given. */
    value?: (row: T) => string | number | boolean | null | undefined;
    render?: (row: T) => ReactNode;
    width?: string;
}

interface DataTableProps<T> {
    columns: readonly TableColumn<T>[];
    rows: readonly T[];
    rowKey: (row: T, index: number) => string | number;
    empty: ReactNode;
    /** Turns on checkboxes. */
    selection?: { selected: ReadonlySet<string | number>; onChange: (selected: Set<string | number>) => void };
}

const compare = (a: unknown, b: unknown) => typeof a == "number" && typeof b == "number" ? a - b : String(a ?? "").localeCompare(String(b ?? ""), undefined, { numeric: true });

/** A sortable table for lists of a few hundred rows. Query results use the virtual grid instead. */
export function DataTable<T>({ columns, rows, rowKey, empty, selection }: DataTableProps<T>) {
    const [sort, setSort] = useState<{ id: string; descending: boolean } | null>(null);
    const sorted = useMemo(() => {
        const keyed = rows.map((row, index) => ({ row, key: rowKey(row, index) }));
        const value = columns.find(({ id }) => id == sort?.id)?.value;
        return value ? keyed.sort((a, b) => compare(value(a.row), value(b.row)) * (sort!.descending ? -1 : 1)) : keyed;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- rowKey is a pure function
    }, [rows, columns, sort]);
    if (!rows.length) return <>{empty}</>;
    const toggle = (id: string) => setSort(sort?.id != id ? { id, descending: false } : sort.descending ? null : { id, descending: true });
    const chosen = selection?.selected.size ?? 0;
    return (
        <div className="table-wrap">
            <table className="table">
                <thead><tr>
                    {selection && <th className="check"><Checkbox hideLabel label="Select all" checked={chosen == rows.length} indeterminate={chosen > 0 && chosen < rows.length}
                        onChange={all => selection.onChange(new Set(all ? sorted.map(({ key }) => key) : []))} /></th>}
                    {columns.map(({ id, label, value, width }) => (
                        <th key={id} style={{ width }} aria-sort={sort?.id == id ? sort.descending ? "descending" : "ascending" : undefined}>
                            {value ? <button type="button" onClick={() => toggle(id)}>{label}{sort?.id == id && <Icon name={sort.descending ? "arrow-down" : "arrow-up"} />}</button> : label}
                        </th>
                    ))}
                </tr></thead>
                <tbody>
                    {sorted.map(({ row, key }) => (
                        <tr key={key}>
                            {selection && <td className="check"><Checkbox hideLabel label="Select row" checked={selection.selected.has(key)} onChange={on => {
                                const next = new Set(selection.selected);
                                if (on) next.add(key); else next.delete(key);
                                selection.onChange(next);
                            }} /></td>}
                            {columns.map(({ id, render, value }) => <td key={id}>{render ? render(row) : String(value?.(row) ?? "")}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
