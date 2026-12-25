import { useEffect, useRef, type MouseEvent } from "react";
import { useAppDispatch } from "../../app/store";
import { tabChanged, type Position, type Range, type ResultTab } from "./slice";

const isMac = navigator.platform.startsWith("Mac"); // where Ctrl+click opens the menu

/** Selecting cells with the mouse, for every view that has them. */
export function useSelection({ id, cells: range }: ResultTab) {
    const dispatch = useAppDispatch(), dragging = useRef(false);
    useEffect(() => {
        const stop = () => { dragging.current = false; };
        addEventListener("mouseup", stop);
        return () => removeEventListener("mouseup", stop);
    }, []);
    // several cells and ticked rows exclude each other, so that only what was chosen last is highlighted, copied and changed
    const setCells = (cells: Range) => dispatch(tabChanged({ id, cells, selected: [] }));
    const select = (to: Position, extend = false) => {
        if (extend && range) setCells({ ...range, to });
        else dispatch(tabChanged({ id, cells: { from: to, to } }));
    };
    /** Adds a cell to the selection, or takes it out again. */
    const toggle = (to: Position) => {
        if (!range) { select(to); return; }
        const parts = [range, ...range.also ?? []].map(({ from, to }) => ({ from, to })), same = (one: Position) => one.row == to.row && one.column == to.column;
        const rest = parts.filter(part => !(same(part.from) && same(part.to))), taken = rest.length < parts.length;
        // ponytail: a cell inside a dragged range cannot be taken out, that would split the range
        const [first, ...also] = taken && rest.length ? rest : [{ from: to, to }, ...rest];
        setCells({ ...first, ...also.length && { also } });
        dragging.current = !taken;
    };
    return {
        many: !!range && (!!range.also || range.from.row != range.to.row || range.from.column != range.to.column),
        setCells, select,
        onDown: (event: MouseEvent, to: Position) => {
            getSelection()?.removeAllRanges(); // selected text elsewhere would be copied instead
            dragging.current = true;
            if (isMac ? event.metaKey : event.ctrlKey) toggle(to);
            else select(to, event.shiftKey);
        },
        onEnter: (to: Position) => { if (dragging.current && !(range?.to.row == to.row && range.to.column == to.column)) select(to, true); },
    };
}
