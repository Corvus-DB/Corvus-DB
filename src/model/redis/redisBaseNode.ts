import { Node } from "@/model/interface/node";
import { RedisConnection } from "@/service/connect/redisConnection";
import { ConnectionManager } from "@/service/connectionManager";
import { HistoryRecorder } from "@/service/common/historyRecorder";
import { confirmChange } from "@/service/guard";
import {Redis} from "ioredis";


export default abstract class RedisBaseNode extends Node {
    pattern = "*";
    level = 0;

    abstract getChildren(): Promise<Node[]>;

    public async getClient(): Promise<Redis> {

        const redis = (await ConnectionManager.getConnection(this)) as RedisConnection
        return new Promise(res => { redis.run(res) })
    }

    /** Sends a command the user asked for: it goes into the history, and is confirmed on production. */
    protected async send(name: string, ...args: (string | number)[]): Promise<any> {
        await confirmChange(this, [textOf(name, args)])
        return this.sendNow(name, ...args)
    }

    protected async sendNow(name: string, ...args: (string | number)[]): Promise<any> {
        const client = await this.getClient() as any, text = textOf(name, args)
        return HistoryRecorder.run(this, text, () => client[name](...args))
    }

}

export const textOf = (name: string, args: (string | number)[]) => [name.toUpperCase(), ...args.map(arg => /^\S+$/.test(String(arg)) ? arg : JSON.stringify(String(arg)))].join(" ")