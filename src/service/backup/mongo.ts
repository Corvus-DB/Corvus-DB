import BSON = require("bson");
import { createReadStream } from "fs";
import { mkdir, readFile, writeFile } from "fs/promises";
import { basename, join } from "path";
import type { Db, MongoClient } from "mongodb";
import type { Node } from "@/model/interface/node";
import type { MongoConnection } from "@/service/connect/mongoConnection";
import { ConnectionManager } from "@/service/connectionManager";
import { type Count, type Tally, writeInSteps } from "./files";

const { ObjectId, Long, Double, Int32, Decimal128, Binary, BSONRegExp } = BSON as any;
const bson = new (BSON as any)();
const STEP = 1000, BYTES = 8 << 20, LARGEST = 17 << 20;

const withDb = <T>(node: Node, database: string, task: (db: Db) => Promise<T>) =>
    ConnectionManager.using(node, async connection => task((await new Promise<MongoClient>(resolve => (connection as MongoConnection).run(resolve))).db(database)));

/** Extended json, as in the metadata files of mongodump: options and indexes, which are not large. */
export function toExtended(value: any): any {
    if (Array.isArray(value)) return value.map(toExtended);
    if (value instanceof Date) return { $date: { $numberLong: String(+value) } };
    if (value instanceof RegExp) return { $regularExpression: { pattern: value.source, options: [...value.flags].filter(flag => "imsx".includes(flag)).join("") } };
    if (!value || typeof value != "object") return value;
    switch (value._bsontype) {
        case "ObjectID": case "ObjectId": return { $oid: String(value) };
        case "Long": return { $numberLong: String(value) };
        case "Double": return { $numberDouble: String(value.value) };
        case "Int32": return { $numberInt: String(value.value) };
        case "Decimal128": return { $numberDecimal: String(value) };
        case "Binary": return { $binary: { base64: value.buffer.toString("base64"), subType: value.sub_type.toString(16).padStart(2, "0") } };
        case "BSONRegExp": return { $regularExpression: { pattern: value.pattern, options: value.options } };
    }
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, toExtended(one)]));
}

const FROM: Record<string, (value: any) => any> = {
    $oid: text => new ObjectId(text),
    $numberInt: text => new Int32(+text),
    $numberLong: text => Long.fromString(text),
    $numberDouble: text => new Double(+text),
    $numberDecimal: text => Decimal128.fromString(text),
    $date: value => new Date(typeof value == "object" ? +value.$numberLong : value),
    $binary: ({ base64, subType }) => new Binary(Buffer.from(base64, "base64"), parseInt(subType, 16)),
    $regularExpression: ({ pattern, options }) => new BSONRegExp(pattern, options),
};
export function fromExtended(value: any): any {
    if (Array.isArray(value)) return value.map(fromExtended);
    if (!value || typeof value != "object") return value;
    const [first, ...others] = Object.keys(value);
    if (first && !others.length && Object.hasOwn(FROM, first)) return FROM[first](value[first]);
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, fromExtended(one)]));
}

/** Without its server's own collections. */
const collectionsOf = async (db: Db) => (await db.listCollections().toArray() as any[]).filter(({ name }) => !name.startsWith("system."));

/** Writes `<name>.bson` and `<name>.metadata.json`, which mongorestore reads too. A view has only the second. */
async function dumpOne(db: Db, { name, type = "collection", options = {} }: any, base: string, count: Count) {
    let documents = 0;
    if (type != "view") await writeInSteps(`${base}.bson`, async add => {
        let pending = 0;
        for await (const document of db.collection(name).find({}, { raw: true, batchSize: STEP } as any) as any as AsyncIterable<Buffer>) {
            await add(document);
            documents++;
            if (++pending == STEP) { count(pending); pending = 0; }
        }
        count(pending);
    });
    const indexes = type == "view" ? [] : await db.collection(name).listIndexes().toArray();
    await writeFile(`${base}.metadata.json`, JSON.stringify(toExtended({ options, indexes, collectionName: name, type })));
    return documents;
}

export const dumpCollection = (node: Node, database: string, name: string, path: string, count: Count) => withDb(node, database, async db => {
    const found = (await collectionsOf(db)).find(one => one.name == name);
    if (!found) throw new Error(`There is no collection ${name}.`);
    return dumpOne(db, found, path.replace(/\.bson$/i, ""), count);
});

