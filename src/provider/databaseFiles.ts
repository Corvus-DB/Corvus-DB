import { closeSync, openSync, readSync } from "fs";
import { basename, resolve } from "path";
import { commands, window, workspace, type CustomDocument, type CustomReadonlyEditorProvider, type Uri, type WebviewPanel } from "vscode";
import { DatabaseType } from "@/common/constants";
import type { Node } from "@/model/interface/node";
import { NodeUtil } from "@/model/nodeUtil";
import type { ServiceManager } from "@/service/serviceManager";

/** By what is in the file: names like .db are used for other things too. An empty file is a new SQLite database. */
export function kindOfFile(path: string): DatabaseType | undefined {
    const start = startOf(path);
    return !start.length || start.toString("latin1") == "SQLite format 3\0" ? DatabaseType.SQLITE : start.toString("latin1", 8, 12) == "DUCK" ? DatabaseType.DUCKDB : undefined;
}
function startOf(path: string): Buffer {
    const file = openSync(path, "r"), start = Buffer.alloc(16);
    try { return start.subarray(0, readSync(file, start, 0, 16, 0)); } finally { closeSync(file); }
}

export const isParquet = (path: string) => startOf(path).toString("latin1", 0, 4) == "PAR1";

/** Its connection: the one that is there, or a new one. */
export async function connectionTo(path: string, { provider }: ServiceManager): Promise<Node | undefined> {
    const dbType = kindOfFile(path), find = async () => (await provider.getConnectionNodes()).find(node => node.dbType == dbType && node.dbPath && resolve(node.dbPath) == resolve(path));
    if (!dbType) return undefined;
    const known = await find();
    if (known) return known;
    const node = NodeUtil.of({ dbType, dbPath: path, name: basename(path), global: !workspace.workspaceFolders?.length, host: "127.0.0.1", options: {} });
    node.initKey();
    await provider.addConnection(node);
    return find();
}

/** A click on a database file opens it in the Connections view. */
export class DatabaseFiles implements CustomReadonlyEditorProvider {
    static readonly view = "corvusDB.file";
    constructor(private readonly services: ServiceManager) { }
    async open(uri: Uri): Promise<boolean> {
        if (uri.scheme == "file" && isParquet(uri.fsPath)) {
            await (await import("@/service/parquet")).openParquet(uri.fsPath);
            return true;
        }
        const node = uri.scheme == "file" ? await connectionTo(uri.fsPath, this.services) : undefined;
        if (node) await this.services.reveal(node);
        return !!node;
    }
    openCustomDocument(uri: Uri): CustomDocument { return { uri, dispose() { } }; }
    async resolveCustomEditor({ uri }: CustomDocument, panel: WebviewPanel) {
        try { if (!await this.open(uri)) await commands.executeCommand("vscode.openWith", uri, "default"); }
        catch (error) { window.showErrorMessage(error?.message ?? String(error)); }
        setTimeout(() => panel.dispose()); // not while it is still being opened
    }
}
