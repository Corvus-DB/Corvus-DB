import { json, jsonParseLinter } from "@codemirror/lang-json";
import { linter } from "@codemirror/lint";
import { EditorState } from "@codemirror/state";
import { Decoration, EditorView, MatchDecorator, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { basicSetup } from "codemirror";
import { useEffect, useRef, useState } from "react";
import { formatJson, isJson, keepStyle } from "@/shared/cells";
import { LINK, linksIn } from "@/shared/links";
import { toHost } from "../../app/host";
import { useAppDispatch } from "../../app/store";
import { Menu, type MenuItem, type Point } from "../../ui";
import { look } from "../../ui/codemirror";
import { undoKey } from "./undo";

const pretty = (text: string) => isJson(text) ? formatJson(text) : text;
const check = jsonParseLinter();

const linkMark = Decoration.mark({ class: "cm-link", attributes: { title: "Click to open in the browser, right-click for more" } });
const linkFinder = new MatchDecorator({ regexp: new RegExp(LINK) /* it keeps its place in it */, decorate: (add, from, _, [raw]) => { for (const link of linksIn(raw)) add(from + link.from, from + link.to, linkMark); } });
const links = ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = linkFinder.createDeco(view); }
    update(update: ViewUpdate) { this.decorations = linkFinder.updateDeco(update, this.decorations); }
}, { decorations: plugin => plugin.decorations });
/** The link at the pointer, and where it is in the text. */
function linkAt(view: EditorView, { target, clientX: x, clientY: y }: MouseEvent) {
    if (!(target instanceof Element && target.closest(".cm-link"))) return undefined;
    const at = view.posAtCoords({ x, y }, false), line = view.state.doc.lineAt(at);
    const link = linksIn(line.text).find(({ from, to }) => line.from + from <= at && at <= line.from + to);
    return link && { url: link.url, from: line.from + link.from, to: line.from + link.to };
}

/** Json with colours, folding, search, links and its mistakes marked. Gives it back written the way it was. */
export function JsonEditor({ id, label, value, readOnly, autoFocus, onChange }: { id?: string; label: string; value: string; readOnly?: boolean; autoFocus?: boolean; onChange: (text: string) => void }) {
    const host = useRef<HTMLDivElement>(null), view = useRef<EditorView>(null), own = useRef(value), change = useRef(onChange), dispatch = useAppDispatch();
    const [menu, setMenu] = useState<{ at: Point; items: MenuItem[] } | null>(null);
    useEffect(() => { change.current = onChange; });
    useEffect(() => {
        const first = own.current;
        const editor = view.current = new EditorView({
            parent: host.current!,
            state: EditorState.create({
                doc: pretty(first),
                extensions: [
                    basicSetup, json(), linter(one => one.state.doc.length ? check(one) : []), look, EditorView.lineWrapping, EditorState.readOnly.of(!!readOnly), EditorView.contentAttributes.of({ "aria-label": label, ...id && { id } }),
                    links, EditorView.domEventHandlers({
                        click: (event, editor) => {
                            const link = event.detail == 1 && !event.shiftKey && editor.state.selection.main.empty && linkAt(editor, event); // not when a part of it was selected
                            if (link) dispatch(toHost("openLink", link.url));
                        },
                        contextmenu: (event, editor) => {
                            const link = linkAt(editor, event);
                            if (!link) return false;
                            const { url, from, to } = link;
                            setMenu({ at: { x: event.clientX, y: event.clientY }, items: [
                                { label: "Open link in the browser", icon: "link-external", run: () => dispatch(toHost("openLink", url)) },
                                { label: "Copy link", icon: "copy", run: () => dispatch(toHost("copy", url)) },
                                { label: "Select link", icon: "list-selection", run: () => editor.dispatch({ selection: { anchor: from, head: to } }) },
                            ] });
                            return true;
                        },
                    }),
                    EditorView.updateListener.of(({ docChanged, state }) => {
                        const text = state.doc.toString();
                        if (docChanged && text != pretty(own.current)) change.current(own.current = keepStyle(first, text));
                    }),
                ],
            }),
        });
        if (autoFocus) editor.focus();
        return () => editor.destroy();
        // eslint-disable-next-line react-hooks/exhaustive-deps -- when it opens
    }, []);
    useEffect(() => { // set from outside, such as back to what it was
        if (value == own.current) return;
        own.current = value;
        view.current!.dispatch({ changes: { from: 0, to: view.current!.state.doc.length, insert: pretty(value) } });
    }, [value]);
    return <><div ref={host} className="json-editor" onKeyDown={event => { if (undoKey(event)) event.stopPropagation(); /* VS Code would undo in a file as well */ }} />{menu && <Menu at={menu.at} items={menu.items} onClose={() => { setMenu(null); view.current?.focus(); }} />}</>;
}