export const dumpDatabase = (node: Node, database: string, folder: string, count: Count) => withDb(node, database, async db => {
    await mkdir(folder, { recursive: true });
    let documents = 0;
    for (const collection of await collectionsOf(db)) documents += await dumpOne(db, collection, join(folder, encodeURIComponent(collection.name)), count);
    return documents;
});

/** The documents of a .bson file. Each begins with its length. */
async function* documentsIn(path: string): AsyncGenerator<Buffer> {
    let rest: Buffer = Buffer.alloc(0);
    for await (const chunk of createReadStream(path, { highWaterMark: 4 << 20 }) as AsyncIterable<Buffer>) {
        rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
        let from = 0;
        while (rest.length - from >= 4) {
            const size = rest.readInt32LE(from);
            if (size < 5 || size > LARGEST) throw new Error(`${basename(path)} is not a BSON file, or it is damaged.`);
            if (rest.length - from < size) break;
            yield rest.subarray(from, from += size);
        }
        rest = rest.subarray(from);
    }
    if (rest.length) throw new Error(`${basename(path)} ends in the middle of a document.`);
}

/** The collections that the chosen files are about: [file without its ending, name]. */
export async function collectionsIn(paths: string[]): Promise<[base: string, name: string][]> {
    const found: [string, string][] = [];
    for (const base of new Set(paths.map(path => path.replace(/\.(bson|metadata\.json)$/i, "")))) {
        const file = basename(base);
        if (file.startsWith("system.") || file == "prelude" || file == "prelude.json") continue; // of the server, or about the dump
        const { collectionName } = await metadataOf(base);
        let name = file;
        try { name = decodeURIComponent(file); } catch { /* it has a % of its own */ }
        found.push([base, collectionName ?? name]);
    }
    return found;
}

const orNothing = (error: NodeJS.ErrnoException) => { if (error.code != "ENOENT") throw error; };
const metadataOf = async (base: string) => fromExtended(JSON.parse(await readFile(`${base}.metadata.json`, "utf8").catch(orNothing) || "{}"));

/** Nothing is dropped or replaced: a document whose _id is there already is skipped. */
export const restoreCollections = (node: Node, database: string, collections: [base: string, name: string][], count: Count) => withDb(node, database, async db => {
    const tally: Tally = { done: 0, skipped: 0, failed: 0 }, there = new Set((await collectionsOf(db)).map(({ name }) => name));
    const failed = (name: string, message: string, many = 1) => { tally.failed += many; tally.reason ??= `${name}: ${message}`; };
    for (const [base, name] of collections) {
        const { options = {}, indexes = [] } = await metadataOf(base);
        if (!there.has(name)) await db.command({ create: name, ...options });
        if (options.viewOn) continue;
        let batch: Buffer[] = [], size = 0;
        const send = async () => {
            if (!batch.length) return;
            // ponytail: keys that are numbers ("10", "2") come back in the order of javascript, only a driver that sends raw documents can keep it
            const documents = batch.map(raw => bson.deserialize(raw, { promoteValues: false, promoteLongs: false, bsonRegExp: true }));
            const reply = await db.command({ insert: name, documents, ordered: false }) as any;
            tally.done += reply.n;
            for (const { code, errmsg } of reply.writeErrors ?? []) code == 11000 && /index: _id_/.test(errmsg) ? tally.skipped++ : failed(name, errmsg);
            if (reply.writeConcernError) throw new Error(reply.writeConcernError.errmsg);
            const sent = batch.length;
            batch = []; size = 0;
            count(sent);
        };
        for await (const document of documentsIn(`${base}.bson`)) {
            if (batch.length && (batch.length >= STEP || size + document.length > BYTES)) await send();
            batch.push(document);
            size += document.length;
        }
        await send();
        const missing = indexes.filter((index: any) => index.name != "_id_" && !index.clustered).map(({ ns, ...index }: any) => index);
        if (missing.length) await db.command({ createIndexes: name, indexes: missing }).catch(error => failed(name, `the indexes: ${error.message}`));
    }
    return tally;
});

