import { serverIcon } from "@/common/serverIcon";
import { DatabaseType } from "@/shared/servers";
import { ConfigKey, ModelType } from "@/common/constants";
import { Global } from "@/common/global";
import { Util } from "@/common/util";
import { ViewManager } from "@/common/viewManager";
import { CommandKey, Node } from "@/model/interface/node";
import { NodeUtil } from "@/model/nodeUtil";
import { HistoryRecorder } from "@/service/common/historyRecorder";
import { confirmChange } from "@/service/guard";
import type { Redis } from "ioredis";
import * as vscode from "vscode";
import { InfoNode } from "../other/infoNode";
import { RedisFolderNode } from "./folderNode";
import RedisBaseNode from "./redisBaseNode";

/** Splits at spaces, except in quotes: `set greeting "hello world"`. */
export function splitCommand(line: string): string[] {
    return (line.match(/"(?:\\.|[^"\\])*"(?!\S)|'[^']*'(?!\S)|\S+/g) ?? []).map(part => {
        if (part.length > 1 && part.startsWith("'") && part.endsWith("'")) return part.slice(1, -1);
        try { return part.startsWith('"') ? JSON.parse(part) : part; } catch { return part; }
    });
}

/** Reads the keys in steps, because KEYS stops the server for everybody until it has all of them. */
export async function scanKeys(client: Pick<Redis, "scan">, limit = 50_000, step = 5000): Promise<{ keys: string[]; more: boolean }> {
    const keys = new Set<string>();
    let cursor = "0";
    do {
        const [next, found] = await client.scan(cursor, "COUNT", step);
        for (const key of found) keys.add(key); // it may give one twice
        cursor = String(next);
    } while (cursor != "0" && keys.size < limit);
    return { keys: [...keys].slice(0, limit), more: cursor != "0" || keys.size > limit };
}

/** These stay out of the history, as in redis-cli. */
const HAS_PASSWORD = /^(auth|hello|migrate|acl\s+setuser|config\s+set\b.*(pass|auth|user))\b/i;

export class RedisConnectionNode extends RedisBaseNode {


    contextValue = ModelType.REDIS_CONNECTION;
    iconPath: string | vscode.ThemeIcon = serverIcon(DatabaseType.REDIS);

    constructor(readonly key: string, readonly parent: Node) {
        super(key)
        this.init(parent)
        this.label = (this.usingSSH) ? `${this.ssh.host}@${this.ssh.port}` : `${this.host}@${this.port}`;
        if ( parent.name) {
            this.name = parent.name
            const preferName = Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true)
            preferName ? this.label = parent.name : this.description = parent.name;
        }
        if (this.disable) {
            this.collapsibleState = vscode.TreeItemCollapsibleState.None;
            this.description = (this.description||'') + " closed"
            return;
        }
    }

    async getChildren(): Promise<Node[]> {
        const client = await this.getClient()
        const { keys, more } = await scanKeys(client), nodes: Node[] = RedisFolderNode.buildChilds(this, keys)
        return more ? [new InfoNode(`Only the first ${keys.length.toLocaleString()} keys are shown`), ...nodes] : nodes
    }
    async openTerminal(): Promise<any> {
        const client = await this.getClient()
        ViewManager.createWebviewPanel({
            splitView: true, title: `${this.host}@${this.port}`, preserveFocus: false,
            iconPath: {
                light: Util.getExtPath("image", "terminal_light.png"),
                dark: Util.getExtPath("image", "terminal_dark.svg"),
            },
            eventHandler: (handler) => {
                handler.on("init", () => {
                    handler.emit("route", 'terminal')
                }).on("route-terminal", async () => {
                    handler.emit("config", NodeUtil.removeParent(this))
                }).on("exec", async (content) => {
                    if (!content) {
                        return;
                    }
                    const [command, ...args] = splitCommand(content)
                    if (/^(p|s)?subscribe$|^monitor$/i.test(command)) throw new Error(`${command} needs a connection of its own, use redis-cli for it.`)
                    await confirmChange(this, [content])
                    const send = () => client.send_command(command, args)
                    const reply = await (HAS_PASSWORD.test(content.trim()) ? send() : HistoryRecorder.run(this, content, send))
                    handler.emit("result", reply)
                }).on("exit", () => {
                    handler.panel.dispose()
                })
            }
        })
    }

    async showStatus(): Promise<any> {
        const client = await this.getClient()
        let shown = false;
        ViewManager.createWebviewPanel({
            title: "Redis Server Status",
            eventHandler: (handler) => {
                handler.on("init", () => {
                    handler.emit("route", 'redisStatus')
                }).on("route-redisStatus", async () => {
                    if (shown && !handler.panel.visible) return; // it can ask every 2 seconds
                    shown = true;
                    handler.emit("info", await client.info())
                })
            }
        })
    }

    public copyName() {
        Util.copyToBoard(this.host)
    }

    public async deleteConnection(context: vscode.ExtensionContext) {

        Util.confirm(`Are you sure you want to Delete Connection ${this.label} ? `, async () => {
            this.indent({ command: CommandKey.delete })
        })

    }

}

