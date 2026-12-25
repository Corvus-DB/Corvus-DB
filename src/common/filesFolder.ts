import { mkdirSync, readdirSync, statSync } from "fs";
import { homedir } from "os";
import { isAbsolute, join, relative } from "path";
import { Uri, window, workspace } from "vscode";
import type { Node } from "@/model/interface/node";
import { Cancelled, connectionOf } from "@/service/guard";
import { Global } from "./global";
import { LAST_FOLDER } from "./saveDialog";
import { GlobalState } from "./state";

/**
 * The folder that the user has chosen for query files and notebooks. In it every database has a folder that is called like it,
 * and it is kept here which one belongs to which: names can change, and two connections can have the same.
 */

const SETTING = "filesFolder", OWNERS = "corvusDB.fileFolders";
const isFolder = (path: string) => { try { return statSync(path).isDirectory(); } catch { return false; } };
const written = () => String(Global.getConfig(SETTING) ?? "").trim().replace(/^~(?=$|[\\/])/, homedir());

/** Undefined when none was chosen, or when it is not there now. */
export function filesFolder(): string | undefined {
    const path = written();
    return isAbsolute(path) && isFolder(path) ? path : undefined;
}

/** Asks for the folder. */
export async function chooseFilesFolder(): Promise<string> {
    const start = filesFolder() ?? workspace.workspaceFolders?.[0]?.uri.fsPath ?? homedir();
    const [folder] = await window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, openLabel: "Use This Folder", title: "Folder for query files and notebooks", defaultUri: Uri.file(start) }) ?? [];
    if (!folder) throw new Cancelled();
    await Global.updateConfig(SETTING, folder.fsPath);
    await GlobalState.update(LAST_FOLDER, folder.fsPath); // exports and dumps begin there too
    return folder.fsPath;
}

/** For whatever is about to create a file. Without a folder it asks, and when that is dismissed nothing is created. */
export async function needFilesFolder(): Promise<string> {
    const known = filesFolder(), before = written(), choose = "Choose Folder…";
    if (known) return known;
    const detail = `${before ? `${before} is not there now.` : "No folder is selected yet."} Your query files and notebooks are saved in it, in a folder for each connection and database. You are asked only once, and can change it with the setting corvusDB.filesFolder.`;
    if (await window.showInformationMessage("Where should your files be saved?", { modal: true, detail }, choose) != choose) throw new Cancelled();
    return chooseFilesFolder();
}

const owners = () => GlobalState.get<Record<string, string>>(OWNERS, {});
export const idOf = ({ uid }: Node) => uid.replace(/#.*$/, "");
export const safeName = (name: string) => String(name).replace(/[\\/:*?"<>|\0-\x1f]/g, "_").replace(/^\.+|[. ]+$/g, "_") || "_";

/** Where the files of a database are, relative to the folder. ponytail: a connection that is deleted and made again gets a folder of its own, "shop 2" */
function placeOf(node: Node): string {
    const all = owners(), id = idOf(node), own = all[id];
    if (own) return own;
    const connection = connectionOf(node), { database, schema } = connection == node ? {} as Partial<Node> : node;
    const name = [connection.label, database, schema != database && schema].filter(Boolean).map(part => safeName(part as string)).join("/"), taken = new Set(Object.values(all).map(path => path.toLowerCase()));
    let free = name;
    for (let i = 2; taken.has(free.toLowerCase()); i++) free = `${name} ${i}`;
    return free;
}

/** The folder of a database, when one was chosen. It need not be there. */
export function folderOf(node: Node): string | undefined {
    const root = filesFolder(), place = root && placeOf(node), folder = root && join(root, place!);
    // found by its name, on a new computer for example: from now on it belongs to this one
    if (folder && !owners()[idOf(node)] && isFolder(folder) && readdirSync(folder).some(name => /\.(sql|es|sqlnb)$/i.test(name))) GlobalState.update(OWNERS, { ...owners(), [idOf(node)]: place });
    return folder;
}

/** The same for a new file: it asks if it has to, and creates the folder. */
export async function makeFolderOf(node: Node): Promise<string> {
    const root = await needFilesFolder(), place = placeOf(node), folder = join(root, place);
    mkdirSync(folder, { recursive: true });
    await GlobalState.update(OWNERS, { ...owners(), [idOf(node)]: place });
    return folder;
}

/** The id of the database that a file in there belongs to. */
export function ownerIdOf(folder: string): string | undefined {
    const root = filesFolder();
    return root && Object.entries(owners()).find(([, place]) => relative(join(root, place), folder) == "")?.[0];
}

/** All query files in there, with the path they have in an export: the id of the database, then the name. */
export function filesToExport(): [path: string, file: string][] {
    const root = filesFolder();
    if (!root) return [];
    return Object.entries(owners()).filter(([, place]) => isFolder(join(root, place)))
        .flatMap(([id, place]) => readdirSync(join(root, place)).filter(name => /\.(sql|es)$/i.test(name)).map((name): [string, string] => [`${id.replace(/\/{2,}/g, "/")}/${name}`, join(root, place, name)]));
}
