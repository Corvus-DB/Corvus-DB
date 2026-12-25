import { existsSync } from "fs";
import { rm } from "fs/promises";
import { join } from "path";
import { window } from "vscode";
import { DatabaseType, ModelType } from "@/common/constants";
import { askWhereToSave } from "@/common/saveDialog";
import type { Node } from "@/model/interface/node";
import type { RedisFolderNode } from "@/model/redis/folderNode";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { HistoryRecorder } from "@/service/common/historyRecorder";
import { asksFirst, assertWritable, Cancelled, confirmChange, connectionOf } from "@/service/guard";
import { type Count, headOf, type Tally, track } from "./files";

const LINES = { filters: { "Dump": ["ndjson"] } };
const amount = (count: number, unit: string) => `${count.toLocaleString()} ${count == 1 ? unit.replace(/s$/, "") : unit}`;

async function ask<T>(answer: Thenable<T | undefined>): Promise<T> {
    const given = await answer;
    if (given === undefined) throw new Cancelled();
    return given;
}
const askName = async (title: string, value: string, wrong: (name: string) => string | undefined = () => undefined) =>
    (await ask(window.showInputBox({ title, value, prompt: "Name", validateInput: text => text.trim() ? wrong(text.trim()) : "Enter a name." }))).trim();

async function save(node: Node, unit: string, target: string, dump: (count: Count) => Promise<number>) {
    const count = await HistoryRecorder.run(node, `dump ${node.label} to ${target}`, async () => track(`Dumping ${node.label}`, unit, dump));
    window.showInformationMessage(`${amount(count, unit)} saved to ${target}.`);
}

/** Saves an index, a collection, a database or keys to files. */
export async function dump(node: Node) {
    const askFile = async (name: string, options = LINES as object) => (await ask(askWhereToSave(name, options))).fsPath;
    if (node.dbType == DatabaseType.ES) {
        const path = await askFile(`${node.label}.ndjson`), { dumpIndex } = await import("./elastic");
        return save(node, "documents", path, count => dumpIndex(node, node.contextValue == ModelType.ES_STREAM, path, count));
    }
    if (node.dbType == DatabaseType.REDIS) {
        const { dumpKeys } = await import("./redis"), { level, childens } = node as RedisFolderNode;
        const prefix = node.contextValue == ModelType.REDIS_FOLDER ? childens[0].split(":").slice(0, level).join(":") : undefined;
        const path = await askFile(`${prefix ?? node.label}.ndjson`);
        return save(node, "keys", path, count => dumpKeys(node, prefix, path, count));
    }
    const { dumpCollection, dumpDatabase } = await import("./mongo");
    if (node.contextValue == ModelType.MONGO_TABLE) {
        const path = await askFile(`${encodeURIComponent(node.label)}.bson`, { filters: { BSON: ["bson"] } });
        return save(node, "documents", path, count => dumpCollection(node, node.database, node.label, path, count));
    }
    const [parent] = await ask(window.showOpenDialog({ canSelectFiles: false, canSelectFolders: true, openLabel: "Dump here", title: `A folder for ${node.label} is made in this one` }));
    const first = join(parent.fsPath, node.database);
    let folder = first;
    for (let i = 2; existsSync(folder); i++) folder = `${first}-${i}`; // never on top of an older dump
    return save(node, "documents", folder, count => dumpDatabase(node, node.database, folder, count).catch(async error => { await rm(folder, { recursive: true, force: true }); throw error; }));
}

/** Asks before anything is written. On production the guard does. */
async function confirm(node: Node, about: string, detail: string) {
    if (asksFirst(node)) await confirmChange(node, [], `${about}\n${detail}`);
    else if (await window.showInformationMessage(`${about}?`, { modal: true, detail }, "Restore") != "Restore") throw new Cancelled();
}

