import { acceptCompletion, autocompletion, closeBrackets, completionStatus, snippetCompletion, type Completion, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { MariaSQL, MSSQL, MySQL, PLSQL, PostgreSQL, sql, SQLite, StandardSQL } from "@codemirror/lang-sql";
import { bracketMatching } from "@codemirror/language";
import { EditorState, Prec } from "@codemirror/state";
import { Decoration, drawSelection, EditorView, keymap, tooltips } from "@codemirror/view";
import { useEffect, useRef } from "react";
import { DatabaseType, serverOf } from "@/shared/servers";
import { isSql, statementAt } from "@/shared/sql";
import { tabEvent, toHost } from "../../app/host";
import { startListening } from "../../app/listeners";
import { useAppDispatch, type AppDispatch } from "../../app/store";
import { look } from "../../ui/codemirror";
import { runDraft, tabChanged, type ResultTab } from "./slice";
import { undoKey } from "./undo";

interface Suggestion { label: string; text: string; filter: string; detail?: string; info?: string; snippet?: boolean; kind: string }
const answered = tabEvent<{ request: number; from: number; items: Suggestion[] }>("COMPLETIONS");
const waiting = new Map<number, (answer: { from: number; items: Suggestion[] }) => void>();
let requests = 0;
startListening({ actionCreator: answered, effect: ({ payload }) => { waiting.get(payload.request)?.(payload); waiting.delete(payload.request); } });

/** The extension knows the tables: it suggests the same as in a query file. */
const suggest = (dispatch: AppDispatch, tab: string) => async (context: CompletionContext) => {
    if (!context.explicit && !context.matchBefore(/[\w$."`[]$/) && !context.matchBefore(/\b(from|join|into|update|table|on|where|and|or|by|select|set)\s$/i)) return null;
    const request = ++requests;
    for (const [older, done] of waiting) { waiting.delete(older); done({ from: 0, items: [] }); }
    const { from, items } = await new Promise<{ from: number; items: Suggestion[] }>(resolve => {
        waiting.set(request, resolve);
        dispatch(toHost("complete", { request, sql: context.state.doc.toString(), offset: context.pos }, tab));
    });
    if (context.aborted || !items.length) return null;
    return {
        from, validFor: /^["`[]?[\w$]*$/,
        options: items.map(({ label, text, filter, detail, info, snippet, kind }, i): Completion => {
            const option: Completion = { label: filter, displayLabel: label, detail, info, type: kind, boost: Math.max(-99, 99 - i / 5), apply: text };
            return snippet ? snippetCompletion(text.replace(/\$\{?(\d+)(?::([^}]*))?\}?/g, (_, at, what) => `\${${at}:${what ?? ""}}`), option) : option;
        }),
    };
};

const dialectOf = (dbType: string) => dbType == DatabaseType.MARIADB ? MariaSQL : { mysql: MySQL, postgres: PostgreSQL, mssql: MSSQL, sqlite: SQLite }[serverOf(dbType).family as string] ?? (dbType == DatabaseType.ORACLE ? PLSQL : StandardSQL);

/** What runs: the selection, or the statement with the cursor when there are several. */
const partOf = (state: EditorState, dbType: string): { text: string; from: number; to: number } | undefined => {
    const { from, to, empty, head } = state.selection.main;
    return !empty ? { text: state.sliceDoc(from, to), from, to } : isSql(dbType) ? statementAt(state.doc.toString(), head, dbType) : undefined;
};
const mark = Decoration.mark({ class: "sql-now" });

export interface SqlBoxHandle { part: () => string | undefined }

/** The query box. The arrow keys go through its earlier queries, like in a terminal: at once when it has one line, else where the cursor cannot move further. */
export function SqlBox({ tab: { id, draft, dbType }, onStep, handle }: { tab: ResultTab; onStep: (by: number) => void; handle: { current: SqlBoxHandle | null } }) {
    const dispatch = useAppDispatch(), host = useRef<HTMLDivElement>(null), view = useRef<EditorView>(null), step = useRef(onStep), own = useRef(draft);
    useEffect(() => { step.current = onStep; });
    useEffect(() => {
        const go = (by: number, always = false) => (editor: EditorView) => {
            const { state } = editor, { head, empty } = state.selection.main, oneLine = editor.contentHeight < editor.defaultLineHeight * 1.9;
            if (!always && (completionStatus(state) || !empty || !oneLine && head != (by < 0 ? 0 : state.doc.length))) return false;
            step.current(by);
            requestAnimationFrame(() => editor.dispatch({ selection: { anchor: by < 0 ? 0 : editor.state.doc.length } })); // so that the next press goes on
            return true;
        };
        const editor = view.current = new EditorView({
            parent: host.current!,
            state: EditorState.create({
                doc: own.current,
                extensions: [
                    Prec.high(keymap.of([
                        ...["Mod", "Ctrl"].flatMap(command => [{ key: `${command}-Enter`, run: ({ state }: EditorView) => { dispatch(runDraft(id, partOf(state, dbType)?.text)); return true; } }, { key: `${command}-Shift-Enter`, run: () => { dispatch(runDraft(id)); return true; } }]), // on a Mac too, as in a query file
                        { key: "Mod-ArrowUp", run: go(-1, true) }, { key: "Mod-ArrowDown", run: go(1, true) }, { key: "ArrowUp", run: go(-1) }, { key: "ArrowDown", run: go(1) }, { key: "Tab", run: acceptCompletion },
                    ])),
                    ...isSql(dbType) ? [sql({ dialect: dialectOf(dbType) }), autocompletion({ override: [suggest(dispatch, id)], maxRenderedOptions: 60 })] : [],
                    history(), drawSelection(), closeBrackets(), bracketMatching(), keymap.of([...historyKeymap, ...defaultKeymap]), look, EditorView.lineWrapping, tooltips({ parent: document.body, position: "fixed" }),
                    EditorView.contentAttributes.of({ "aria-label": "Query", title: "Ctrl or Cmd and a click on a table opens its definition" }),
                    EditorView.decorations.compute(["doc", "selection"], state => { // which of several runs
                        const part = state.selection.main.empty && isSql(dbType) ? statementAt(state.doc.toString(), state.selection.main.head, dbType) : undefined;
                        return part && part.to > part.from && state.doc.toString().trim().replace(/;$/, "").length > part.text.length ? Decoration.set(mark.range(part.from, part.to)) : Decoration.none;
                    }),
                    EditorView.updateListener.of(({ docChanged, state }) => {
                        const text = state.doc.toString();
                        if (docChanged && text != own.current) dispatch(tabChanged({ id, draft: own.current = text }));
                    }),
                    EditorView.domEventHandlers({
                        click: (event, { state }) => {
                            const offset = editor.posAtCoords({ x: event.clientX, y: event.clientY });
                            if ((event.metaKey || event.ctrlKey) && offset != null) dispatch(toHost("definition", { sql: state.doc.toString(), offset }, id));
                        },
                        blur: (_, { scrollDOM }) => { scrollDOM.scrollTop = 0; },
                    }),
                ],
            }),
        });
        handle.current = { part: () => partOf(editor.state, dbType)?.text };
        return () => { handle.current = null; editor.destroy(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- the box is made again for another tab or server
    }, [id, dbType]);
    useEffect(() => { // an earlier query, or what ran
        if (draft == own.current) return;
        own.current = draft;
        const { state } = view.current!;
        view.current!.dispatch({ changes: { from: 0, to: state.doc.length, insert: draft } });
    }, [draft]);
    return <div ref={host} className="sql-text" onKeyDown={event => { if (undoKey(event)) event.stopPropagation(); /* VS Code would undo in a file as well */ }} />;
}
