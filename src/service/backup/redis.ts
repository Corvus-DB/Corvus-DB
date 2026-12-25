import type { Redis } from "ioredis";
import type { Node } from "@/model/interface/node";
import type { RedisConnection } from "@/service/connect/redisConnection";
import { ConnectionManager } from "@/service/connectionManager";
import { type Count, headOf, linesOf, type Tally, writeInSteps } from "./files";

export const KIND = "redis";
const STEP = 500;

const withRedis = <T>(node: Node, task: (redis: Redis) => Promise<T>) =>
    ConnectionManager.using(node, async connection => task(await new Promise<Redis>(resolve => (connection as RedisConnection).run(resolve))));

/** The answers to several commands. The first that failed is thrown, unless `keep`. */
async function all(pipeline: any, keep = false): Promise<[Error | null, any][]> {
    const answers = await pipeline.exec(), wrong = !keep && answers.find(([error]: [Error]) => error);
    if (wrong) throw wrong[0];
    return answers;
}

/** The keys as DUMP gives them, one per line. `prefix` is that of a folder: it has the key itself and all below it. */
export async function dumpKeys(node: Node, prefix: string | undefined, path: string, count: Count) {
    const seen = new Set<string>(), pattern = prefix == null ? "*" : `${prefix.replace(/[\\*?[\]]/g, "\\$&")}*`;
    await withRedis(node, redis => writeInSteps(path, async add => {
        await add(JSON.stringify({ dump: KIND, database: node.database }) + "\n");
        let cursor: any = "0";
        do {
            const [next, found] = await (redis as any).scanBuffer(cursor, "MATCH", pattern, "COUNT", STEP) as [Buffer, Buffer[]];
            cursor = String(next);
            const keys = found.filter(key => {
                const id = key.toString("latin1"), name = key.toString(); // latin1 keeps every byte apart
                if (seen.has(id) || prefix != null && name != prefix && !name.startsWith(`${prefix}:`)) return false; // it may give one twice
                return seen.add(id);
            });
            for (let from = 0; from < keys.length; from += STEP) {
                const some = keys.slice(from, from + STEP), pipeline: any = redis.pipeline();
                for (const key of some) pipeline.dumpBuffer(key).pttl(key);
                const answers = await all(pipeline), now = Date.now();
                let written = 0;
                for (const [i, key] of some.entries()) {
                    const value: Buffer | null = answers[2 * i][1], left: number = answers[2 * i + 1][1], text = key.toString();
                    if (!value || left == -2) { seen.delete(key.toString("latin1")); continue; } // gone since
                    await add(JSON.stringify({ ...Buffer.from(text).equals(key) ? { key: text } : { key64: key.toString("base64") }, ...left >= 0 && { expires: now + left }, value: value.toString("base64") }) + "\n");
                    written++;
                }
                count(written);
            }
        } while (cursor != "0");
    }));
    return seen.size;
}

/** Keys that are there already are skipped or replaced. Those that have expired since are skipped. */
export async function restoreKeys(node: Node, path: string, replace: boolean, count: Count): Promise<Tally> {
    await headOf(path, KIND);
    const tally: Tally = { done: 0, skipped: 0, failed: 0 };
    await withRedis(node, async redis => {
        let batch: any[][] = [];
        const send = async () => {
            if (!batch.length) return;
            const pipeline: any = redis.pipeline();
            for (const args of batch) pipeline.restore(...args);
            for (const [error] of await all(pipeline, true)) {
                if (!error) tally.done++;
                else if (/^BUSYKEY/.test(error.message)) tally.skipped++;
                else { tally.failed++; tally.reason ??= error.message; }
            }
            const sent = batch.length;
            batch = [];
            count(sent);
        };
        let first = true;
        for await (const line of linesOf(path)) {
            if (first) { first = false; continue; }
            if (!line.trim()) continue;
            const { key, key64, expires, value } = JSON.parse(line), left = expires == null ? 0 : expires - Date.now();
            if (expires != null && left <= 0) { tally.skipped++; continue; }
            batch.push([key ?? Buffer.from(key64, "base64"), left, Buffer.from(value, "base64"), ...replace ? ["REPLACE"] : []]);
            if (batch.length >= STEP) await send();
        }
        await send();
    });
    return tally;
}