/** Reads what `dump` has saved. */
export async function restore(node: Node) {
    assertWritable(node);
    const isMongo = node.dbType == DatabaseType.MONGO_DB;
    const files = (await ask(window.showOpenDialog({ canSelectMany: isMongo, openLabel: "Restore", ...isMongo ? { title: "Select all files of the dump", filters: { "BSON and metadata": ["bson", "json"] } } : LINES }))).map(({ fsPath }) => fsPath);
    const run = async (into: string, unit: string, task: (count: Count) => Promise<Tally>) => {
        let seen = 0;
        try {
            const { done, skipped, failed, reason } = await HistoryRecorder.run(node, files.map(file => `restore ${file} into ${into}`), async () => track(`Restoring ${into}`, unit, count => task(more => { seen += more; count(more); })));
            const said = [`${amount(done, unit)} restored into ${into}`, skipped && `${skipped.toLocaleString()} skipped`, failed && `${failed.toLocaleString()} failed (${reason})`].filter(Boolean).join(", ") + ".";
            failed ? window.showErrorMessage(said) : window.showInformationMessage(said);
        } catch (error) {
            if (error instanceof Cancelled) window.showWarningMessage(`Stopped. ${amount(seen, unit)} were read before that, and stay in ${into}.`);
            else throw error;
        } finally {
            DbTreeDataProvider.refresh(connectionOf(node));
        }
    };
    if (node.dbType == DatabaseType.ES) {
        const { KIND, exists, restoreIndex, withEs } = await import("./elastic"), { name: before, stream } = await headOf(files[0], KIND);
        const name = await askName(`Restore a ${stream ? "data stream" : "index"}`, before, wrongName), there = await withEs(node, es => exists(es, name));
        await confirm(node, `Restore ${files[0]} into ${name}`, !there ? `${name} will be created.` : stream ? `${name} is there already. Documents with the same _id in its newest index are skipped.` : `${name} is there already. Documents with the same _id are replaced, its mappings stay.`);
        return run(name, "documents", count => restoreIndex(node, name, files[0], count));
    }
    if (node.dbType == DatabaseType.REDIS) {
        const { KIND, restoreKeys } = await import("./redis");
        await headOf(files[0], KIND);
        const replace = "Replace them";
        const answer = await ask(window.showQuickPick(["Skip them", replace], { title: "Keys that are there already", placeHolder: "What to do with keys that are there already" }));
        await confirm(node, `Restore ${files[0]} into database ${node.database || 0}`, `Keys that are there already are ${answer == replace ? "replaced" : "skipped"}.`);
        return run(`database ${node.database || 0}`, "keys", count => restoreKeys(node, files[0], answer == replace, count));
    }
    const { collectionsIn, restoreCollections } = await import("./mongo"), collections = await collectionsIn(files);
    if (!collections.length) throw new Error("There is no collection in these files.");
    const database = node.contextValue == ModelType.CATALOG ? node.database : await askName("Restore into which database?", "");
    await confirm(node, `Restore ${amount(collections.length, "collections")} into ${database}`, `${collections.map(([, name]) => name).join(", ")}\n\nNothing is dropped. Documents whose _id is there already are skipped.`);
    return run(database, "documents", count => restoreCollections(node, database, collections, count));
}

const wrongName = (name: string) => /[A-Z\\/*?"<>| ,#:]/.test(name) || /^([-_+]|\.\.?$)/.test(name) ? "Small letters, digits and most signs, not beginning with -, _ or +." : undefined;

/** Creates an index or a data stream. */
export async function createEs(group: Node) {
    assertWritable(group);
    const stream = group.contextValue == ModelType.ES_STREAM_GROUP, what = stream ? "data stream" : "index", name = await askName(`New ${what}`, "", wrongName);
    const { createStream, withEs } = await import("./elastic");
    const body = stream ? "" : (await ask(window.showInputBox({ title: `New index ${name}`, prompt: "Settings and mappings as JSON. Leave it empty for the defaults.", placeHolder: '{"mappings":{"properties":{"name":{"type":"keyword"}}}}', validateInput: text => { try { text.trim() && JSON.parse(text); } catch (error) { return error.message; } } }))).trim();
    const path = `/${stream ? "_data_stream/" : ""}${encodeURIComponent(name)}`, text = `PUT ${path}${body && `\n${body}`}`;
    await confirmChange(group, [text]);
    await HistoryRecorder.run(group, text, () => withEs(group, es => stream ? createStream(es, name) : es.request("PUT", path, body || undefined)));
    DbTreeDataProvider.refresh(group);
}

export async function deleteEs(node: Node) {
    assertWritable(node);
    const stream = node.contextValue == ModelType.ES_STREAM, text = `DELETE /${stream ? "_data_stream/" : ""}${encodeURIComponent(node.label)}`;
    if (asksFirst(node)) await confirmChange(node, [text]);
    else if (await window.showWarningMessage(`Delete ${node.label}?`, { modal: true, detail: `All its documents are deleted${node.description ? ` (${node.description})` : ""}. This cannot be undone.` }, "Delete") != "Delete") throw new Cancelled();
    const { withEs } = await import("./elastic");
    await HistoryRecorder.run(node, text, () => withEs(node, es => es.request("DELETE", text.slice(7))));
    DbTreeDataProvider.refresh(node.parent);
}
