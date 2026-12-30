import { test } from "node:test";
import * as assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { previewImport } from "@/service/import/rowsImport";

const sent: any[] = [];
(globalThis as any).acquireVsCodeApi = () => ({ postMessage: (message: any) => sent.push(message), getState() { }, setState() { } });
(globalThis as any).window ??= { addEventListener() { } };

const target = { dbType: "MySQL", table: "item", tableRef: "item", columns: [{ name: "id" }, { name: "name" }], primaryKeys: [{ name: "id" }] } as any;

test("nothing is written before the statements are confirmed", async () => {
    const { store } = await import("@/webview/app/store"), slice = await import("@/webview/features/results/slice");
    const host = (type: string, content?: any) => store.dispatch({ type: `host/results/${type}`, payload: content, meta: { tab: "t" } } as any);
    const tab = () => store.getState().results.tabs[0], writes = () => sent.filter(({ type }) => type == "mutate" || type == "import");
    host("RUN", { sql: "select * from item", dbType: "MySQL", place: "shop" });
    host("DATA", { sql: "select * from item limit 100", dbType: "MySQL", costTime: 1, data: [{ id: 1, name: "a" }, { id: 2, name: "b" }], fields: [{ name: "id" }, { name: "name" }], table: "item", tableRef: "item", columnList: target.columns, primaryKeyList: target.primaryKeys });
    assert.ok(tab()?.result, "the tab has its rows");

    store.dispatch(slice.cellsEdited({ id: "t", edits: [{ row: 0, column: "name", value: "x" }] }));
    store.dispatch(slice.saveEdits("t"));
    const shown = tab().review!.statements;
    assert.match(shown.join(), /^UPDATE .*item.* SET .*'x'/i);
    assert.equal(writes().length, 0);
    store.dispatch(slice.tabChanged({ id: "t", review: null }));
    assert.equal(tab().edits[0].name, "x", "cancelling keeps the changes");

    store.dispatch(slice.deleteRows("t", [1]));
    assert.match(tab().review!.statements.join(), /^DELETE/i);
    assert.ok(tab().review!.warning, "the changed cell would be lost");
    store.dispatch(slice.tabChanged({ id: "t", review: null }));

    store.dispatch(slice.saveEdits("t"));
    store.dispatch(slice.executeReview("t"));
    store.dispatch(slice.executeReview("t"));
    assert.deepEqual(writes().map(({ content }) => content.statements), [shown], "what was shown is sent, once");
    host("MUTATE_FAILED", { message: "no" });
    assert.deepEqual([tab().review!.error, tab().edits[0].name], ["no", "x"]);
    host("MUTATED", { count: 1 });
    assert.deepEqual([tab().review, tab().saves], [null, 1]);

    // corvusDB.result.confirmChanges is off
    sent.length = 0;
    host("STYLE", { confirmChanges: false });
    store.dispatch(slice.cellsEdited({ id: "t", edits: [{ row: 0, column: "name", value: "x" }] }));
    store.dispatch(slice.saveEdits("t"));
    store.dispatch(slice.saveEdits("t"));
    assert.deepEqual([tab().review, writes().map(({ content }) => content.statements)], [null, [shown]], "sent at once, and once");
    host("MUTATE_FAILED", { message: "no" });
    assert.deepEqual([tab().review, tab().saving, tab().notice?.text, tab().edits[0].name], [null, false, "no", "x"], "an error shows, and nothing is lost");
    store.dispatch(slice.deleteRows("t", [1]));
    assert.ok(tab().review!.warning, "it still asks before other changes are lost");
    store.dispatch(slice.tabChanged({ id: "t", review: null }));
    store.dispatch(slice.saveEdits("t"));
    host("REVIEW", writes().at(-1).content.unseen);
    assert.deepEqual([tab().review!.statements, tab().saving, tab().edits[0].name], [shown, false, "x"], "the host wants it confirmed");
    store.dispatch(slice.executeReview("t"));
    assert.deepEqual(writes().at(-1).content, { statements: shown, checks: [] });
    host("MUTATED", { count: 1 });
    host("STYLE", { confirmChanges: true });
});

