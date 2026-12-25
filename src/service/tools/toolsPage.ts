import { createHash } from "crypto";
import { askWhereToSave } from "@/common/saveDialog";
import { createReadStream } from "fs";
import { readFile, writeFile } from "fs/promises";
import { basename } from "path";
import { commands, env, window, workspace, type Disposable, type WebviewPanel } from "vscode";
import { CacheKey } from "@/common/constants";
import { filesToExport } from "@/common/filesFolder";
import { FileManager } from "@/common/filesManager";
import { Global } from "@/common/global";
import { GlobalState, WorkState } from "@/common/state";
import { ViewManager } from "@/common/viewManager";
import { services } from "@/model/interface/services"; // importing them here would split the main bundle
import { serverOf } from "@/shared/servers";
import type { ConnectionConfig } from "../connect/config/connectionConfig";
import { buildTransfer, combine, planOf, readTransfer, SCOPES, writeQueries, type Transfer } from "./transfer";

const PREFIX = "corvusDB.", TINY = "https://api.tinify.com", TINY_KEY = "tinypngKey";
let page: WebviewPanel | undefined;

/** The page behind the gear: settings, connections, developer and image tools. */
export function openTools() {
    if (page) return page.reveal(); // what was typed or drawn stays
    let watching: Disposable, pending: Transfer | undefined;
    page = ViewManager.createWebviewPanel({
        title: "Settings and tools", preserveFocus: false, iconPath: Global.getExtPath("resources", "logo.png"),
        eventHandler: handler => {
            const sendSettings = () => handler.emit("settings", settings());
            const sendConnections = () => handler.emit("connections", SCOPES.flatMap(scope => Object.entries(stored()[scope]).map(([key, { name, dbType, host }]) => ({
                id: `${scope}:${key}`, name: name || host || key, type: serverOf(dbType).label, host, workspace: scope == "workspace",
            }))));
            const sendKey = async () => handler.emit("tinyKey", !!await Global.context.secrets.get(TINY_KEY));
            watching = workspace.onDidChangeConfiguration(event => { if (event.affectsConfiguration("corvusDB")) sendSettings(); });
            handler.on("init", () => handler.emit("route", "tools"))
                .on("route-tools", () => { sendSettings(); sendConnections(); return sendKey(); })
                .on("dispose", () => { watching.dispose(); page = undefined; })
                .on("set", ({ key, value }) => {
                    if (!settings().some(section => section.settings.some(setting => setting.key == key))) throw new Error(`There is no setting ${key}.`);
                    return Global.updateConfig(key.slice(PREFIX.length), value);
                })
                .on("reset", async (keys: string[]) => {
                    for (const key of keys) await Global.updateConfig(key.slice(PREFIX.length), undefined);
                })
                .on("moreSettings", () => commands.executeCommand("workbench.action.openSettings", "@ext:" + Global.context.extension.id))
                .on("editConfig", () => commands.executeCommand("corvusDB.connection.config"))
                .on("connections", sendConnections)
                .on("export", async ({ ids, queries }) => {
                    const file = JSON.stringify(buildTransfer(await whole(), ids, FileManager.storagePath, queries, filesToExport()), services.ServiceManager.instance.connectService.trim, 2);
                    await save(handler.emit.bind(handler), "connections.json", file);
                })
                .on("chooseImport", async () => {
                    const [file] = await window.showOpenDialog({ openLabel: "Read", filters: { "Exported connections": ["json"] } }) ?? [];
                    if (!file) return;
                    pending = undefined;
                    try { pending = readTransfer(await readFile(file.fsPath, "utf8"), FileManager.storagePath); }
                    catch (error) { throw new Error(`${basename(file.fsPath)} cannot be imported: ${error.message}`); }
                    handler.emit("importPlan", { file: basename(file.fsPath), ...planOf(stored(), pending) });
                })
                .on("import", async ({ overwrite, queries }) => {
                    if (!pending) return;
                    const before = await whole(), next = combine(before, pending, overwrite), touched = overwrite ? before : pending;
                    const written = queries ? writeQueries(FileManager.storagePath, pending.queries, overwrite) : 0;
                    await services.ConnectionStore.replace(Global.context.globalState, next.global);
                    await services.ConnectionStore.replace(Global.context.workspaceState, next.workspace);
                    for (const key of SCOPES.flatMap(scope => Object.keys(touched[scope]))) services.ConnectionManager.removeConnection(key); // they may lead elsewhere now
                    pending = undefined;
                    services.DbTreeDataProvider.refresh();
                    sendConnections();
                    handler.emit("imported", written);
                })
                .on("copy", (text: string) => env.clipboard.writeText(text))
                .on("save", ({ name, text, base64 }) => save(handler.emit.bind(handler), name, base64 == null ? text : Buffer.from(base64, "base64")))
                .on("hash", async (text: string) => handler.emit("hashes", { source: "", hashes: await hashesOf([Buffer.from(text)]) }))
                .on("hashFile", async () => {
                    const [file] = await window.showOpenDialog({ openLabel: "Hash" }) ?? [];
                    if (file) handler.emit("hashes", { source: basename(file.fsPath), hashes: await hashesOf(createReadStream(file.fsPath)) });
                })
                .on("tinyKey", async (key: string) => {
                    await (key ? Global.context.secrets.store(TINY_KEY, key) : Global.context.secrets.delete(TINY_KEY));
                    await sendKey();
                })
                .on("compress", async (base64: string) => {
                    try { handler.emit("compressed", await compress(Buffer.from(base64, "base64"), await Global.context.secrets.get(TINY_KEY))); }
                    catch (error) { handler.emit("compressed", null); throw error; }
                });
        },
    });
}

