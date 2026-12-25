import { writeFile } from "fs/promises";
import { askWhereToSave } from "@/common/saveDialog";
import * as vscode from "vscode";
import { ConfigKey, ModelType } from "@/common/constants";
import { FileManager } from "@/common/filesManager";
import { Global } from "@/common/global";
import { serverIcon } from "@/common/serverIcon";
import { Util } from "@/common/util";
import { ConnectionManager } from "@/service/connectionManager";
import { HistoryRecorder } from "@/service/common/historyRecorder";
import { LiveSession, Resource, ResourceConnection, ResourceContent } from "@/service/connect/resourceConnection";
import { Cancelled, confirmChange } from "@/service/guard";
import { QueryPage } from "@/service/result/query";
import { MessageType } from "@/common/constants";
import { CommandKey, Node } from "../interface/node";
import { InfoNode } from "../other/infoNode";

/** The actions that change nothing. */
const READS = /^(Show|Follow|Live|Inspect|Download|Get messages|Run LogQL|Copy)/;

/** Browses servers that have no tables. What there is to see comes from the driver's ResourceConnection. */
abstract class ResourceBase extends Node {
    abstract readonly path: string[];

    protected async driver(): Promise<ResourceConnection> {
        return await ConnectionManager.getConnection(this) as ResourceConnection;
    }

    async getChildren(): Promise<Node[]> {
        try {
            const resources = await (await this.driver()).list(this.path);
            return resources.length ? resources.map(resource => new ResourceNode(resource, this)) : [new InfoNode("Nothing here")];
        } catch (error) {
            return [new InfoNode(error)];
        }
    }

    async open() {
        await this.report(async () => show(await HistoryRecorder.run(this, `Open ${this.path.join(" > ")}`, async () => (await this.driver()).read(this.path)), this));
    }

    async showActions() {
        await this.report(async () => {
            const actions = (await this.driver()).actions(this.path);
            const picked = await vscode.window.showQuickPick(
                [...actions, { label: "Copy name", icon: "copy", run: async () => Util.copyToBoard(this.label) }].map(action => ({ ...action, label: action.icon ? `$(${action.icon}) ${action.label}` : action.label, action })),
                { placeHolder: this.label });
            if (!picked) return;
            const { action } = picked, inputs: string[] = [], silent = action.label == "Copy name";
            for (const { prompt, value, optional } of "inputs" in action ? action.inputs ?? [] : []) {
                const input = await vscode.window.showInputBox({ prompt, value, ignoreFocusOut: true, validateInput: text => optional || text ? null : "Required" });
                if (input == null) return;
                inputs.push(input);
            }
            if ("file" in action && action.file) {
                const uri = action.file == "open" ? (await vscode.window.showOpenDialog({ canSelectFiles: true }))?.[0]
                    : await askWhereToSave(this.label);
                if (!uri) return;
                inputs.push(uri.fsPath);
            }
            if ("confirm" in action && action.confirm && await vscode.window.showWarningMessage(action.confirm, { modal: true }, "Yes") != "Yes") return;
            if (!READS.test(action.label)) await confirmChange(this, [], [action.label, this.path.join(" > "), ...inputs].filter(Boolean).join(" "));
            const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: action.label },
                () => silent ? action.run(...inputs) : HistoryRecorder.run(this, [action.label, this.path.join(" > "), ...inputs].filter(Boolean).join(" "), () => action.run(...inputs) as Promise<any>));
            if (typeof result == "string") vscode.window.showInformationMessage(result);
            else if (result) await show(result, this);
            this.provider?.reload(this.parent instanceof ResourceBase ? this.parent : this);
            if (this.path.length) this.provider?.reload(this);
        });
    }

    private async report(task: () => Promise<void>) {
        try { await task(); } catch (error) { if (!(error instanceof Cancelled)) vscode.window.showErrorMessage(error?.message ?? String(error)); }
    }
}

export class ResourceConnectionNode extends ResourceBase {
    readonly path: string[] = [];
    contextValue = ModelType.RESOURCE_CONNECTION;

