import { commands, ViewColumn, Webview, WebviewPanel, WebviewView, WebviewViewProvider, window } from "vscode";
import { loadApp } from "@/common/webviewHtml";

export interface ResultMessage { type: string; tab?: string; content?: any }

interface Surface { webview: Webview; ready: boolean }

/** The "Results" view in the bottom panel: one page with a tab per result. A tab can also move to an editor of its own. */
export class ResultsPanel implements WebviewViewProvider {

    static readonly viewId = "corvusDB.results";
    private view?: WebviewView;
    private main?: Surface;
    private editors = new Map<string, Surface & { panel: WebviewPanel; docked?: boolean }>();

    /** `replay` returns what a freshly loaded page has to show, `common` what is the same for all of them. */
    constructor(private receive: (message: ResultMessage) => void, private replay: () => ResultMessage[], private common: () => ResultMessage[]) { }

    resolveWebviewView(view: WebviewView) {
        this.view = view;
        this.main = this.attach(view.webview, () => this.replay().filter(({ tab }) => !this.editors.has(tab)));
        view.onDidDispose(() => {
            if (this.view == view) this.view = this.main = undefined;
        });
    }

    private attach(webview: Webview, first: () => ResultMessage[]): Surface {
        const surface: Surface = { webview, ready: false };
        webview.onDidReceiveMessage(message => {
            if (message.type == "init") {
                surface.ready = false;
                webview.postMessage({ type: "route", content: "results" });
            } else if (message.type == "route-results") {
                surface.ready = true;
                for (const missed of [...this.common(), ...first()]) webview.postMessage(missed);
            } else {
                this.receive(message);
            }
        });
        loadApp(webview);
        return surface;
    }

    post(message: ResultMessage) {
        const surface = this.editors.get(message.tab) ?? this.main;
        if (surface?.ready) surface.webview.postMessage(message);
    }

    /** Something that is not about one tab has changed. */
    broadcast(messages = this.common()) {
        for (const surface of [this.main, ...this.editors.values()]) if (surface?.ready) for (const message of messages) surface.webview.postMessage(message);
    }

    /** The other view of the tab that is looked at. */
    flip() {
        const editor = [...this.editors.values()].find(({ panel }) => panel.active);
        (editor ?? this.main)?.webview.postMessage({ type: "FLIP" });
    }

    /** Shows the view and leaves the focus where it is. */
    reveal(tab?: string) {
        if (this.editors.has(tab)) return;
        if (this.view) this.view.show(true);
        else commands.executeCommand(`${ResultsPanel.viewId}.focus`, { preserveFocus: true });
    }

    /** Moves a tab to an editor. `state` is what its page looks like, `last` is for when that is reloaded. */
    undock(tab: string, title: string, state: any, last: () => ResultMessage) {
        const panel = window.createWebviewPanel("corvusDB.result", title, ViewColumn.Active, { retainContextWhenHidden: true });
        let moved = false;
        const surface = this.attach(panel.webview, () => [moved ? last() : { type: "TAB", tab, content: state }, { type: "UNDOCKED" }].map(message => { moved = true; return message; }));
        this.editors.set(tab, Object.assign(surface, { panel }));
        panel.onDidDispose(() => {
            const editor = this.editors.get(tab);
            this.editors.delete(tab);
            if (!editor?.docked) this.receive({ type: "close", tab });
        });
    }

    /** Moves it back. */
    dock(tab: string, state: any) {
        const editor = this.editors.get(tab);
        if (!editor) return;
        editor.docked = true;
        this.editors.delete(tab);
        editor.panel.dispose();
        this.post({ type: "TAB", tab, content: state });
        this.reveal();
    }

    isUndocked(tab: string) { return this.editors.has(tab); }

}
