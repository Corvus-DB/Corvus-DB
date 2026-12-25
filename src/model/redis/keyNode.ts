import { Constants, ModelType, RedisType } from "@/common/constants";
import { Util } from "@/common/util";
import { ViewManager } from "@/common/viewManager";
import { Node } from "@/model/interface/node";
import * as path from "path";
import { ThemeIcon, TreeItemCollapsibleState } from "vscode";
import RedisBaseNode from "./redisBaseNode";

export default class KeyNode extends RedisBaseNode {

    readonly contextValue = ModelType.REDIS_KEY;
    readonly iconPath = new ThemeIcon("key");
    readonly iconDetailPath = path.join(Constants.RES_PATH, `image/redis_connection.png`);
    constructor(readonly label: string, readonly prefix: string, readonly parent: Node) {
        super(label);
        this.init(parent)
        this.collapsibleState = TreeItemCollapsibleState.None
        if (Util.supportColorIcon()) {
            this.iconPath = new ThemeIcon("key", new ThemeIcon('charts.yellow'))
        }
        this.command = {
            title: 'View Key Detail',
            command: 'corvusDB.redis.key.detail',
            arguments: [this]
        }
    }

    async getChildren(): Promise<RedisBaseNode[]> {
        return [];
    }

    public async delete() {
        Util.confirm(`Are you sure you want to delete key ${this.label} ? `, async () => {
            await this.send("del", this.label)
            this.provider.reload()
        })
    }


    public async detail() {

        const client = await this.getClient();
        const type = await client.type(this.label)
        let content: any;
        switch (type) {
            case RedisType.string:
                content = await this.send("get", this.label)
                break;
            case RedisType.hash:
                const hall = await this.send("hgetall", this.label)
                content = Object.keys(hall).map(key => {
                    return { key, value: hall[key] }
                })
                break;
            case RedisType.list:
                content = await this.send("lrange", this.label, 0, -1)
                break;
            case RedisType.set:
                content = await this.send("smembers", this.label)
                break;
            case RedisType.zset:
                content = await this.send("zrange", this.label, 0, -1)
                break;
        }
        const title = `${type}:${this.label}`;

        ViewManager.createWebviewPanel({
            title, type: "Info",
            iconPath: this.iconDetailPath,
            eventHandler: async (handler) => {
                handler.on("init", () => {
                    handler.emit("route", 'keyView')
                }).on("route-keyView", async () => {
                    handler.panel.title = title
                    handler.emit("detail", {
                        res: {
                            content, type, name: this.label,
                            ttl: await client.ttl(this.label)
                        }
                    })
                }).on("refresh", () => {
                    this.detail()
                }).on("update", async (content) => {
                    switch (content.key.type) {
                        case 'string':
                            await this.send("set", content.key.name, content.key.content)
                            handler.emit("msg", `Update key ${content.key.name} to new value success!`)
                            break;
                    }
                }).on("rename", async (content) => {
                    await this.send("rename", content.key.name, content.key.newName)
                    this.detail()
                }).on("del", async (content) => {
                    await this.send("del", content.key.name)
                }).on("ttl", async (content) => {
                    await this.send("expire", content.key.name, content.key.ttl)
                    handler.emit("msg", `Change TTL for key:${content.key.name} success!`)
                }).on("add", async content => {
                    switch (type) {
                        case RedisType.hash:
                            await this.send("hset", this.label, content.key, content.value)
                            break;
                        case RedisType.list:
                            await this.send("lpush", this.label, content.value)
                            break;
                        case RedisType.set:
                            await this.send("sadd", this.label, content.value)
                            break;
                        case RedisType.zset:
                            await this.send("zadd", this.label, 0, content.value)
                            break;
                    }
                    handler.emit("refresh")
                }).on("deleteLine", async content => {
                    switch (type) {
                        case RedisType.hash:
                            await this.send("hdel", this.label, content.key)
                            break;
                        case RedisType.list:
                            await this.send("lrem", this.label, 0, content)
                            break;
                        case RedisType.set:
                            await this.send("srem", this.label, content)
                            break;
                        case RedisType.zset:
                            await this.send("zrem", this.label, content)
                            break;
                    }
                    handler.emit("refresh")
                })
            }
        })

    }

}