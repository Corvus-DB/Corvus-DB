import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { createEs, deleteEs, dump, restore } from "@/service/backup/backup";
import { assert, child, connect, labels, mock } from "./helper";

const { Uri, answers } = mock, folder = mkdtempSync(join(tmpdir(), "backup-")), file = (name: string) => join(folder, name);
const open = (...names: string[]) => { answers.openDialog = names.map(name => Uri.file(file(name))); };
const save = (name: string) => { answers.saveDialog = Uri.file(file(name)); };
const type = (...texts: string[]) => { answers.inputBox = ({ value }) => texts.length ? texts.shift() : value; };
answers.information = "Restore";
after(() => { for (const key of Object.keys(answers)) delete (answers as any)[key]; });

test("elasticsearch: create, dump, restore, delete", async () => {
    const root: any = await connect({ dbType: "ElasticSearch", host: "127.0.0.1:39200", esAuth: "none", connectTimeout: 20000 });
    const es: any = await root.getConnection();
    for (const path of ["/_data_stream/corvusdb-log", "/_data_stream/corvusdb-log2", "/_index_template/corvusdb-log", "/_index_template/corvusdb-log2", "/corvusdb-a", "/corvusdb-b"]) await es.request("DELETE", path).catch(() => { });
    const indexes = () => child(root, "Index"), streams = () => child(root, "Data Stream");

    type("corvusdb-a", '{"mappings":{"properties":{"tag":{"type":"keyword"},"n":{"type":"long"}}}}');
    await createEs(await indexes());
    const docs = [...Array(2300).keys()].map(i => `{"index":{"_id":"${i}"${i ? "" : ',"routing":"r"'}}}\n{"tag":"line\u2028 ${i}","n":${i ? i : "9223372036854775807"},"f":1.0}\n`).join("");
    assert.equal((await es.request("POST", "/corvusdb-a/_bulk?refresh=true", docs)).errors, false);

    save("a.ndjson");
    const a = await child(await indexes(), "corvusdb-a");
    await dump(a);
    const lines = readFileSync(file("a.ndjson"), "utf8").trim().split("\n");
    assert.equal(lines.length, 2301);
    assert.ok(lines.some(line => line.includes('"n":9223372036854775807,"f":1.0') && line.includes('"_routing":"r"')), "numbers stay as they are");

    open("a.ndjson"); type("corvusdb-b");
    await restore(await indexes());
    assert.deepEqual(mock.errors, []);
    assert.equal((await es.request("GET", "/corvusdb-b/_count")).count, 2300);
    assert.deepEqual((await es.request("GET", "/corvusdb-b/_mapping"))["corvusdb-b"], (await es.request("GET", "/corvusdb-a/_mapping"))["corvusdb-a"]);
    assert.match(JSON.stringify(await es.request("GET", "/corvusdb-b/_doc/0?routing=r")), /"n":9223372036854775807/);
    await restore(await indexes()); // again: replaces
    assert.equal((await es.request("GET", "/corvusdb-a/_count")).count, 2300);

    answers.warning = undefined;
    await assert.rejects(deleteEs(a), /Cancelled/);
    answers.warning = "Delete";
    await deleteEs(a);
    await deleteEs(await child(await indexes(), "corvusdb-b"));
    assert.ok(!(await labels(await indexes())).some(label => label.startsWith("corvusdb")));

    type("corvusdb-log");
    await createEs(await streams());
    await es.request("POST", "/corvusdb-log/_bulk?refresh=true", ["1", "2"].map(id => `{"create":{"_id":"${id}"}}\n{"@timestamp":"2026-01-0${id}","m":"x"}\n`).join(""));
    const log = await child(await streams(), "corvusdb-log");
    assert.ok((await labels(log)).some(label => label.includes("@timestamp")), "it has the fields of its newest index");
    save("log.ndjson");
    await dump(log);
    open("log.ndjson"); type("corvusdb-log2");
    await restore(root);
    assert.deepEqual(mock.errors, []);
    assert.equal((await es.request("GET", "/corvusdb-log2/_count")).count, 2);
    assert.deepEqual((await labels(await streams())).sort(), ["corvusdb-log", "corvusdb-log2"]);
    for (const name of ["corvusdb-log", "corvusdb-log2"]) { await deleteEs(await child(await streams(), name)); await es.request("DELETE", `/_index_template/${name}`); }

    writeFileSync(file("other.ndjson"), "{}\n"); open("other.ndjson");
    await assert.rejects(restore(root), /not a dump of elasticsearch/);
});