/** The settings of the manifest with their values. */
function settings() {
    const values = workspace.getConfiguration();
    return (Global.context.extension.packageJSON.contributes.configuration as any[]).map(({ title, properties }) => ({
        title, settings: Object.entries<any>(properties).map(([key, { type, default: standard, description, enum: options, minimum, maximum }]) => ({ key, type, standard, description, options, minimum, maximum, value: values.get(key) })),
    }));
}

const whole = async (): Promise<ConnectionConfig> => ({ global: await services.ConnectionStore.load(Global.context.globalState), workspace: await services.ConnectionStore.load(Global.context.workspaceState) });
/** Without the passwords. */
const stored = (): ConnectionConfig => ({ global: GlobalState.get(CacheKey.CONNECTIONS, {}), workspace: WorkState.get(CacheKey.CONNECTIONS, {}) });

async function save(emit: (type: string, content: string) => void, name: string, content: string | Buffer) {
    const extension = name.split(".").pop();
    const target = await askWhereToSave(name, { filters: { [extension]: [extension] } });
    if (!target) return;
    await writeFile(target.fsPath, content);
    emit("saved", target.fsPath);
}

/** Exported for the tests. */
export async function hashesOf(chunks: AsyncIterable<Buffer> | Buffer[]): Promise<Record<string, string>> {
    const hashes = ["md5", "sha1", "sha256", "sha512"].map(name => ({ name, hash: createHash(name) }));
    for await (const chunk of chunks) for (const { hash } of hashes) hash.update(chunk);
    return Object.fromEntries(hashes.map(({ name, hash }) => [name.toUpperCase().replace("SHA", "SHA-"), hash.digest("hex")]));
}

async function compress(image: Buffer, key?: string) {
    if (!key) throw new Error("Enter your TinyPNG key first.");
    const headers = { authorization: `Basic ${Buffer.from(`api:${key}`).toString("base64")}` };
    const answer = await fetch(`${TINY}/shrink`, { method: "POST", headers, body: new Uint8Array(image), redirect: "error" });
    const { output, message } = await answer.json() as { output?: { url: string }; message?: string };
    if (!output) throw new Error(`TinyPNG: ${message ?? answer.statusText}`);
    if (new URL(output.url).origin != TINY) throw new Error("TinyPNG answered with an address that is not its own.");
    const result = await fetch(output.url, { headers, redirect: "error" });
    if (!result.ok) throw new Error(`TinyPNG: ${result.statusText}`);
    return Buffer.from(await result.arrayBuffer()).toString("base64");
}
