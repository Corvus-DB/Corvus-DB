import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { describeBytes } from "@/shared/cells";
import { formatRows } from "@/shared/text";
import { toHost } from "../../app/host";
import { useAppDispatch } from "../../app/store";
import { Empty, Icon, IconButton } from "../../ui";
import { cx } from "../../ui/cx";
import { highlight, OpenLink, Related, type Ask } from "./Grid";
import { cellText, foldsOf } from "./rows";
import { useSelection } from "./selection";
import { chosenCells, isInside, kindAt, selectColumns, tabChanged, valueAt, type ResultTab } from "./slice";

const LINE = 18, RECORD = 220, NAMES = 190;

/** The rows as text. Only the lines on screen are rendered. */
export function JsonView({ tab, visible }: { tab: ResultTab; visible: readonly number[] }) {
    const dispatch = useAppDispatch(), scroller = useRef<HTMLDivElement>(null), names = selectColumns(tab);
    const text = useMemo(() => formatRows("json", names, visible.map(row => Object.fromEntries(names.map(name => [name, valueAt(tab, row, name)])))),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the rest of the tab does not change the text
        [names, visible, tab.edits, tab.result]);
    const lines = useMemo(() => text.split("\n"), [text]), ends = useMemo(() => foldsOf(lines), [lines]);
    const [closed, setClosed] = useState<ReadonlySet<number>>(new Set());
    useEffect(() => setClosed(new Set()), [tab.result]);
    const shown = useMemo(() => {
        const found: number[] = [];
        for (let line = 0; line < lines.length; line++) { found.push(line); if (closed.has(line)) line = ends.get(line) ?? line; }
        return found;
    }, [lines, ends, closed]);
    const rows = [...ends.keys()].filter(line => line && /^ {2}\S/.test(lines[line]));
    const down = useVirtualizer({ count: shown.length, getScrollElement: () => scroller.current, estimateSize: () => LINE, overscan: 20 });
    return (
        <div ref={scroller} className="json-view" tabIndex={0}>
            {rows.length > 0 && <IconButton icon={closed.size ? "expand-all" : "collapse-all"} label={closed.size ? "Unfold everything" : "Fold all rows"} onClick={() => setClosed(new Set(closed.size ? [] : rows))} />}
            <IconButton icon="copy" label="Copy all of it" onClick={() => dispatch(toHost("copy", text, tab.id))} />
            <pre style={{ height: down.getTotalSize() }}>
                {down.getVirtualItems().map(({ index: at, start }) => {
                    const index = shown[at], end = ends.get(index), isClosed = closed.has(index);
                    const [, key = "", value] = /^(\s*"(?:[^"\\]|\\.)*": )?([^]*)$/.exec(lines[index])!;
                    return <code key={index} style={{ transform: `translateY(${start}px)`, height: LINE }}>
                        {end != null && <IconButton icon={isClosed ? "chevron-right" : "chevron-down"} className="fold" label={isClosed ? "Unfold" : "Fold"} aria-expanded={!isClosed} onClick={() => setClosed(new Set(isClosed ? [...closed].filter(line => line != index) : [...closed, index]))} />}
                        <b>{key}</b>{highlight(value, tab.search)}{isClosed && <span className="muted"> … {lines[end!].trim()} <small>{end! - index - 1} lines</small></span>}
                    </code>;
                })}
            </pre>
        </div>
    );
}

/** A row per column and a column per row, for reading wide rows. */
export function Flipped({ tab, visible, onAsk }: { tab: ResultTab; visible: readonly number[]; onAsk: (ask: Ask) => void }) {
    const scroller = useRef<HTMLDivElement>(null), names = selectColumns(tab), { keys, columns } = tab.result!;
    const across = useVirtualizer({ count: visible.length, horizontal: true, getScrollElement: () => scroller.current, estimateSize: () => RECORD, overscan: 3, paddingStart: NAMES });
    const dispatch = useAppDispatch(), { id, cells: range } = tab, { many, setCells, onDown, onEnter } = useSelection(tab);
    const onKeyDown = (event: KeyboardEvent) => {
        const command = event.metaKey || event.ctrlKey;
        if (command && event.key == "a") setCells({ from: { row: 0, column: 0 }, to: { row: visible.length - 1, column: names.length - 1 } });
        else if (event.key == "Escape") dispatch(tabChanged({ id, cells: null }));
        else if (command && event.key == "c" && range) {
            const { rows, columns, has } = chosenCells(tab); // as it looks here: a line per column
            const lines = columns.map(name => Object.fromEntries(rows.filter(row => !has || has(row, name)).map(row => [row, valueAt(tab, row, name)])));
            dispatch(toHost("copy", !many ? cellText(valueAt(tab, rows[0], columns[0])) : formatRows("tsv", rows.map(String), lines, { header: false }), id));
        } else return;
        event.preventDefault();
    };
    if (!visible.length) return <Empty icon="inbox" title="No rows" />;
    return (
        <div ref={scroller} className="grid flipped borders-all striped" role="grid" aria-multiselectable tabIndex={0} onKeyDown={onKeyDown}>
            <div className="flipped-body" style={{ width: across.getTotalSize() }}>
                {names.map((name, line) => (
                    <div key={name} className={cx("grid-line", line % 2 == 1 && "odd")}>
                        <strong className="gutter" style={{ width: NAMES }} title={columns.find(column => column.name == name)?.type}>{keys.some(key => key.name == name) && <Icon name="key" />}{name}</strong>
                        {across.getVirtualItems().map(({ index, start }) => {
                            const row = visible[index], at = { row: index, column: line }, inside = !!range && isInside(range, index, line), value = valueAt(tab, row, name), text = value == null ? "NULL" : describeBytes(value, kindAt(tab, row, name)) ?? cellText(value).slice(0, 500);
                            return <div key={index} className={cx("cell", value == null && "null", name in (tab.edits[row] ?? {}) && "changed", many && inside && "chosen", range?.to.row == index && range.to.column == line && "active")} style={{ left: start, width: RECORD }} title={text}
                                role="gridcell" aria-selected={inside} onMouseDown={event => { if (!event.button) onDown(event, at); }} onMouseEnter={() => onEnter(at)}
                                onDoubleClick={() => onAsk({ kind: "cell", row, column: name })}>{value == null ? text : highlight(text, tab.search)}<span className="cell-tools"><OpenLink value={value} /><Related tab={tab} row={row} column={name} /></span></div>;
                        })}
                    </div>
                ))}
            </div>
        </div>
    );
}