    constructor(readonly key: string, readonly parent: Node) {
        super(key);
        this.init(parent);
        const address = this.host ? [this.host, this.port].filter(Boolean).join(":") : this.socketPath ?? String(this.options?.url ?? this.dbType);
        this.name = parent.name;
        this.label = parent.name && Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true) ? parent.name : address;
        this.description = this.label == address ? this.dbType : address;
        this.iconPath = serverIcon(this.dbType);
        if (this.disable) {
            this.collapsibleState = vscode.TreeItemCollapsibleState.None;
            this.description += " closed";
        }
    }

    copyName() { Util.copyToBoard(this.host); }

    deleteConnection() {
        Util.confirm(`Are you sure you want to delete connection ${this.label}?`, async () => { this.indent({ command: CommandKey.delete }); });
    }
}

export class ResourceNode extends ResourceBase {
    readonly path: string[];
    contextValue = ModelType.RESOURCE;

    constructor(resource: Resource, readonly parent: ResourceBase) {
        super(resource.label ?? resource.name);
        this.path = [...parent.path, resource.name];
        this.uid = `${parent.uid}/${resource.name}`;
        this.init(parent);
        this.description = resource.description ?? "";
        this.tooltip = resource.tooltip ?? resource.name;
        this.iconPath = new vscode.ThemeIcon(resource.icon ?? (resource.folder ? "folder" : "symbol-key"));
        this.command = undefined;
        if (!resource.folder) {
            this.collapsibleState = vscode.TreeItemCollapsibleState.None;
            this.command = { command: "corvusDB.resource.open", title: "Open", arguments: [this] };
        }
    }
}

/** A terminal that is not a shell. */
function openLive({ name, start }: ResourceContent & { kind: "live" }) {
    const write = new vscode.EventEmitter<string>(), title = new vscode.EventEmitter<string>();
    let session: Promise<LiveSession>, over = false;
    const ended = () => { if (over) return; over = true; write.fire("\r\n\x1b[2m[ended]\x1b[0m\r\n"); title.fire(`${name} (ended)`); };
    const pty: vscode.Pseudoterminal = {
        onDidWrite: write.event, onDidChangeName: title.event,
        open: size => {
            session = start({ columns: size?.columns ?? 120, rows: size?.rows ?? 30, ended, write: text => { if (!over) write.fire(text); } });
            session.catch(error => { write.fire(`\x1b[31m${error?.message ?? error}\x1b[0m`); ended(); });
        },
        close: () => { over = true; session?.then(({ stop }) => stop(), () => { }); },
        handleInput: text => { session?.then(({ input }) => { if (!over) input?.(text); }, () => { }); },
        setDimensions: ({ columns, rows }) => { session?.then(({ resize }) => { if (!over) resize?.(columns, rows); }, () => { }); },
    };
    vscode.window.createTerminal({ name, pty }).show();
}

/** As a task: its output stays when it ends. */
export async function runCommand({ name, command, args, cwd, env }: ResourceContent & { kind: "command" }) {
    const task = new vscode.Task({ type: "corvusDB" }, vscode.TaskScope.Global, name, "Corvus DB", new vscode.ProcessExecution(command, args, { cwd, env }));
    task.presentationOptions = { clear: true, reveal: vscode.TaskRevealKind.Always };
    await vscode.tasks.executeTask(task);
}

async function show(content: ResourceContent | undefined, node: ResourceBase) {
    if (!content) return;
    if (content.kind == "live") return void openLive(content);
    if (content.kind == "command") return void await runCommand(content);
    if (content.kind == "text") {
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ content: content.text, language: content.language }), { preview: true });
    } else if (content.kind == "file") {
        const path = await FileManager.record(`resources/${node.key}/${content.name}`, "");
        await writeFile(path, content.data);
        await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(path));
    } else {
        const rows = content.rows ?? [];
        const names = content.fields ?? Object.keys(rows[0] ?? {});
        await QueryPage.send({
            connection: node, type: MessageType.DATA, queryOption: { viewId: node.uid },
            res: { sql: "", costTime: 0, data: rows, fields: names.map(name => typeof name == "string" ? { name } : name), title: node.label, readonly: true },
        });
    }
}
