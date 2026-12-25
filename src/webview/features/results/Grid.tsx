import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { blobOf, describeBytes, formatJson, isJson, isMoment, kindOf, pickable, withPicked, yesOrNo, type Kind } from "@/shared/cells";
import { linkOf } from "@/shared/links";
import { isNumeric } from "@/shared/sql";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Checkbox, Empty, Icon, IconButton, Menu, type MenuItem, type Point } from "../../ui";
import { cx } from "../../ui/cx";
import { toast } from "../../app/toasts";
import type { RowForm } from "./RowDialog";
import { cellText, columnWidth } from "./rows";
import { useSelection } from "./selection";
import { undoKey, useUndo } from "./undo";
import {
    canInsert, cellsEdited, checkCells, cellsOf, chosenCells, columnMoved, columnResized, copyAs, copyRows, deleteRows, fillCells, filledCells, isEditable, isInside, kindAt, openRelated, refine, refusal, relatedTo, saveEdits, selectColumns, selectInputs, tabChanged, undone, valueAt,
    type Chosen, type ColumnInfo, type Position, type ResultTab, type Style,
} from "./slice";

export type Ask = { kind: "cell"; row: number; column: string; /** What is entered goes into all selected cells. */ many?: boolean } | { kind: "values"; column: string };
interface GridProps { tab: ResultTab; visible: readonly number[]; onEditRow: (form: RowForm) => void; onAsk: (ask: Ask) => void }

