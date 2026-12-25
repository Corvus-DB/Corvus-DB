import { test } from "node:test";
import * as assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { basename, dirname, join, relative } from "path";
import "@/extension";
import { filesToExport } from "@/common/filesFolder";
import { ConnectionNode } from "@/model/database/connectionNode";
import { EsConnectionNode } from "@/model/es/model/esConnectionNode";
import { Node } from "@/model/interface/node";
import { nameProblem, openConnectionFile, openQueryFile } from "@/model/query/queryFiles";
import { QueryGroup } from "@/model/query/queryGroup";
import { QueryNode } from "@/model/query/queryNode";
import { DatabasePicker } from "@/provider/databasePicker";
import { ConnectionManager } from "@/service/connectionManager";
import { ServiceManager } from "@/service/serviceManager";
import { ownerOf } from "@/service/tools/transfer";
import * as mock from "../vscode-mock";

const services = new ServiceManager(mock.context);
services.init();
const picker = new DatabasePicker(services), storage = mock.context.globalStoragePath;
const saved = (key: string, dbType: string, option: any = {}): any => ({ key, dbType, host: "h", port: 1, global: true, name: key, ...option });
const open = () => mock.window.activeTextEditor.document.fileName as string;
const files = async (node: Node) => (await QueryGroup.of(node)[0].getChildren()).map(child => child.label);

const chosen = mkdtempSync(join(tmpdir(), "corvusDB-files-"));
process.on("exit", () => rmSync(chosen, { recursive: true, force: true }));

test("query files: nothing is created before a folder is chosen", async () => {
    const node: any = new ConnectionNode("ask", saved("ask", "MySQL")).databaseNode("shop"), before = JSON.stringify(readdirSync(storage));
    const creators = [() => node.newQuery(), () => picker.addQuery(node), () => openConnectionFile(node)];
    mock.answers.inputBox = () => { throw new Error("the folder comes first"); };
    for (const folder of [undefined, [mock.Uri.file(chosen)]]) for (const create of creators) { // the question is dismissed, then the folder dialog is
        mock.answers.information = folder && "Choose Folder…";
        mock.answers.openDialog = undefined;
        await assert.rejects(create, { message: "Cancelled" });
    }
    assert.deepEqual([JSON.stringify(readdirSync(storage)), readdirSync(chosen), await files(node)], [before, [], ["New query file..."]]);

    mock.answers.openDialog = [mock.Uri.file(chosen)];
    await node.newQuery();
    assert.equal(relative(chosen, open()), join("ask", "shop", "shop.sql"));
    assert.equal(mock.config.filesFolder, chosen);
    mock.answers.information = undefined; // it is not asked again
    await openQueryFile(node, "second");
    assert.deepEqual(await files(node), ["second.sql", "shop.sql"]);
    assert.ok(filesToExport().some(([path, file]) => path == `${node.uid}/second.sql` && file == open()));

    // another connection with the same name gets its own folder, and slashes and dots in names stay in theirs
    const twin: any = new ConnectionNode("ask", { ...saved("twin", "MySQL"), name: "ask" }).databaseNode("shop"), odd = new ConnectionNode("../up", saved("odd", "MySQL", { name: "../up" })).databaseNode("a/b");
    await twin.newQuery();
    assert.equal(relative(chosen, open()), join("ask", "shop 2", "shop.sql"));
    assert.equal(ConnectionManager.getByActiveFile()?.uid, twin.uid);
    await openQueryFile(odd, "x");
    assert.equal(relative(chosen, open()), join("__up", "a_b", "x.sql"));

    // the folder is not there any more: it asks again
    mock.config.filesFolder = join(chosen, "gone");
    await assert.rejects(() => openQueryFile(node, "third"), { message: "Cancelled" });
    assert.match(mock.warnings.at(-1)!, /gone is not there now/);
    mock.config.filesFolder = chosen;
});

