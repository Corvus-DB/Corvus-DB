import { DatabaseType } from "@/common/constants";
import { folderOf, makeFolderOf, needFilesFolder, safeName } from "@/common/filesFolder";
import { FileManager } from "@/common/filesManager";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { serverOf } from "@/shared/servers";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "fs";
import { basename, dirname, extname, join } from "path";
import * as vscode from "vscode";
import { Node } from "../interface/node";

/** Where the query files of a database are: the folder that the user has chosen, and those of earlier versions. */
function folders(node: Node): string[] {
    const { uid } = node, own = folderOf(node), id = uid.replace(/#.*$/, "");
    return [...own ? [own] : [], ...[...new Set([uid, id, `query/${id}`])].map(folder => join(FileManager.storagePath, folder))];
}

export function listQueryFiles(node: Node): string[] {
    const files = folders(node).flatMap(folder => {
        try {
            return readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isFile() && /\.(sql|es)$/i.test(entry.name)).map(({ name }) => join(folder, name));
        } catch {
            return []; // nothing was written for this database yet
        }
    });
    // file databases like SQLite had theirs outside, named after the connection
    const old = join(FileManager.storagePath, `${node.label}.sql`);
    if (serverOf(node.dbType).tree == "tables" && existsSync(old)) files.push(old);
    return files.sort((a, b) => basename(a).localeCompare(basename(b), undefined, { numeric: true }));
}

/** Opens a query file of the database, and creates it if it is not there. Asks for a folder when there is none. */
export async function openQueryFile(node: Node, name: string, content = "") {
    const fileName = name.replace(/[:*?"<>|]/g, "").replace(/[\\/]/g, "_") + extensionOf(node);
    const known = listQueryFiles(node).find(file => basename(file) == fileName), file = known ?? join(await makeFolderOf(node), fileName), created = !known;
    if (created) {
        writeFileSync(file, content, { flag: "wx" }); // never over a file that is there
    }
    const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(file)));
    if (created) DbTreeDataProvider.refresh();
    return editor;
}

/** The file of a connection as a whole. It runs on the active database, so it is not in the folder of one. */
export async function openConnectionFile(node: Node) {
    const name = `${node.label}.sql`, old = join(FileManager.storagePath, name);
    let file = old;
    if (!existsSync(old)) {
        const folder = join(await needFilesFolder(), safeName(node.label));
        mkdirSync(folder, { recursive: true });
        file = join(folder, safeName(name));
        if (!existsSync(file)) writeFileSync(file, "", { flag: "wx" });
    }
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(file)));
}

/** Asks for a name and opens a new, empty query file. */
export async function addQueryFile(node: Node) {
    const file = await askNewFile(node, "query", extensionOf(node));
    if (file) await openQueryFile(node, basename(file, extname(file)));
}

/** Asks for the name of a new file in the folder of a database: `query-1`, or whatever is typed. */
export async function askNewFile(node: Node, stem: string, extension: string): Promise<string | undefined> {
    const folder = await makeFolderOf(node), taken = new Set(listQueryFiles(node).map(file => basename(file).toLowerCase()));
    let next = 1;
    while (existsSync(join(folder, `${stem}-${next}${extension}`)) || taken.has(`${stem}-${next}${extension}`)) next++;
    const name = await askName(`New ${stem == "query" ? "query file" : stem} for ${node.label}`, join(folder, `${stem}-${next}${extension}`), undefined, taken);
    return name && join(folder, name + extension);
}

export async function renameQueryFile(file: string) {
    const name = await askName(`Rename ${basename(file)}`, file, file);
    if (!name) return;
    const edit = new vscode.WorkspaceEdit(); // unlike fs.rename, an open editor follows the file
    edit.renameFile(vscode.Uri.file(file), vscode.Uri.file(join(dirname(file), name + extname(file))));
    await vscode.workspace.applyEdit(edit);
}

/** `suggestion` is a path: its folder and extension are kept. The name comes back without the extension. */
async function askName(title: string, suggestion: string, current?: string, taken?: Set<string>): Promise<string | undefined> {
    const extension = extname(suggestion), bare = (name: string) => name.trim().replace(new RegExp(`\\${extension}$`, "i"), "");
    const name = await vscode.window.showInputBox({
        title, value: basename(suggestion, extension), prompt: "Name of the file",
        validateInput: text => nameProblem(join(dirname(suggestion), bare(text) + extension), bare(text), current) ?? (taken?.has((bare(text) + extension).toLowerCase()) ? `${bare(text) + extension} already exists.` : undefined),
    });
    return name && bare(name);
}

/** Exported for the tests. */
export function nameProblem(file: string, name: string, current?: string): string | undefined {
    if (!name) return "Enter a name.";
    if (/[\\/:*?"<>|]/.test(name) || name.startsWith(".")) return "A name cannot start with a dot or contain \\ / : * ? \" < > |";
    if (file.toLowerCase() != current?.toLowerCase() && existsSync(file)) return `${basename(file)} already exists.`;
}

const extensionOf = ({ dbType }: Node) => dbType == DatabaseType.ES ? ".es" : ".sql";