/** Shows the rows of a result. Only the cells on screen are rendered. */
export function Grid({ tab, visible, onEditRow, onAsk }: GridProps) {
    const dispatch = useAppDispatch(), style = useAppSelector(state => state.results.style);
    const { id, edits, selected, added, cells: range, expanded, search } = tab, result = tab.result!, { rows } = result;
    const editable = isEditable(tab), ROW = style.rowHeight, HEAD = 41 + (style.types ? 14 : 0) + (style.comments ? 14 : 0), EDGE = style.rowNumbers ? 88 : 48;
    const scroller = useRef<HTMLDivElement>(null);
    /** The open editor. `touched` when its text is not what the cell had. */
    const [editor, setEditor] = useState<{ text: string; original: string; typed: boolean; touched: boolean } | null>(null);
    const [menu, setMenu] = useState<{ at: Point; items: MenuItem[] } | null>(null);
    const { many, setCells, ...selection } = useSelection(tab);
    const shift = useRef(false), lastTicked = useRef(0);

    const names = selectColumns(tab), inputs = selectInputs(tab);
    const info = useMemo(() => new Map(result.columns.map(column => [column.name, column])), [result.columns]);
    const automatic = useMemo(() => new Map(result.fields.map(({ name }) => [name, columnWidth(name, style.types ? info.get(name)?.type : undefined, rows, style.maxColumnWidth) + (rows.slice(0, 50).some(row => linkOf(row[name])) ? LINK : 0)])),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- widths stay when another page is loaded
        [info, result.fields, style.maxColumnWidth, style.types]);
    const widths = names.map(name => tab.widths[name] ?? (automatic.get(name) ?? 90) + (tab.foreignKeys[name] ? LINK : 0));
    const frozen = names.filter(name => tab.frozen.includes(name)).length;
    const lefts = widths.slice(0, frozen).map((_, i) => widths.slice(0, i).reduce((sum, width) => sum + width, EDGE));
    const gutter = widths.slice(0, frozen).reduce((sum, width) => sum + width, EDGE);
    const detail = Math.min(names.length, 10) * 20 + 10;

    const heightOf = (position: number) => expanded.includes(visible[position]) ? ROW + detail : ROW;
    const down = useVirtualizer({ count: visible.length, getScrollElement: () => scroller.current, estimateSize: heightOf, overscan: 12, scrollPaddingStart: HEAD });
    const across = useVirtualizer({ count: names.length - frozen, horizontal: true, getScrollElement: () => scroller.current, estimateSize: index => widths[index + frozen], overscan: 4, scrollPaddingStart: gutter, paddingStart: gutter });
    const layout = widths.join() + frozen;
    useEffect(() => { across.measure(); }, [across, layout]);
    useEffect(() => { down.measure(); }, [down, ROW, expanded, visible]);
    useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [rows, added.length]);

    /** The columns on screen: the frozen ones in the gutter, the others behind it. */
    const pinned = lefts.map((left, index) => ({ index, left, width: widths[index] }));
    const flowing = across.getVirtualItems().map(({ index, start, size }) => ({ index: index + frozen, left: start, width: size }));
    const width = across.getTotalSize();
    const cursor = range?.to;
    const isOpen = (row: number) => editable || added.includes(row);
    const filterBy = (name: string, text: string) => dispatch(refine(id, { filters: { ...tab.filters, [name]: text } }));
    const setSelected = (next: number[]) => dispatch(tabChanged({ id, selected: next, ...many && { cells: null } }));
    const select = (to: Position, extend = false) => {
        selection.select(to, extend);
        setEditor(null);
    };
    const focus = () => scroller.current?.focus();
    const move = (rowBy: number, columnBy: number, extend = false) => {
        const row = Math.max(0, Math.min(visible.length - 1, (cursor?.row ?? 0) + rowBy)), column = Math.max(0, Math.min(names.length - 1, (cursor?.column ?? 0) + columnBy));
        select({ row, column }, extend);
        down.scrollToIndex(row);
        if (column >= frozen) across.scrollToIndex(column - frozen);
    };
    const filled = editor && filledCells(tab), fillsMany = !!filled && filled.rows.length * filled.columns.length > 1;
    const startEditing = (typed?: string, at = cursor!) => {
        const original = cellText(valueAt(tab, visible[at.row], names[at.column]));
        setEditor({ text: typed ?? original, original, typed: typed != null, touched: typed != null });
    };
    /** Opens the editor that fits the value. `typed` is the key that was pressed on the cell. */
    const edit = (at: Position, typed?: string) => {
        const row = visible[at.row], column = names[at.column], kind = kindAt(tab, row, column), no = refusal(tab, row, column);
        if (!isOpen(row) || kind == "bytes" && no && typed == null) onAsk({ kind: "cell", row, column });
        else if (no) dispatch(toast(no, "info"));
        else if (kind == "choice" && inputs.get(column)!.choices?.length) pick(row, column);
        else if (typed != null) startEditing(typed);
        else if (kind == "bool") dispatch(checkCells(id, yesOrNo(valueAt(tab, row, column)) !== true));
        else if (LARGE.includes(kind)) onAsk({ kind: "cell", row, column, many: true });
        else startEditing(undefined, at);
    };
    /** Lists the values that a column can have, below the cell with the cursor. */
    const pick = (row: number, column: string) => {
        const { choices, nullable } = inputs.get(column)!, now = valueAt(tab, row, column), { left: x, bottom: y } = (scroller.current!.querySelector(".cell.active") ?? scroller.current!).getBoundingClientRect();
        const item = (label: string, value: string | null): MenuItem => ({ label, icon: now === value ? "check" : undefined, run: () => dispatch(fillCells(id, value)) });
        setMenu({ at: { x, y }, items: [...choices!.map(choice => item(choice || "(empty)", choice)), ...nullable ? ["separator" as const, item("NULL", null)] : []] });
    };
    /** The button of a cell for what its text editor cannot do. */
    const toolOf = (row: number, column: string, kind: Kind, value: unknown, at: Position, active: boolean): ReactNode => {
        const button = (icon: string, label: string, run: () => void) => <IconButton key="tool" icon={icon} className="cell-tool" label={label} tabIndex={-1} onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onClick={run} />;
        if (kind == "bytes" && value != null) return button("cloud-download", "Download…", () => download(column, value));
        if (!active || editor) return null;
        const open = isOpen(row) && !refusal(tab, row, column);
        if (kind == "json" || kind == "array") return button("json", `${open ? "Edit" : "Show"} as JSON`, () => edit(at));
        if (!open) return null;
        if (kind == "choice" || kind == "choices") return button("chevron-down", "Choose", () => edit(at));
        if (isMoment(kind)) return <DatePick key={`${row}.${column}`} kind={kind} value={cellText(value)} onPick={(next, again) => dispatch(fillCells(id, next, again))} onLeave={way => { focus(); if (way) dispatch(undone({ id, redo: way == "redo" })); }} />;
        return cellText(value).length > 60 ? button("screen-full", "Edit in a larger field", () => onAsk({ kind: "cell", row, column, many: true })) : null;
    };
    const download = (name: string, value: unknown) => { const data = blobOf(value); dispatch(toHost("saveCell", { name, value: data ? { type: "Buffer", data } : value }, id)); };
    const commit = () => {
        if (!editor?.touched) { setEditor(null); return; }
        const row = visible[cursor!.row], column = names[cursor!.column], value = editor.text;
        if (fillsMany) dispatch(fillCells(id, value));
        else if (value !== cellText(valueAt(tab, row, column)) || added.includes(row)) dispatch(cellsEdited({ id, edits: [{ row, column, value }] }));
        setEditor(null);
    };
    const tick = (position: number, on: boolean) => {
        const [a, b] = shift.current ? [lastTicked.current, position].sort((x, y) => x - y) : [position, position];
        const chosen = visible.slice(a, b + 1);
        lastTicked.current = position;
        setSelected(on ? [...new Set([...selected, ...chosen])] : selected.filter(row => !chosen.includes(row)));
    };

    const onKeyDown = (event: KeyboardEvent) => {
        if (event.target != scroller.current) return;
        const command = event.metaKey || event.ctrlKey, page = Math.max(1, Math.floor((scroller.current!.clientHeight - HEAD) / ROW) - 1);
        const steps: Record<string, [number, number]> = {
            ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1], PageDown: [page, 0], PageUp: [-page, 0], Tab: [0, event.shiftKey ? -1 : 1],
            Home: command ? [-visible.length, 0] : [0, -names.length], End: command ? [visible.length, 0] : [0, names.length],
        };
        const row = cursor && visible[cursor.row];
        const way = undoKey(event);
        if (way) {
            dispatch(undone({ id, redo: way == "redo" }));
            event.stopPropagation(); // VS Code would undo in a file
        } else if (steps[event.key] && (event.key != "Tab" || cursor)) move(...steps[event.key], event.shiftKey && event.key != "Tab");
        else if (command && event.key == "a") { if (visible.length) setCells({ from: { row: 0, column: 0 }, to: { row: visible.length - 1, column: names.length - 1 } }); }
        else if (event.key == "Escape") dispatch(tabChanged({ id, cells: null, selected: [] }));
        else if (command && event.key == "c" && !getSelection()?.toString() && (selected.length || cursor)) copy();
        else if (event.key == "Delete" && selected.length && (editable || selected.every(isOpen))) dispatch(deleteRows(id, selected));
        else if (row == null) return;
        else if (event.key == " ") tick(cursor!.row, !selected.includes(row));
        else if (!isOpen(row)) {
            if (event.key == "Enter" || event.key == "F2") onAsk({ kind: "cell", row, column: names[cursor!.column] });
            else if (event.key.length == 1 && !command && !event.altKey) dispatch(tabChanged({ id, notice: { kind: "info", text: "These rows cannot be changed: the query needs a single table, with its primary key among the columns if it has one." } }));
            else return;
        } else if (event.key == "Enter" || event.key == "F2") edit(cursor!);
        else if (event.key == "Delete" || event.key == "Backspace") dispatch(fillCells(id, null));
        else if (command && event.key == "v") dispatch(toHost("paste", undefined, id));
        else if (event.key.length == 1 && !command && !event.altKey) edit(cursor!, event.key);
        else return;
        event.preventDefault();
    };

    /** The ticked rows, or the selected cells. */
    const target = (): Chosen => selected.length ? { rows: visible.filter(row => selected.includes(row)), columns: names } : chosenCells(tab);
    const copy = () => {
        const { rows: from, columns, has } = target();
        if (from.length == 1 && columns.length == 1) dispatch(toHost("copy", cellText(valueAt(tab, from[0], columns[0])), id));
        else dispatch(copyAs(id, from, "tsv", { columns, has, header: selected.length > 0 }));
    };

    const cellItems = (row: number, name: string, inside: boolean): MenuItem[] => {
        const value = valueAt(tab, row, name), text = cellText(value), kind = kindOf(inputs.get(name), value), isFile = kind == "bytes", short = text.length > 24 ? text.slice(0, 24) + "…" : text, isNew = added.includes(row);
        const cells: Chosen = inside ? chosenCells(tab) : { rows: [row], columns: [name] }, count = cellsOf(cells).length, several = count > 1, fills = several ? count : selected.includes(row) ? selected.length : 1;
        const targets = selected.includes(row) ? selected : several ? cells.rows : [row], lines = targets.length > 1 ? `${targets.length} rows` : "row";
        // ticked rows and a single cell stand for whole rows, a range for its cells
        const from = selected.includes(row) || !several ? { rows: targets, columns: names } : cells;
        const as = (label: string, format: Parameters<typeof copyAs>[2], header = true, icon?: string): MenuItem => ({ label, icon, run: () => dispatch(copyAs(id, from.rows, format, { ...from, header })) });
        const related = relatedTo(tab, row, name), link = linkOf(value);
        return [
            { label: several ? `Copy ${count} cells` : "Copy value", icon: "copy", run: () => dispatch(several ? copyAs(id, cells.rows, "tsv", { ...cells, header: false }) : toHost("copy", text, id)) },
            {
                label: `Copy ${from == cells ? "cells" : lines} as`, items: () => [
                    as("Excel table with header", "tsv", true, "table"), as("Excel table without header", "tsv", false), as("CSV with header", "csv", true, "file"), as("CSV without header", "csv", false),
                    as("JSON", "json", true, "json"), as("Markdown", "markdown", true, "markdown"), ...result.table && !result.readonly ? [as("SQL insert", "sql", true, "database")] : [],
                    { label: "Column names", icon: "symbol-field", run: () => dispatch(toHost("copy", from.columns.join(", "), id)) },
                ],
            },
            ...isOpen(row) ? [{ label: "Paste", run: () => dispatch(toHost("paste", undefined, id)) }] : [],
            "separator",
            ...link ? [{ label: "Open link in the browser", icon: "link-external", run: () => dispatch(toHost("openLink", link)) }] : [],
            { label: "View value…", icon: "eye", run: () => onAsk({ kind: "cell", row, column: name }) },
            isFile ? { label: "Download…", icon: "cloud-download", disabled: value == null, run: () => download(name, value) } : isOpen(row) && !refusal(tab, row, name) ? { label: "Edit value in an editor", icon: "go-to-file", run: () => dispatch(toHost("editCell", { row, column: name, value }, id)) }
                : { label: "Open value in an editor", icon: "go-to-file", run: () => dispatch(toHost("openText", openable(value), id)) },
            ...isFile ? [] : [{ label: "Save value to a file…", icon: "save", disabled: value == null, run: () => download(name, value) }],
            ...isOpen(row) && (kind == "text" || kind == "json") ? [{ label: "Load a file into this cell…", run: () => dispatch(toHost("loadCell", { row, column: name }, id)) }] : [],
            ...related ? [{ label: `Open the related row in ${related.table}`, icon: "references", run: () => dispatch(openRelated(tab, row, name)) }] : [],
            ...isNew ? [] : [{
                label: `Filter by ${name}`, icon: "filter", items: (): MenuItem[] => [
                    ...value == null ? [{ label: "Only NULL", run: () => filterBy(name, "null") }, { label: "Not NULL", run: () => filterBy(name, "!null") }]
                        : [...[["=", "="], ["≠", "!="], [">", ">"], ["<", "<"]].map(([sign, operator]) => ({ label: `${name} ${sign} ${short}`, run: () => filterBy(name, operator + text) })), { label: `${name} contains ${short}`, run: () => filterBy(name, `%${text}%`) }],
                    { label: "Choose values…", icon: "checklist", run: () => onAsk({ kind: "values", column: name }) },
                ],
            }],
            ...isOpen(row) ? ["separator" as const,
                { label: fills > 1 ? `Edit ${fills} cells` : "Edit", icon: "edit", disabled: !!refusal(tab, row, name), run: () => edit({ row: visible.indexOf(row), column: names.indexOf(name) }) },
                { label: "Set to NULL", icon: "circle-slash", disabled: fills == 1 && (value === null || !!refusal(tab, row, name, null)), run: () => dispatch(fillCells(id, null)) },
                ...kind == "text" ? [{ label: "Set to an empty text", disabled: fills == 1 && value === "", run: () => dispatch(fillCells(id, "")) }] : []] : [],
            ...editable && !isNew ? [{ label: "Edit row in a form…", icon: "list-tree", run: () => onEditRow({ mode: "edit", row }) }] : [],
            ...canInsert(tab) ? [{ label: `Copy ${lines} as new`, icon: "files", run: () => dispatch(copyRows(id, targets)) }] : [],
            ...isOpen(row) ? [{ label: `Delete ${lines}`, icon: "trash", danger: true, run: () => dispatch(deleteRows(id, targets)) }] : [],
        ];
    };
    const headItems = (name: string): MenuItem[] => {
        const isFrozen = tab.frozen.includes(name), fit = (column: string) => dispatch(columnResized({ id, column, width: columnWidth(column, undefined, rows, 1200) }));
        return [
            { label: "Sort ascending", icon: "arrow-up", run: () => dispatch(refine(id, { sort: { column: name, descending: false } })) },
            { label: "Sort descending", icon: "arrow-down", run: () => dispatch(refine(id, { sort: { column: name, descending: true } })) },
            ...tab.sort ? [{ label: "Clear the sorting", run: () => dispatch(refine(id, { sort: null })) }] : [],
            { label: "Filter by values…", icon: "checklist", run: () => onAsk({ kind: "values", column: name }) },
            "separator",
            { label: "Select the column", icon: "checklist", disabled: !visible.length, run: () => { const column = names.indexOf(name); setCells({ from: { row: visible.length - 1, column }, to: { row: 0, column } }); } },
            { label: isFrozen ? "Unfreeze" : "Freeze", icon: isFrozen ? "pinned-dirty" : "pin", run: () => dispatch(tabChanged({ id, frozen: isFrozen ? tab.frozen.filter(other => other != name) : [...tab.frozen, name] })) },
            { label: "Hide", icon: "eye-closed", run: () => dispatch(tabChanged({ id, hidden: [...tab.hidden, name] })) },
            { label: "Fit the width", icon: "arrow-both", run: () => fit(name) },
            { label: "Fit all columns", run: () => names.forEach(fit) },
            "separator",
            { label: "Copy name", icon: "copy", run: () => dispatch(toHost("copy", name, id)) },
            { label: "Copy all names", run: () => dispatch(toHost("copy", names.join(", "), id)) },
            { label: "Copy the values", run: () => dispatch(copyAs(id, [...visible], "tsv", { columns: [name], header: false })) },
        ];
    };

    const head = ({ index, left, width: size }: Placed) => (
        <HeadCell key={names[index]} tab={tab} style={style} column={info.get(names[index]) ?? { name: names[index] }} left={left} width={size} onFilter={filterBy}
            onMenu={at => setMenu({ at, items: headItems(names[index]) })} onDrop={column => dispatch(columnMoved({ id, column, to: names[index], names: [...names, ...tab.hidden] }))} />
    );
    const cell = (index: number, position: number) => ({ index: column, left, width: size }: Placed) => {
        const name = names[column], active = cursor?.row == position && cursor.column == column;
        const inside = !!range && isInside(range, position, column);
        if (active && editor) {
            return <CellEditor key={name} left={left} width={size} height={ROW} {...editor} onChange={(text, undoing) => setEditor({ ...editor, text, touched: !undoing || text != editor.original })} onLeave={commit} onCommit={() => { commit(); focus(); }}
                onSave={() => { commit(); focus(); dispatch(saveEdits(id)); }} onCancel={() => { setEditor(null); focus(); }}
                onNext={by => { const next = { row: position, column: Math.max(0, Math.min(names.length - 1, column + by)) }; commit(); move(0, by); if (!LARGE.includes(kindAt(tab, index, names[next.column])) && !["bool", "choice"].includes(kindAt(tab, index, names[next.column])) && !refusal(tab, index, names[next.column])) startEditing(undefined, next); }} />;
        }
        // what is being typed shows in every cell that gets it
        const gets = !!editor?.touched && fillsMany && isOpen(index) && (many ? inside : names[column] == filled.columns[0] && selected.includes(index));
        const value = gets ? editor.text : valueAt(tab, index, name), kind = kindOf(inputs.get(name), value), at = { row: position, column }, isMissing = value === undefined && added.includes(index);
        const check = kind == "bool" && !isMissing && (value != null || inputs.get(name)?.kind == "bool") ? <CheckCell value={yesOrNo(value) ?? null} label={name} disabled={!isOpen(index) || !!refusal(tab, index, name)} keep={many && inside} onChange={on => { dispatch(checkCells(id, on)); focus(); }} /> : undefined;
        return <Cell key={name} value={value} kind={kind} check={check} numeric={typeof value == "number" || isNumeric(info.get(name))} missing={isMissing} changed={gets || name in (edits[index] ?? {})} link={gets ? undefined : [toolOf(index, name, kind, value, at, active), <OpenLink key="link" value={value} />, <Related key="related" tab={tab} row={index} column={name} />]} active={active} chosen={many && inside} left={left} width={size} search={search}
            onDown={event => {
                if (event.button) return;
                commit();
                selection.onDown(event, { row: position, column });
            }}
            onEnter={() => selection.onEnter({ row: position, column })} onEdit={() => edit(at)}
            onMenu={at => { if (!inside) select({ row: position, column }); setMenu({ at, items: cellItems(index, name, inside) }); }} />;
    };

    return (
        <>
            <div ref={scroller} className={cx("grid", `borders-${style.borders}`, `align-${style.align}`, style.striped && "striped")} role="grid" aria-multiselectable aria-rowcount={visible.length + 1} aria-colcount={names.length}
                aria-label={tab.title} tabIndex={0} onKeyDown={onKeyDown} style={{ "--row": `${ROW}px` } as object}>
                <div className="grid-head" role="row" style={{ width, height: HEAD }}>
                    <div className="gutter" style={{ width: gutter }}>
                        <Checkbox hideLabel label="Select all rows" checked={!!visible.length && selected.length == visible.length} indeterminate={!!selected.length && selected.length < visible.length}
                            onChange={all => setSelected(all ? [...visible] : [])} />
                        {pinned.map(head)}
                    </div>
                    {flowing.map(head)}
                </div>
                <div className="grid-body" style={{ width, height: down.getTotalSize() }}>
                    {down.getVirtualItems().map(({ index: position, start, size }) => {
                        const index = visible[position], isNew = added.includes(index), isExpanded = expanded.includes(index);
                        return (
                            <div key={index} role="row" aria-rowindex={position + 2} aria-selected={selected.includes(index)} className={cx("grid-row", position % 2 == 1 && "odd", isNew && "new")} style={{ transform: `translateY(${start}px)`, width, height: size }}>
                                <div className="gutter" style={{ width: gutter }} onMouseDown={event => { shift.current = event.shiftKey; }}>
                                    <IconButton icon={isExpanded ? "chevron-down" : "chevron-right"} label={`${isExpanded ? "Close" : "Show"} row ${position + 1}`}
                                        onClick={() => dispatch(tabChanged({ id, expanded: isExpanded ? expanded.filter(other => other != index) : [...expanded, index] }))} />
                                    <Checkbox hideLabel label={`Select row ${position + 1}`} checked={selected.includes(index)} onChange={on => tick(position, on)} />
                                    {style.rowNumbers && <span>{isNew ? "new" : (tab.page.number - 1) * tab.page.size + index + 1}</span>}
                                    {pinned.map(cell(index, position))}
                                </div>
                                {flowing.map(cell(index, position))}
                                {isExpanded && <RowDetail names={names} height={detail} width={scroller.current?.clientWidth} value={name => valueAt(tab, index, name)} kindOf={name => kindAt(tab, index, name)} link={name => <><OpenLink value={valueAt(tab, index, name)} /><Related tab={tab} row={index} column={name} /></>} />}
                            </div>
                        );
                    })}
                </div>
                {!visible.length && <Empty icon="inbox" title={rows.length ? "No row matches" : "No rows"} />}
            </div>
            {menu && <Menu at={menu.at} items={menu.items} onClose={() => { setMenu(null); if (!document.querySelector("dialog[open]")) focus(); }} />}
        </>
    );
}

