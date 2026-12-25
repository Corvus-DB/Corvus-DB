import { useEffect, useRef, type KeyboardEvent } from "react";

/** Which way an undo or redo key goes. */
export function undoKey({ key, metaKey, ctrlKey, shiftKey, altKey }: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">): "undo" | "redo" | undefined {
    if (!(metaKey || ctrlKey) || altKey) return undefined;
    const letter = key.toLowerCase();
    return letter == "z" ? shiftKey ? "redo" : "undo" : letter == "y" && ctrlKey ? "redo" : undefined;
}

const PAUSE = 500;

/** Undo for a text field. The browser's own forgets everything when the text is set from outside, and is shared by all fields of a page. `first` is what the text was before the field opened. */
export function useUndo(value: string, set: (text: string) => void, first?: string) {
    const past = useRef(first == null ? [] : [first]), future = useRef<string[]>([]), last = useRef(first == null ? 0 : Date.now()), own = useRef(value);
    useEffect(() => { // set from outside, such as an earlier query: a step too
        if (value == own.current) return;
        past.current.push(own.current);
        future.current = [];
        last.current = 0;
        own.current = value;
    }, [value]);
    return {
        change: (text: string) => {
            if (Date.now() - last.current > PAUSE || !past.current.length) past.current.push(value); // what is typed in one go is one step
            last.current = Date.now();
            future.current = [];
            set(own.current = text);
        },
        /** True when it was an undo key, which is then dealt with: VS Code would undo in a file otherwise. */
        onKey: (event: KeyboardEvent) => {
            const way = undoKey(event);
            if (!way) return false;
            const [from, to] = way == "undo" ? [past.current, future.current] : [future.current, past.current], text = from.pop();
            if (text != null) { to.push(value); set(own.current = text); }
            last.current = 0;
            event.preventDefault();
            event.stopPropagation();
            return true;
        },
    };
}