test("mongodb: dump and restore keep every type", async () => {
    const root: any = await connect({ dbType: "MongoDB", host: "127.0.0.1", port: 37017 });
    const { Long, Double, Int32, Decimal128, Binary, BSONRegExp, Timestamp, ObjectId } = require("bson");
    const client = await (await root.getConnection() as any).client, from = client.db("backup_a"), to = client.db("backup_b");
    await from.dropDatabase(); await to.dropDatabase();
    await from.createCollection("item", { validator: { n: { $exists: true } } });
    await from.collection("item").insertMany([...Array(2500).keys()].map(n => ({ n })));
    await from.collection("item").insertOne({ n: Long.fromString("9223372036854775807"), d: new Double(1), i: new Int32(1), dec: Decimal128.fromString("1.10"), b: new Binary(Buffer.from([0, 255]), 4), r: new BSONRegExp("a/b", "ix"), t: new Timestamp(1, 2), at: new Date(0), nil: null, deep: { z: [1, { a: new ObjectId() }], a: 1 } });
    await client.db("backup_a").command({ insert: "item", documents: [{ _id: 1, n: 1, "a.b": 1, deep: { $x: 1 } }] });
    await from.collection("item").createIndex({ n: -1, at: 1 }, { name: "by_n", partialFilterExpression: { at: { $gt: new Date(5) } } });
    await from.collection("we/ird %").insertOne({ _id: "x" });
    await from.createCollection("few", { viewOn: "item", pipeline: [{ $match: { n: { $lt: 5 } } }] });

    const a = await child(root, "backup_a");
    answers.openDialog = [Uri.file(folder)];
    await dump(a);
    await dump(a);
    assert.ok(readdirSync(folder).includes("backup_a-2"), "an older dump stays");
    const files = readdirSync(file("backup_a")).sort();
    assert.deepEqual(files, ["few.metadata.json", "item.bson", "item.metadata.json", "we%2Fird%20%25.bson", "we%2Fird%20%25.metadata.json"]);

    open(...files.map(name => join("backup_a", name))); type("backup_b");
    await restore(root);
    assert.deepEqual(mock.errors, []);
    const raw = async (db: any, name: string) => Buffer.concat(await db.collection(name).find({}, { raw: true }).sort({ _id: 1 }).toArray());
    for (const name of ["item", "we/ird %"]) assert.ok((await raw(from, name)).equals(await raw(to, name)), name);
    assert.equal(await to.collection("few").countDocuments(), 6);
    assert.deepEqual(await to.collection("item").listIndexes().toArray(), (await from.collection("item").listIndexes().toArray()));
    assert.deepEqual((await to.listCollections({ name: "item" }).toArray())[0].options, { validator: { n: { $exists: true } } });

    const b = await child(root, "backup_b"); // one collection, partly there
    await to.collection("item").deleteMany({ n: { $lt: 10 } });
    save("item.bson");
    await dump(await child(a, "item"));
    open("item.bson");
    await restore(b);
    assert.deepEqual(mock.errors, []);
    assert.equal(await to.collection("item").countDocuments(), 2502);

    answers.cancel = true;
    save("cancelled.bson");
    await assert.rejects(dump(await child(a, "item")), /Cancelled/);
    answers.cancel = false;
    assert.ok(!readdirSync(folder).some(name => name.startsWith("cancelled")), "nothing is left of what was cancelled");
    writeFileSync(file("cut.bson"), readFileSync(file("item.bson")).subarray(0, -5)); open("cut.bson");
    await assert.rejects(restore(b), /middle of a document/);
    await from.dropDatabase(); await to.dropDatabase();
});

test("redis: dump and restore", async () => {
    const root: any = await connect({ dbType: "Redis", host: "127.0.0.1", port: 36379, database: "0", name: "backup" }), client = await root.getClient();
    await client.flushdb();
    const pipeline = client.pipeline();
    for (let i = 0; i < 1200; i++) pipeline.set(`user:${i}`, `ü${i}`);
    await pipeline.exec();
    const binary = Buffer.from([0, 255, 10]);
    await client.set(binary, binary); await client.hset("user", "f", "v"); await client.zadd("userz", 1.5, "m");
    await client.set("soon", "x", "PX", 300); await client.set("later", "x", "EX", 1000);

    save("all.ndjson");
    await dump(root);
    save("user.ndjson");
    await dump((await root.getChildren()).find((node: any) => node.contextValue == "redisFolder"));
    assert.equal(readFileSync(file("user.ndjson"), "utf8").trim().split("\n").length, 1202, "the folder, not what only begins like it");

    await sleep(400);
    await client.del("later", "userz", "user:1", binary); await client.set("user:2", "changed");
    open("all.ndjson");
    answers.quickPick = items => items[0];
    await restore(root);
    assert.deepEqual(mock.errors, []);
    assert.equal(await client.get("user:2"), "changed");
    assert.equal(await client.get("user:1"), "ü1");
    assert.equal(await client.exists("soon"), 0);
    assert.ok(await client.ttl("later") > 900);
    assert.ok(binary.equals(await client.getBuffer(binary)));
    assert.equal(await client.zscore("userz", "m"), "1.5");
    answers.quickPick = items => items[1];
    await restore(root);
    assert.equal(await client.get("user:2"), "ü2");

    const readOnly = await connect({ dbType: "Redis", host: "127.0.0.1", port: 36379, database: "0", name: "backup ro", readOnly: true });
    await assert.rejects(restore(readOnly), /read-only/);
    await client.flushdb();
});