const LINK = 20; // pixels, for the button
/** These have a dialog. */
const LARGE: Kind[] = ["json", "array", "choices", "bytes"];

/** Clicking it changes this cell, or all selected ones when it is one of them. */
const CheckCell = ({ value, label, disabled, keep, onChange }: { value: boolean | null; label: string; disabled: boolean; keep: boolean; onChange: (on: boolean) => void }) => (
    <span className="check-cell" onMouseDown={event => { if (keep && !event.button) event.stopPropagation(); }} onDoubleClick={event => event.stopPropagation()}>
        <Checkbox hideLabel label={label} checked={!!value} indeterminate={value == null} disabled={disabled} onChange={onChange} />
    </span>
);

/** A calendar button. It is the browser's own field, made invisible: a page inside VS Code may not open its picker by itself. */
function DatePick({ kind, value, onPick, onLeave }: { kind: "date" | "time" | "datetime"; value: string; onPick: (value: string, again: boolean) => void; onLeave: (way?: "undo" | "redo") => void }) {
    const last = useRef<string>(undefined), picked = value ? pickable(kind, value) : { main: "", rest: "" };
    if (!picked) return null;
    return (
        <span className="cell-tool date-pick" title={kind == "time" ? "Pick a time" : "Pick a date"} onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
            <Icon name={kind == "time" ? "clock" : "calendar"} />
            <input type={kind == "datetime" ? "datetime-local" : kind} step={kind == "date" ? undefined : 1} tabIndex={-1} aria-label={kind == "time" ? "Pick a time" : "Pick a date"} value={picked.main}
                onKeyDown={event => { const way = undoKey(event); event.stopPropagation(); if (way || event.key == "Enter" || event.key == "Escape") { event.preventDefault(); onLeave(way); } }} onChange={event => { if (event.target.value) { const next = withPicked(kind, value, event.target.value); onPick(next, last.current === value); last.current = next; } }} />
        </span>
    );
}

