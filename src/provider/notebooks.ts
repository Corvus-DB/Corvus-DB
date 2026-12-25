import { writeFileSync } from "fs";
import * as vscode from "vscode";
import type { ConnectionNode } from "@/model/database/connectionNode";
import type { Node } from "@/model/interface/node";
import { askNewFile } from "@/model/query/queryFiles";
import { ConnectionManager } from "@/service/connectionManager";
import { connectionOf } from "@/service/guard";
import { ServiceManager } from "@/service/serviceManager";
import { ownerOf } from "@/service/schema";
import type { DatabasePicker } from "./databasePicker";
import { describe, type Favorite, nodeOf } from "./favorites";

const TYPE = "corvusDB-notebook", CHOOSE = "corvusDB.notebook.database";

/** The database of a notebook: names only, the connection itself stays in the settings. */
type Place = Favorite & { connection: string };
interface File { database?: Place; cells: { language: string; markup?: true; text: string[] }[] }

/** Json, with the lines of a cell apart so that changes are easy to compare. Results are not saved. */
export const serializer: vscode.NotebookSerializer = {
    deserializeNotebook(bytes) {
        const text = new TextDecoder().decode(bytes), { database, cells = [] }: File = text.trim() ? JSON.parse(text) : {};
        const data = new vscode.NotebookData(cells.map(({ language, markup, text }) => new vscode.NotebookCellData(markup ? vscode.NotebookCellKind.Markup : vscode.NotebookCellKind.Code, text.join("\n"), language)));
        data.metadata = { database };
        return data;
    },
    serializeNotebook({ metadata, cells }) {
        const file: File = { database: metadata?.database, cells: cells.map(({ kind, languageId, value }) => ({ language: languageId, ...kind == vscode.NotebookCellKind.Markup && { markup: true as const }, text: value.split("\n") })) };
        return new TextEncoder().encode(JSON.stringify(file, null, 2) + "\n");
    },
};

const placeOf = (node: Node): Place => ({ ...describe(node), connection: connectionOf(node).label });
const placeIn = (notebook: vscode.NotebookDocument): Place | undefined => notebook.metadata.database;

/** Its node, without connecting. */
async function resolve(place?: Place): Promise<Node | undefined> {
    const connection = place && (await ServiceManager.instance.provider.getConnectionNodes()).find(({ key }) => key == place.key);
    if (!connection || connection.disable) return undefined;
    return /connection$/i.test(place.type) ? connection : nodeOf(place, connection as ConnectionNode);
}

export class Notebooks {

    readonly subscriptions: vscode.Disposable[];
    private readonly controller = vscode.notebooks.createNotebookController("corvusDB-controller", TYPE, "Corvus DB");
    private readonly statusChanged = new vscode.EventEmitter<void>();
    private runs = 0;

    constructor(private readonly picker: DatabasePicker) {
        this.controller.supportsExecutionOrder = true;
        this.controller.executeHandler = (cells, notebook) => this.run(cells, notebook);
        const prefer = (notebook: vscode.NotebookDocument) => { if (notebook.notebookType == TYPE) this.controller.updateNotebookAffinity(notebook, vscode.NotebookControllerAffinity.Preferred); };
        vscode.workspace.notebookDocuments.forEach(prefer);
        this.subscriptions = [
            this.controller, this.statusChanged,
            vscode.workspace.registerNotebookSerializer(TYPE, serializer, { transientOutputs: true }),
            vscode.workspace.onDidOpenNotebookDocument(prefer),
            vscode.window.onDidChangeActiveNotebookEditor(editor => this.follow(editor?.notebook)),
            vscode.notebooks.registerNotebookCellStatusBarItemProvider(TYPE, {
                onDidChangeCellStatusBarItems: this.statusChanged.event,
                provideCellStatusBarItems: ({ notebook, kind }) => {
                    if (kind == vscode.NotebookCellKind.Markup) return [];
                    const place = placeIn(notebook), item = new vscode.NotebookCellStatusBarItem(place ? `$(database) ${place.name}${place.connection == place.name ? "" : ` · ${place.connection}`}` : "$(database) Choose a database", vscode.NotebookCellStatusBarAlignment.Right);
                    item.command = CHOOSE;
                    return [item];
                },
            }),
        ];
        this.follow(vscode.window.activeNotebookEditor?.notebook);
    }

    /** The notebook that is being edited. */
    static active() {
        const notebook = vscode.window.activeNotebookEditor?.notebook;
        return notebook?.notebookType == TYPE ? notebook : undefined;
    }

    async create(node?: Node) {
        const owner = node ?? ownerOf(ConnectionManager.tryGetConnection()) ?? await this.picker.choose();
        if (!owner) return;
        const data = new vscode.NotebookData([new vscode.NotebookCellData(vscode.NotebookCellKind.Code, "", "sql")]);
        data.metadata = { database: placeOf(owner) };
        const file = await askNewFile(owner, "notebook", ".sqlnb");
        if (!file) return;
        writeFileSync(file, await serializer.serializeNotebook(data, new vscode.CancellationTokenSource().token), { flag: "wx" });
        await vscode.window.showNotebookDocument(await vscode.workspace.openNotebookDocument(vscode.Uri.file(file)));
    }

    async choose(notebook = Notebooks.active()): Promise<Node | undefined> {
        const node = notebook && await this.picker.choose();
        if (!node) return undefined;
        const edit = new vscode.WorkspaceEdit();
        edit.set(notebook.uri, [vscode.NotebookEdit.updateNotebookMetadata({ ...notebook.metadata, database: placeOf(node) })]);
        await vscode.workspace.applyEdit(edit);
        this.statusChanged.fire();
        ConnectionManager.changeActive(node);
        return node;
    }

    /** Makes its database the active one, for completion and the like. */
    private async follow(notebook?: vscode.NotebookDocument) {
        const node = notebook?.notebookType == TYPE && await resolve(placeIn(notebook));
        if (node && node.uid != ConnectionManager.activeNode?.uid) ConnectionManager.changeActive(node);
    }

    /** One after the other. What comes after a cell that failed does not run. */
    private async run(cells: vscode.NotebookCell[], notebook: vscode.NotebookDocument) {
        const node = await resolve(placeIn(notebook)) ?? await this.choose(notebook);
        if (!node) return void vscode.window.showWarningMessage("Choose a database for this notebook first.");
        const { runCell } = await import("@/service/notebook");
        for (const cell of cells) {
            const execution = this.controller.createNotebookCellExecution(cell);
            execution.executionOrder = ++this.runs;
            execution.start(Date.now());
            let went = false;
            try {
                await execution.clearOutput();
                went = await runCell(cell.document.getText(), node, execution);
            } finally {
                execution.end(went, Date.now());
            }
            if (!went) return;
        }
    }

}