test("an import tells what it will run", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "corvusDB-")), "a.csv");
    writeFileSync(file, "id,name\n1,a\n2,b\n3,c\n");
    const option = { file, mapping: { id: "id", name: "name" }, target };
    const { statements, count } = await previewImport(option, 2);
    assert.deepEqual([statements.length, count], [2, 3]);
    const all = await previewImport({ ...option, skipChecks: true });
    assert.deepEqual([all.statements.length, all.count], [5, 5]);
    assert.match(all.statements[0] + all.statements[4], /foreign_key_checks/i);
});

test("separate cells are filled and copied without what lies between", async () => {
    const { store } = await import("@/webview/app/store"), slice = await import("@/webview/features/results/slice");
    const rows = Array.from({ length: 5 }, (_, i) => ({ id: i, name: "n" + i })), at = (row: number, column: number) => ({ from: { row, column }, to: { row, column } });
    store.dispatch({ type: "host/results/DATA", meta: { tab: "c" }, payload: { sql: "", dbType: "MySQL", costTime: 1, data: rows, fields: [{ name: "id" }, { name: "name" }], table: "item", columnList: target.columns, primaryKeyList: target.primaryKeys } } as any);
    const tab = () => store.getState().results.tabs.find(({ id }) => id == "c")!, edited = () => Object.entries(tab().edits).map(([row, cells]) => `${row}:${Object.keys(cells)}=${Object.values(cells)}`);
    const choose = (changes: object) => store.dispatch(slice.tabChanged({ id: "c", ...changes }));

    choose({ cells: { ...at(4, 1), also: [at(0, 1), at(2, 0)] } });
    const { rows: from, columns, has } = slice.chosenCells(tab());
    store.dispatch(slice.copyAs("c", from, "tsv", { columns, has, header: false }));
    assert.equal(sent.at(-1).content, "\tn0\n2\t\n\tn4");
    choose({ cells: { ...at(4, 1), also: [at(0, 1)] } });
    store.dispatch(slice.fillCells("c", "x"));
    assert.deepEqual(edited(), ["0:name=x", "4:name=x"]);

    store.dispatch(slice.editsDiscarded("c"));
    choose({ cells: at(3, 1), selected: [1, 3] });
    store.dispatch(slice.fillCells("c", "y"));
    assert.deepEqual(edited(), ["1:name=y", "3:name=y"], "the column of the ticked rows");
    store.dispatch(slice.editsDiscarded("c"));
    choose({ cells: at(0, 1), selected: [1, 3] });
    store.dispatch(slice.fillCells("c", "z"));
    assert.deepEqual(edited(), ["0:name=z"], "a cell of a row that is not ticked");
});

test("changes can be undone and done again, earlier queries keep a draft", async () => {
    const { store } = await import("@/webview/app/store"), slice = await import("@/webview/features/results/slice");
    const host = (type: string, content?: any) => store.dispatch({ type: `host/results/${type}`, payload: content, meta: { tab: "u" } } as any);
    const tab = () => store.getState().results.tabs.find(({ id }) => id == "u")!, undo = (redo = false) => store.dispatch(slice.undone({ id: "u", redo }));
    const edit = (row: number, value: string) => store.dispatch(slice.cellsEdited({ id: "u", edits: [{ row, column: "name", value }] }));
    host("RUN", { sql: "select 1", dbType: "MySQL", place: "shop" });
    host("DATA", { sql: "select 1", dbType: "MySQL", costTime: 1, data: [{ id: 1, name: "a" }, { id: 2, name: "b" }], fields: [{ name: "id" }, { name: "name" }], table: "item", tableRef: "item", columnList: target.columns, primaryKeyList: target.primaryKeys });
    edit(0, "x"); edit(1, "y"); edit(1, "y");
    undo();
    assert.deepEqual(tab().edits, { 0: { name: "x" } });
    undo(true);
    assert.equal(tab().edits[1].name, "y");
    store.dispatch(slice.editsDiscarded("u"));
    undo();
    assert.equal(tab().edits[0].name, "x", "discarded changes come back");
    undo(); undo(); undo();
    assert.deepEqual(tab().edits, {});
    edit(0, "z"); undo(true);
    assert.deepEqual(tab().edits, { 0: { name: "z" } }, "a new change ends what can be done again");

    store.dispatch(slice.tabChanged({ id: "u", draft: "select 2" }));
    store.dispatch(slice.stepped({ id: "u", by: -1 }));
    assert.equal(tab().draft, "select 1");
    store.dispatch(slice.stepped({ id: "u", by: 1 }));
    assert.equal(tab().draft, "select 2");
});
