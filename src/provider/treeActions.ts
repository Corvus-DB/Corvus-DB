import { QuickPickItemKind, window } from "vscode";
import { ModelType } from "@/common/constants";
import { GlobalState } from "@/common/state";
import type { ConnectionNode } from "@/model/database/connectionNode";
import type { Node } from "@/model/interface/node";
import { ConnectionStore } from "@/service/common/connectionStore";
import { DatabaseCache } from "@/service/common/databaseCache";
import { connectionOf } from "@/service/guard";
import type { ServiceManager } from "@/service/serviceManager";
import { serverOf } from "@/shared/servers";
import { toggle } from "./favorites";
import { DbTreeDataProvider, filterOf, FILTERS } from "./treeDataProvider";

/** Puts order in the tree: groups, favorites, copies and filters. None of it needs the server. */

const isConnection = (node: Node) => connectionOf(node) == node;

export async function toggleFavorite(node: Node) {
    if (isConnection(node)) await ConnectionStore.patch(node.context!, node.key, { favorite: !node.favorite });
    else await toggle(node);
    DbTreeDataProvider.refresh();
}

const askName = (title: string, value = "") => window.showInputBox({ title, value, prompt: "Name of the group", validateInput: text => text.trim() ? undefined : "Enter a name." }).then(name => name?.trim());

export async function moveToGroup(node: Node) {
    const groups = await node.provider!.groups(), none = "No group", fresh = "New group…";
    const items = [...groups.map(label => ({ label, iconPath: undefined, description: label == node.group ? "it is here" : "" })), { label: "", kind: QuickPickItemKind.Separator }, { label: `$(add) ${fresh}`, id: fresh }, ...node.group ? [{ label: `$(close) ${none}`, id: none }] : []];
    const picked = groups.length || node.group ? await window.showQuickPick(items, { title: `Move ${node.label} to a group` }) as { label: string; id?: string } | undefined : { label: "", id: fresh };
    if (!picked) return;
    const group = picked.id == fresh ? await askName("New group") : picked.id == none ? "" : picked.label;
    if (group != null) await putInGroup(node, group);
}

export async function putInGroup(node: Node, group: string, favorite = false) {
    await ConnectionStore.patch(node.context!, node.key, { group: group || undefined, favorite: favorite || undefined });
    DbTreeDataProvider.refresh();
}

/** Without a name the connections go back to the list. */
async function rename(folder: Node, name: string | undefined) {
    for (const node of await folder.provider!.getConnectionNodes()) if (node.group == folder.label) await ConnectionStore.patch(node.context!, node.key, { group: name });
    DbTreeDataProvider.refresh();
}
export async function renameGroup(folder: Node) {
    const name = await askName(`Rename ${folder.label}`, folder.label);
    if (name && name != folder.label) await rename(folder, name);
}
export const ungroup = (folder: Node) => rename(folder, undefined);

/** Its copy opens in the form, to change what is different. */
export async function duplicate(node: Node, services: ServiceManager) {
    const all = await ConnectionStore.load(node.context!), saved = all[node.key] as any;
    let id = Date.now();
    while (all[id]) id++; // two copies in one millisecond
    const key = String(id);
    const names = new Set((await node.provider!.getConnectionNodes()).map(({ label }) => label)), first = `${node.label} copy`;
    let name = first;
    for (let i = 2; names.has(name); i++) name = `${first} ${i}`;
    await ConnectionStore.put(node.context!, key, { ...saved, key, name, favorite: undefined, uid: undefined, ...saved.ssh && { ssh: { ...saved.ssh, key } } });
    DbTreeDataProvider.refresh();
    const copy = (await node.provider!.getConnectionNodes()).find(each => each.key == key);
    await services.connectService.openConnect(node.provider!, copy as ConnectionNode);
}

const setFilter = async (node: Node, text: string) => {
    await GlobalState.update(FILTERS, { ...GlobalState.get<object>(FILTERS, {}), [node.uid]: text || undefined });
    DbTreeDataProvider.refresh(node);
};

/** Shows only some of what is in a group of the tree. */
export async function filter(node: Node) {
    const text = await window.showInputBox({ title: `Filter ${node.label}`, value: filterOf(node), placeHolder: "order, user*, !*_old", prompt: "Part of a name, or a pattern with *. Several with commas, ! leaves out. Empty shows everything." });
    if (text != null) await setFilter(node, text.trim());
}

/** Leaves a database out of the tree. */
export async function hide(node: Node) {
    const parent = node.parent!, add = (list = "") => [list.trim(), `!${node.label}`].filter(Boolean).join(", ");
    if (node.contextValue == ModelType.SCHEMA && serverOf(node.dbType).tree == "catalogs") {
        await setFilter(parent, add(filterOf(parent)));
        return;
    }
    const connection = connectionOf(node), before = connection.includeDatabases, change = async (includeDatabases?: string) => {
        await ConnectionStore.patch(connection.context!, connection.key, { includeDatabases });
        DatabaseCache.clearDatabaseCache(connection.uid);
        DbTreeDataProvider.refresh();
    };
    await change(add(before));
    // not awaited: the message stays until somebody closes it
    window.showInformationMessage(`${node.label} is hidden. "Show databases" in the form of the connection has it.`, "Undo").then(answer => answer && change(before));
}
