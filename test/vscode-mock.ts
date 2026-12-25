// Just enough of the vscode api to run the extension's services in plain node.
import { mkdtempSync, readFileSync, renameSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { EventEmitter as Emitter } from "events";

export class Position { constructor(public line: number, public character: number) { } }
export class Range {
    constructor(public start: Position, public end: Position) { }
    contains(p: Position) {
        const n = (x: Position) => x.line * 1e6 + x.character;
        return n(p) >= n(this.start) && n(p) <= n(this.end);
    }
}
export class Selection extends Range {
    get active() { return this.end; }
    get isEmpty() { return this.start.line == this.end.line && this.start.character == this.end.character; }
}
export class ThemeColor { constructor(public id: string) { } }
export class ThemeIcon { constructor(public id: string, public color?: ThemeColor) { } }
export class TreeItem { constructor(public label: string, public collapsibleState = 0) { } }
export class Uri {
    constructor(public fsPath: string) { }
    static file(p: string) { return new Uri(p); }
    static parse(p: string) { return new Uri(p); }
    query = "";
    static from({ path, query }: { path: string; query: string }) { return Object.assign(new Uri(path), { query }); }
    toString() { return this.fsPath + this.query; }
}
export class EventEmitter<T> {
    private e = new Emitter();
    event = (fn: (v: T) => void) => { this.e.on("x", fn); return { dispose() { } }; };
    fire(v?: T) { this.e.emit("x", v); }
}
export class CompletionItem { constructor(public label: string, public kind?: number) { } }
export class SnippetString { constructor(public value = "") { } }
export class CodeLens { constructor(public range: Range, public command?: any) { } }
export class Hover { constructor(public contents: any) { } }
export class MarkdownString { constructor(public value = "") { } appendCodeblock(code: string, language = "") { this.value += `\n\`\`\`${language}\n${code}\n\`\`\`\n`; return this; } }
export class WorkspaceEdit { renames: [Uri, Uri][] = []; renameFile(from: Uri, to: Uri) { this.renames.push([from, to]); } }
export class Disposable { constructor(public dispose: () => void) { } }
export class Diagnostic { source = ""; constructor(public range: Range, public message: string, public severity?: number) { } }
export class CodeAction { constructor(public title: string, public kind?: unknown) { } }
export const DiagnosticSeverity = { Error: 0, Warning: 1 }, CodeActionKind = { QuickFix: "quickfix" };
export class TextEdit { constructor(public range: Range, public newText: string) { } }
export const NotebookCellKind = { Markup: 1, Code: 2 };
export class NotebookCellData { constructor(public kind: number, public value: string, public languageId: string) { } }
export class NotebookData { metadata: any; constructor(public cells: NotebookCellData[]) { } }
export class NotebookCellOutput { constructor(public items: any[]) { } }
export const NotebookCellOutputItem = { text: (text: string, mime = "text/plain") => ({ mime, text }), error: ({ message }: Error) => ({ mime: "error", text: message }) };
const numbers = () => new Proxy({}, { get: (_, k) => String(k) }) as any;
export const QuickPickItemKind = { Separator: -1, Default: 0 };
export const TreeItemCollapsibleState = { None: 0, Collapsed: 1, Expanded: 2 };
export const CompletionItemKind = numbers(), SymbolKind = numbers(), ViewColumn = { One: 1, Two: 2 },
    StatusBarAlignment = { Left: 1, Right: 2 }, ProgressLocation = { Notification: 15 };

/** every message the extension posts to a webview, newest last */
export const posted: { type: string; tab?: string; content: any }[] = [];
export const errors: string[] = [];
/** What was asked before something runs. */
export const warnings: string[] = [];
export const statusItems: any[] = [];
/** Those that were built by hand. `accept(item)` and `hide()` are what a user does. */
export const quickPicks: any[] = [];
export const answers: { quickPick?: (items: any) => any; saveDialog?: Uri; openDialog?: Uri[]; inputBox?: (options: any) => string | undefined; warning?: string; information?: string; cancel?: boolean } = {};
const disposable = () => ({ dispose() { } });

function createWebviewPanel(_type: string, title: string) {
    let receive: (m: any) => void;
    const webview = {
        asWebviewUri: (u: Uri) => u,
        postMessage: (m: any) => { posted.push(m); },
        onDidReceiveMessage: (fn: any) => { receive = fn; setTimeout(() => fn({ type: "init" })); return disposable(); },
        html: "",
    };
    const panel = { title, webview, visible: true, reveal() { }, dispose() { }, onDidDispose: disposable, send: (m: any) => receive(m) };
    panels.push(panel);
    return panel;
}
export const panels: any[] = [];
/** What opens a table. */
export const customEditor: { provider?: any } = {};
/** Opens a table in a panel, and gives what its page is sent. */
export async function openCustomEditor(uri: Uri) {
    const panel = createWebviewPanel("", ""), sent: any[] = [];
    panel.webview.postMessage = (message: any) => { sent.push(message); if (message.type == "route") panel.send({ type: `route-${message.content}` }); };
    await customEditor.provider.resolveCustomEditor(customEditor.provider.openCustomDocument(uri), panel);
    const next = async (type: string) => {
        for (let i = 0; i < 400; i++, await new Promise(resolve => setTimeout(resolve, 25))) {
            const at = sent.findIndex(message => [type, "error", "problem", "failed"].includes(message.type));
            if (at >= 0) { const [message] = sent.splice(0, at + 1).slice(-1); if (message.type != type) throw new Error(`${message.type}: ${message.content}`); return message.content; }
        }
        throw new Error(`no ${type}`);
    };
    return { panel, next };
}

/** The results view: shown at once, and its page answers like the real one. */
export const resultsView: { send?: (message: any) => void } = {};
function registerWebviewViewProvider(_id: string, provider: any) {
    let receive: (m: any) => void;
    resultsView.send = m => receive(m);
    const webview = {
        options: {}, html: "", cspSource: "", asWebviewUri: (u: Uri) => u, onDidReceiveMessage: (fn: any) => { receive = fn; return disposable(); },
        postMessage: (m: any) => { if (m.type == "route") receive({ type: "route-results" }); else posted.push(m); },
    };
    provider.resolveWebviewView({ webview, show() { }, onDidDispose: disposable });
    receive!({ type: "init" });
    return disposable();
}

export const window: any = {
    createWebviewPanel, registerWebviewViewProvider, registerFileDecorationProvider: disposable, registerCustomEditorProvider: (id: string, provider: any) => { if (id == "corvusDB.table") customEditor.provider = provider; return disposable(); },
    activeTextEditor: undefined,
    createOutputChannel: () => ({ show() { }, appendLine(s: string) { if (process.env.DEBUG) console.log(s); } }),
    createStatusBarItem: () => { const item: any = { visible: false, show() { item.visible = true; }, hide() { item.visible = false; } }; statusItems.push(item); return item; },
    createTextEditorDecorationType: disposable,
    showErrorMessage: async (m: any) => { errors.push(String(m)); },
    showInformationMessage: async (_: string, options?: any) => { if (options?.detail) warnings.push(options.detail); return answers.information; },
    showQuickPick: async (items: any) => answers.quickPick?.(items),
    createQuickPick: () => {
        const pick: any = { items: [], activeItems: [], selectedItems: [], show() { quickPicks.push(pick); }, dispose() { }, onDidAccept: (fn: any) => { pick.accept = (item: any) => { pick.selectedItems = [item]; fn(); }; }, onDidHide: (fn: any) => { pick.hide = fn; } };
        return pick;
    },
    showInputBox: async (options: any) => answers.inputBox?.(options),
    showWarningMessage: async (message: string, options?: any) => { warnings.push([message, options?.detail].filter(Boolean).join("\n")); return answers.warning; },
    showTextDocument: async (document: any) => window.activeTextEditor = { document, selection: new Selection(new Position(0, 0), new Position(0, 0)) },
    showOpenDialog: async () => answers.openDialog,
    showSaveDialog: async () => answers.saveDialog,
    withProgress: (_: any, task: any) => task({ report() { } }, { isCancellationRequested: answers.cancel, onCancellationRequested() { } }),
    visibleTextEditors: [], onDidChangeVisibleTextEditors: disposable, onDidChangeActiveTextEditor: disposable, onDidChangeTextEditorSelection: disposable,
    createTreeView: () => ({ onDidCollapseElement() { }, onDidExpandElement() { }, dispose() { } }),
};
/** The defaults of package.json. Tests delete without a where, which would ask. */
const { contributes } = JSON.parse(readFileSync(join(process.env.EXT_ROOT!, "package.json"), "utf8"));
export const config: any = {
    ...Object.fromEntries(contributes.configuration.flatMap((section: any) => Object.entries<any>(section.properties)).map(([name, { default: value }]: any) => [name.replace("corvusDB.", ""), value])),
    showTrigger: true, confirmUnsafeQuery: false,
};
export function textDocument(text: string, fileName = "") {
    const offsetAt = ({ line, character }: Position) => text.split("\n").slice(0, line).reduce((sum, { length }) => sum + length + 1, 0) + character, lines = text.split("\n");
    return {
        fileName, version: 1, lineCount: lines.length, lineAt: (i: number) => ({ text: lines[i] }), offsetAt,
        getText: (range?: Range) => range ? text.slice(offsetAt(range.start), offsetAt(range.end)) : text,
        positionAt: (offset: number) => { const before = text.slice(0, offset).split("\n"); return new Position(before.length - 1, before.at(-1)!.length); },
    };
}
export const workspace: any = {
    getConfiguration: () => ({ get: (k: string, d: any) => config[k] ?? d, update: async (k: string, v: any) => { config[k] = v; } }),
    openTextDocument: async ({ fsPath }: Uri) => textDocument(readFileSync(fsPath, "utf8"), fsPath),
    applyEdit: async (edit: WorkspaceEdit) => edit.renames.forEach(([from, to]) => renameSync(from.fsPath, to.fsPath)),
    fs: { delete: async ({ fsPath }: Uri) => rmSync(fsPath) },
    registerTextDocumentContentProvider: disposable, onDidSaveTextDocument: disposable, onDidCloseTextDocument: disposable, onDidChangeConfiguration: disposable, onDidChangeTextDocument: disposable,
};
export const languages: any = new Proxy({}, { get: () => disposable });
export const commands: any = { registerCommand: disposable, executeCommand: async () => undefined };
/** Terminals that are not a shell, and what ran as a task. */
export const terminals: any[] = [], ran: any[] = [];
window.createTerminal = (option: any) => { terminals.push(option); return { show() { } }; };
export class Task { presentationOptions: any; constructor(public definition: any, public scope: any, public name: string, public source: string, public execution: any) { } }
export class ProcessExecution { constructor(public process: string, public args: string[], public options?: any) { } }
export const TaskScope = { Global: 1, Workspace: 2 }, TaskRevealKind = { Always: 1 }, tasks = { executeTask: async (task: any) => { ran.push(task); } };
export const env: any = { clipboard: { text: "", async writeText(text: string) { this.text = text; }, async readText() { return this.text; } }, opened: [] as string[], async openExternal(uri: any) { this.opened.push(uri); return true; } };
export const extensions = { getExtension: () => ({ extensionPath: process.env.EXT_ROOT }) };

function memento() {
    const m = new Map<string, any>();
    return { get: (k: string, d?: any) => m.has(k) ? m.get(k) : d, update: async (k: string, v: any) => { m.set(k, v); }, keys: () => [...m.keys()] };
}
/** The keychain. A probe from "another start" makes the extension trust it. */
const kept = new Map<string, string>([["corvusDB.probe", "another start"]]);
export const secrets: any = { kept, get: async (key: string) => kept.get(key), store: async (key: string, value: string) => { kept.set(key, value); }, delete: async (key: string) => { kept.delete(key); }, onDidChange: disposable };
export const context: any = {
    secrets,
    extensionPath: process.env.EXT_ROOT, subscriptions: [], globalState: memento(), workspaceState: memento(),
    globalStoragePath: mkdtempSync(join(tmpdir(), "corvusDB-")),
};