/** Opens the row that a foreign key refers to. */
export function Related({ tab, row, column }: { tab: ResultTab; row: number; column: string }) {
    const dispatch = useAppDispatch(), to = relatedTo(tab, row, column);
    return to && <IconButton icon="arrow-right" className="related" label={`Open the row of ${to.table} in a new tab`} tabIndex={-1} onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onClick={() => dispatch(openRelated(tab, row, column))} />;
}

/** Opens a value that is a link. */
export function OpenLink({ value }: { value: unknown }) {
    const dispatch = useAppDispatch(), url = linkOf(value);
    return url && <IconButton icon="link-external" className="related" label={`Open ${url.length > 200 ? url.slice(0, 200) + "…" : url}`} tabIndex={-1} onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onClick={() => dispatch(toHost("openLink", url))} />;
}

interface Placed { index: number; left: number; width: number }

/** A row below itself, one line per column. */
const RowDetail = ({ names, height, width, value, kindOf, link }: { names: readonly string[]; kindOf: (name: string) => Kind; height: number; width?: number; value: (name: string) => unknown; link: (name: string) => ReactNode }) => (
    <div className="row-detail" style={{ height, width }}>
        {names.map(name => { const text = value(name); return <div key={name}><strong>{name}</strong><span className={cx(text == null && "muted")} title={cellText(text).slice(0, 2000)}>{text == null ? "NULL" : describeBytes(text, kindOf(name)) ?? cellText(text).slice(0, 1000)}</span>{link(name)}</div>; })}
    </div>
);

