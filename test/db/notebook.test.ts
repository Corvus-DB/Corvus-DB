import { test } from "node:test";
import { serializer } from "@/provider/notebooks";
import { runCell, tableOf } from "@/service/notebook";
import { assert, connect, mock } from "./helper";

function execution() {
    const outputs: any[] = [], token: any = { isCancellationRequested: false, onCancellationRequested: (fn: any) => { token.cancel = () => { token.isCancellationRequested = true; fn(); }; return { dispose() { } }; } };
    return { outputs, token, appendOutput: async ({ items }: any) => { outputs.push(...items); } } as any;
}
async function cell(text: string, node: any) {
    const run = execution(), went = await runCell(text, node, run);
    return { went, outputs: run.outputs.map(({ mime, text }: any) => `${mime} ${text}`) };
}

test("a notebook file keeps its cells and its database", () => {
    const file = { database: { key: "1", type: "database", schema: "shop", name: "shop", connection: "local" }, cells: [{ language: "markdown", markup: true, text: ["# ü", ""] }, { language: "sql", text: ["select 1,", "  2"] }] };
    const data: any = serializer.deserializeNotebook(new TextEncoder().encode(JSON.stringify(file)), undefined as any);
    assert.equal(data.cells[1].value, "select 1,\n  2");
    assert.deepEqual(JSON.parse(new TextDecoder().decode(serializer.serializeNotebook(data, undefined as any) as Uint8Array)), file);
    assert.deepEqual((serializer.deserializeNotebook(new Uint8Array(), undefined as any) as any).cells, []);
});

test("values are not html", () => {
    const html = tableOf(["<i>"], [{ "<i>": "<script>\"&" }, { "<i>": null }, { "<i>": 5 }], 3);
    assert.ok(!html.includes("<script>") && html.includes("&lt;script&gt;&quot;&amp;") && html.includes("<th style=\"text-align:left\">&lt;i&gt;"));
    assert.match(tableOf(["a"], Array(1001).fill({ a: "x" }), 3), /1,001 rows, the first 1,000 are shown/);
});

test("a cell runs like a query file", async () => {
    const node = await connect({ dbType: "MySQL", host: "127.0.0.1", port: 33306, user: "root", password: "Passw0rd!", name: "notebook" });
    const setup = await cell("drop database if exists corvusDB_notebook; create database corvusDB_notebook", node);
    assert.ok(setup.went, setup.outputs.join());
    const before = mock.posted.length;
    let { went, outputs } = await cell("create temporary table corvusDB_notebook.n(id int);\ninsert into corvusDB_notebook.n values(1),(2);\nselect id from corvusDB_notebook.n;\nselect 'x' as other;", node);
    assert.ok(went, outputs.join("\n"));
    assert.equal(outputs.filter((text: string) => text.startsWith("text/html")).length, 2);
    assert.ok(outputs.some((text: string) => /2 rows changed/.test(text)));
    assert.match(outputs[0], />1<.*>2</);

    mock.answers.inputBox = () => "2";
    assert.match((await cell("select id as found from corvusDB_notebook.n where id = :id", node)).outputs[0], />2<\/td>.*1 row /);
    mock.answers.inputBox = undefined;
    assert.deepEqual(await cell("select id from corvusDB_notebook.n where id = :id", node), { went: false, outputs: ["text/plain Not run."] });
    assert.deepEqual(await cell(" \n", node), { went: true, outputs: [] });
    ({ went, outputs } = await cell("select nope from corvusDB_notebook.n; select 1", node));
    assert.ok(!went && outputs.length == 1 && /^error .*nope/.test(outputs[0]));

    const run = execution(), running = runCell("select sleep(20)", node, run), start = Date.now();
    setTimeout(() => run.token.cancel(), 300);
    assert.equal(await running, false);
    assert.ok(Date.now() - start < 5000, "it was stopped");
    assert.equal(mock.posted.slice(before).filter(({ type }) => type == "RUN" || type == "DATA").length, 0, "the results view stays as it is");

    const production = await connect({ dbType: "MySQL", host: "127.0.0.1", port: 33306, user: "root", password: "Passw0rd!", name: "notebook prod", environment: "production" });
    await cell("drop database corvusDB_notebook", node);
    mock.answers.warning = undefined;
    assert.deepEqual((await cell("delete from mysql.user where user = 'nobody-here'", production)).outputs, ["text/plain Not run."]);
    assert.match(mock.warnings.at(-1)!, /changes production/);
});
