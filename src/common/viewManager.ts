import { EventEmitter } from "events";
import * as vscode from "vscode";
import { loadApp } from "./webviewHtml";

export interface ViewOption {
    title: string;
    /** Views of one type share a tab. Defaults to the title. */
    type?: string;
    iconPath?: string | { light: vscode.Uri; dark: vscode.Uri };
    preserveFocus?: boolean;
    splitView?: boolean;
    eventHandler: (handler: Hanlder) => void;
}

export class Hanlder {

    /** Late answers for a closed page are dropped. */
    private closed = false;

    constructor(public panel: vscode.WebviewPanel, private events: EventEmitter) {
        panel.onDidDispose(() => { this.closed = true; });
    }

    on(event: string, callback: (content: any) => void): this {
        this.events.on(event, async content => {
            try { await callback(content); } catch (error) { this.emit("error", error?.message ?? String(error)); }
        });
        return this;
    }

    emit(event: string, content?: any) {
        if (!this.closed) this.panel.webview.postMessage({ type: event, content });
    }

}

interface View { panel: vscode.WebviewPanel; events: EventEmitter; ready: boolean }

/** Opens the pages that live in an editor tab. Query results have their own view, see ResultsPanel. */
export class ViewManager {

    private static views = new Map<string, View>();

    public static createWebviewPanel({ title, type = title, iconPath, preserveFocus = true, splitView, eventHandler }: ViewOption): vscode.WebviewPanel {
        const open = this.views.get(type);
        if (open) {
            open.events.removeAllListeners();
            open.panel.title = title;
            if (!open.panel.visible) open.panel.reveal();
            eventHandler(new Hanlder(open.panel, open.events));
            if (open.ready) open.events.emit("init");
            return open.panel;
        }
        const panel = vscode.window.createWebviewPanel(type, title,
            { viewColumn: splitView ? vscode.ViewColumn.Two : vscode.ViewColumn.One, preserveFocus },
            { retainContextWhenHidden: true });
        this.views.set(type, this.attach(panel, eventHandler));
        if (iconPath) {
            panel.iconPath = typeof iconPath == "string" ? vscode.Uri.file(iconPath) : iconPath;
        }
        panel.onDidDispose(() => this.views.delete(type));
        return panel;
    }

    /** Shows a page in a panel that is there already, like that of a custom editor. */
    public static attach(panel: vscode.WebviewPanel, eventHandler: ViewOption["eventHandler"]): View {
        const view: View = { panel, events: new EventEmitter(), ready: false };
        panel.onDidDispose(() => view.events.emit("dispose"));
        panel.webview.onDidReceiveMessage(({ type: event, content }) => {
            if (event == "init") view.ready = true;
            view.events.emit(event, content);
        });
        eventHandler(new Hanlder(panel, view.events));
        loadApp(panel.webview);
        return view;
    }

}