const postgres = new ConnectionNode("pg", saved("pg", "PostgreSQL"));
const databases: [string, any, string][] = [
    ["a schema", postgres.databaseNode("project", "public"), "public.sql"],
    ["another schema of the same database", postgres.databaseNode("project", "audit"), "audit.sql"],
    ["a database with schemas", postgres.databaseNode("project"), "project.sql"],
    ["mysql", new ConnectionNode("my", saved("my", "MySQL")).databaseNode("shop"), "shop.sql"],
    ["mongodb", new ConnectionNode("mo", saved("mo", "MongoDB")).databaseNode("shop"), "shop.sql"],
    ["sqlite", new ConnectionNode("lite", saved("lite", "SQLite", { host: undefined, port: undefined, dbPath: "/tmp/x.db" })), "lite.sql"],
    ["elasticsearch", new EsConnectionNode("es", saved("es", "ElasticSearch", { host: "http://h:9200", port: null })), "http__h9200.es"],
];

for (const [name, node, first] of databases) test(`query files: ${name}`, async () => {
    assert.deepEqual(await files(node), ["New query file..."]);
    await node.newQuery();
    assert.equal(basename(open()), first);
    writeFileSync(open(), "select 1");
    await node.newQuery();
    assert.equal(readFileSync(open(), "utf8"), "select 1", "opening it again keeps what is in it");

    const extension = first.slice(first.lastIndexOf("."));
    mock.answers.inputBox = ({ value, validateInput }) => { assert.equal(value, "query-1"); assert.equal(validateInput(value), undefined); return value; };
    await picker.addQuery(QueryGroup.of(node)[0]);
    mock.answers.inputBox = () => "Monthly report" + extension; // typed with its extension
    await picker.addQuery(node);
    assert.equal(basename(open()), "Monthly report" + extension);
    assert.deepEqual(await files(node), ["Monthly report" + extension, first, "query-1" + extension].sort((a, b) => a.localeCompare(b)));
    assert.equal(ConnectionManager.getByActiveFile()?.uid, node.uid, "a new file belongs to its database");
    assert.ok(open().startsWith(chosen));
    const path = filesToExport().find(([, file]) => file == open())![0];
    assert.equal(ownerOf(path, { global: { [node.key]: node }, workspace: {} }), node.key, "an export knows whose it is");
});

test("query files: run with nothing chosen, rename, delete", async () => {
    const node = databases[0][1];
    const child = async (label: string) => (await QueryGroup.of(node)[0].getChildren()).find(child => child.label == label) as QueryNode;
    ConnectionManager.changeActive(node);
    mock.window.activeTextEditor = undefined;
    mock.answers.inputBox = () => "active";
    await picker.addQuery();
    assert.ok(await child("active.sql"));

    mock.answers.inputBox = () => "renamed";
    await (await child("active.sql")).rename();
    assert.ok(await child("renamed.sql"));
    assert.equal(await child("active.sql"), undefined);

    const { file } = await child("renamed.sql");
    await (await child("renamed.sql")).delete();
    assert.ok(existsSync(file), "deleting asks first");
    mock.answers.warning = "Move to Trash";
    await (await child("renamed.sql")).delete();
    assert.equal(existsSync(file), false);

    mock.answers.inputBox = () => undefined; // escape
    const before = await files(node);
    await picker.addQuery(node);
    assert.deepEqual(await files(node), before);

    const { file: report } = await child("Monthly report.sql"), other = join(dirname(report), "public.sql");
    assert.match(nameProblem(other, "public")!, /exists/);
    assert.equal(nameProblem(report, "monthly REPORT", report), undefined, "only the case changes");
    for (const bad of ["", "a/b", "..", "a:b"]) assert.ok(nameProblem(join(dirname(report), bad + ".sql"), bad), bad);
});

test("query files of earlier versions are listed", async () => {
    const shop = new ConnectionNode("old", saved("old", "MySQL")).databaseNode("shop"), lite = new ConnectionNode("lite2", saved("lite2", "SQLite", { host: undefined, port: undefined }));
    mkdirSync(join(storage, "query", shop.uid), { recursive: true });
    writeFileSync(join(storage, "query", shop.uid, "kept.sql"), "select 1");
    writeFileSync(join(storage, "lite2.sql"), "select 2");
    assert.deepEqual(await files(shop), ["kept.sql"]);
    assert.deepEqual(await files(lite), ["lite2.sql"]);
    await lite.newQuery();
    assert.equal(open(), join(storage, "lite2.sql"));
});