/** Documents are opened formatted. */
function openable(value: unknown): { text: string; language: string } {
    const text = cellText(value);
    return /^\s*[[{]/.test(text) && isJson(text) ? { text: formatJson(text), language: "json" } : { text, language: "plaintext" };
}

interface HeadCellProps { tab: ResultTab; style: Style; column: ColumnInfo; left: number; width: number; onFilter: (name: string, text: string) => void; onMenu: (at: Point) => void; onDrop: (column: string) => void }
const COLUMN = "application/x-corvusdb-column";

function HeadCell({ tab, style, column: { name, type, comment, nullable }, left, width, onFilter, onMenu, onDrop }: HeadCellProps) {
    const dispatch = useAppDispatch();
    const applied = tab.filters[name] ?? "";
    const [text, setText] = useState(applied), [over, setOver] = useState(false);
    useEffect(() => setText(applied), [applied]);
    const sorted = tab.sort?.column == name ? tab.sort : null, key = tab.foreignKeys[name];
    const isKey = tab.result!.keys.some(({ name: other }) => other == name);

    const resize = (down: PointerEvent<HTMLElement>) => {
        const handle = down.currentTarget, from = down.clientX - width;
        handle.setPointerCapture(down.pointerId);
        handle.onpointermove = event => dispatch(columnResized({ id: tab.id, column: name, width: event.clientX - from }));
        handle.onpointerup = () => { handle.onpointermove = null; };
    };
    const drag = {
        draggable: true,
        onDragStart: (event: DragEvent) => event.dataTransfer.setData(COLUMN, name),
    };
    const drop = {
        onDragOver: (event: DragEvent) => { if (event.dataTransfer.types.includes(COLUMN)) { event.preventDefault(); setOver(true); } },
        onDragLeave: () => setOver(false),
        onDrop: (event: DragEvent) => { const from = event.dataTransfer.getData(COLUMN); setOver(false); if (from && from != name) onDrop(from); },
    };
    return (
        <div className={cx("head-cell", over && "over")} role="columnheader" style={{ left, width }} aria-sort={sorted ? sorted.descending ? "descending" : "ascending" : "none"} {...drop}
            onContextMenu={event => { if (event.target instanceof HTMLInputElement) return; event.preventDefault(); onMenu({ x: event.clientX, y: event.clientY }); }}>
            <button type="button" className="head-name" title={[name, type, nullable == "NO" && "not null", key && `refers to ${key.table}`, comment].filter(Boolean).join("\n")} {...drag}
                onClick={() => dispatch(refine(tab.id, { sort: !sorted ? { column: name, descending: false } : sorted.descending ? null : { column: name, descending: true } }))}>
                <span>{isKey && <Icon name="key" />}{key && <Icon name="references" />}<strong>{name}</strong>{sorted && <Icon name={sorted.descending ? "arrow-down" : "arrow-up"} />}</span>
                {style.types && <small>{type}</small>}
                {style.comments && <small>{comment}</small>}
            </button>
            <IconButton icon="chevron-down" label={`More for ${name}`} className="head-menu" onClick={event => { const { left: x, bottom: y } = event.currentTarget.getBoundingClientRect(); onMenu({ x, y }); }} />
            <input className={cx(applied && "applied")} value={text} placeholder="Filter" aria-label={`Filter ${name}`} spellCheck={false}
                title={"value, >5, !=x, %part%, null, !null, [\"a\",\"b\"]"}
                onChange={event => setText(event.target.value)}
                onKeyDown={event => {
                    if (event.key == "Enter") onFilter(name, text.trim());
                    else if (event.key == "Escape") { setText(""); if (applied) onFilter(name, ""); }
                }} />
            <span className="resize" onPointerDown={resize} onDoubleClick={() => dispatch(columnResized({ id: tab.id, column: name, width: columnWidth(name, undefined, tab.result!.rows, 1200) }))} />
        </div>
    );
}

interface CellProps {
    value: unknown; kind: Kind; check?: ReactNode; numeric: boolean; missing: boolean; changed: boolean; active: boolean; chosen: boolean; left: number; width: number; search: string; link: ReactNode;
    onDown: (event: MouseEvent) => void; onEnter: () => void; onEdit: () => void; onMenu: (at: Point) => void;
}

function Cell({ value, kind, check, numeric, missing, changed, active, chosen, left, width, search, link, onDown, onEnter, onEdit, onMenu }: CellProps) {
    const text = missing ? "default" : value == null ? "NULL" : describeBytes(value, kind) ?? cellText(value).slice(0, 500);
    return (
        <div role="gridcell" aria-selected={active || chosen} className={cx("cell", !!check && "check", value == null && "null", numeric && "number", changed && "changed", chosen && "chosen", active && "active")} style={{ left, width }}
            title={text.length * 7 > width ? text : undefined} onMouseDown={onDown} onMouseEnter={onEnter} onDoubleClick={onEdit}
            onContextMenu={event => { event.preventDefault(); onMenu({ x: event.clientX, y: event.clientY }); }}>{check ?? (value == null ? text : highlight(text, search))}<span className="cell-tools">{link}</span></div>
    );
}

/** Marks what was searched for. */
export function highlight(text: string, search: string): ReactNode {
    const needle = search.trim().toLowerCase();
    if (!needle || !text.toLowerCase().includes(needle)) return text;
    const parts: ReactNode[] = [], lower = text.toLowerCase();
    let from = 0;
    for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, from)) {
        parts.push(text.slice(from, at), <mark key={at}>{text.slice(at, at + needle.length)}</mark>);
        from = at + needle.length;
    }
    return [...parts, text.slice(from)];
}

