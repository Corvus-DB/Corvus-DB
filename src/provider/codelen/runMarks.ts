import { Constants } from "@/common/constants";
import { statementsAt } from "@/shared/sql";
import { join } from "path";
import * as vscode from "vscode";

/** Where a query was started from. Without a range it is the whole file. */
export interface Origin { document: vscode.TextDocument; range?: vscode.Range }

const STATES = ["busy", "ok", "failed"] as const;
type State = typeof STATES[number];
/** `from` and `to` are offsets in the document. */
interface Mark { from: number; to: number; state?: State }

/** Shows in the gutter how the statements of a file went. */
export class RunMarks implements vscode.Disposable {

    private static readonly marks = new WeakMap<vscode.TextDocument, Mark[]>();
    private static icons: Record<State, vscode.TextEditorDecorationType>;
    private readonly parts: vscode.Disposable[];

    constructor() {
        const icon = (state: State) => vscode.window.createTextEditorDecorationType({ gutterIconPath: join(Constants.RES_PATH, "icon", `run-${state}.svg`), gutterIconSize: "contain" });
        const icons = RunMarks.icons = { busy: icon("busy"), ok: icon("ok"), failed: icon("failed") };
        this.parts = [
            ...Object.values(icons),
            vscode.window.onDidChangeVisibleTextEditors(editors => { for (const { document } of editors) if (RunMarks.marks.has(document)) RunMarks.show(document); }),
            vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
                const marks = RunMarks.marks.get(document);
                if (!marks?.length || !contentChanges.length) return;
                RunMarks.marks.set(document, contentChanges.reduce(moved, marks));
                RunMarks.show(document);
            }),
        ];
    }

    dispose() { this.parts.forEach(part => part.dispose()); }

    /** Prepares the marks of a run with this many statements, in place of the ones they had. */
    static begin({ document, range }: Origin, count: number, dbType: string) {
        const start = range ? document.offsetAt(range.start) : 0, found = statementsAt(document.getText(range), dbType).map(({ from, to }): Mark => ({ from: start + from, to: start + to }));
        if (!found.length) return undefined;
        const own = found.length == count ? found : [{ from: found[0].from, to: found.at(-1)!.to }]; // sent as a whole
        this.marks.set(document, [...(this.marks.get(document) ?? []).filter(mark => !own.some(({ from, to }) => mark.from < to && mark.to > from)), ...own]);
        this.show(document);
        return {
            /** Without a state the mark goes away: nobody knows how it went. */
            set: (index: number, state?: State) => { (own[index] ?? own[0]).state = state; this.show(document); },
        };
    }

    private static show(document: vscode.TextDocument) {
        const marks = this.marks.get(document) ?? [];
        for (const editor of vscode.window.visibleTextEditors) {
            if (editor.document != document) continue;
            for (const state of STATES) {
                editor.setDecorations(this.icons[state], marks.filter(mark => mark.state == state).map(({ from }) => { const at = document.positionAt(from); return new vscode.Range(at, at); }));
            }
        }
    }

}

/** What an edit leaves of the marks: the ones behind it move along, the ones of a changed statement are no longer true. Mutates them, as a running query holds on to its own. Exported for the tests. */
export function moved(marks: Mark[], { rangeOffset: from, rangeLength, text }: Pick<vscode.TextDocumentContentChangeEvent, "rangeOffset" | "rangeLength" | "text">): Mark[] {
    const to = from + rangeLength, by = text.length - rangeLength;
    return marks.filter(mark => {
        if (from > mark.to || from == mark.to && /^\s*(;|\n|$)/.test(text)) return true;
        if (to > mark.from) return false;
        mark.from += by;
        mark.to += by;
        return true;
    });
}