interface CellEditorProps { text: string; original: string; typed: boolean; left: number; width: number; height: number; onChange: (text: string, undoing: boolean) => void; onLeave: () => void; onCommit: () => void; onSave: () => void; onCancel: () => void; onNext: (by: number) => void }

/** A textarea, so that line breaks in a value survive. */
function CellEditor({ text, original, typed, left, width, height, onChange, onLeave, onCommit, onSave, onCancel, onNext }: CellEditorProps) {
    const done = useRef(false); // leaving the textarea blurs it, which would commit again
    const finish = (action: () => void) => { done.current = true; action(); };
    const undoing = useRef(false), undo = useUndo(text, next => onChange(next, undoing.current), typed ? original : undefined);
    return (
        <textarea className="cell-editor" autoFocus value={text} spellCheck={false} style={{ left, width: Math.max(width, 160), height: height * Math.min(5, Math.max(1, text.split("\n").length)) }}
            onFocus={event => { if (typed) event.target.setSelectionRange(text.length, text.length); else event.target.select(); }} onChange={event => undo.change(event.target.value)} onBlur={() => { if (!done.current) onLeave(); }}
            onKeyDown={event => {
                undoing.current = true;
                const handled = undo.onKey(event);
                undoing.current = false;
                if (handled) return;
                if (event.key == "Escape") finish(onCancel);
                else if (event.key == "Enter" && !event.altKey && !event.shiftKey && !event.metaKey && !event.ctrlKey) finish(onCommit);
                else if (event.key == "s" && (event.metaKey || event.ctrlKey)) finish(onSave);
                else if (event.key == "Tab") finish(() => onNext(event.shiftKey ? -1 : 1));
                else return; // VS Code has to see the keys for copy and paste, it does those
                event.preventDefault();
                event.stopPropagation();
            }} />
    );
}
