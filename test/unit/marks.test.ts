import { test } from "node:test";
import * as assert from "node:assert/strict";
import { ServiceManager } from "@/service/serviceManager";
import { ConnectionManager } from "@/service/connectionManager";
import { QueryUnit } from "@/service/queryUnit";
import { moved } from "@/provider/codelen/runMarks";
import { statementsAt } from "@/shared/sql";
import * as mock from "../vscode-mock";

const icons = new Map<any, string>(), shown: Record<string, number[]> = {}, seen: string[] = [];
mock.window.createTextEditorDecorationType = ({ gutterIconPath }: any) => { const type = { dispose() { } }; icons.set(type, /run-(\w+)\.svg$/.exec(gutterIconPath ?? "")?.[1] ?? ""); return type; };
const services = new ServiceManager(mock.context);
services.init();

const connection: any = { query: (sql: string, done: any) => /nope/.test(sql) ? done(new Error("no")) : /^\s*select/i.test(sql) ? done(null, [{ a: 1 }], [{ name: "a" }]) : done(null, { affectedRows: 1 }) };

function open(text: string, line = 0) {
    const document = mock.textDocument(text), at = new mock.Position(line, 0), editor = {
        document, selection: new mock.Selection(at, at),
        setDecorations: (type: any, ranges: any[]) => { shown[icons.get(type)!] = ranges.map(({ start }) => start.line); if (icons.get(type) == "failed") seen.push(JSON.stringify(shown.busy)); },
    };
    mock.window.activeTextEditor = editor;
    mock.window.visibleTextEditors = [editor];
    return { document, editor };
}

test("the gutter shows how each statement went", async () => {
    const getConnection = ConnectionManager.getConnection;
    ConnectionManager.getConnection = (async () => connection) as any;
    try {
        await mock.context.globalState.update("corvusDB.connections", { 1: { key: "1", host: "h", port: 1, dbType: "MySQL", name: "shop" } });
        const node = ((await services.provider.getConnectionNodes())[0] as any).databaseNode("orders"), state = () => [shown.busy, shown.ok, shown.failed];
        const { editor } = open("-- first; one\nselect 1;\n\n/* two */\nselect nope\n  from b;\ninsert into c values (';');\n", 4);
        await QueryUnit.runQuery(null!, node);
        assert.deepEqual(state(), [[], [], [4]], "the statement at the cursor");
        assert.ok(seen.includes("[4]"), "it was shown as running");
        editor.selection = new mock.Selection(new mock.Position(1, 0), new mock.Position(1, 0));
        await QueryUnit.runQuery(null!, node);
        assert.deepEqual(state(), [[], [1], [4]], "the other one keeps its icon");
        await QueryUnit.runQuery(null!, node, { runAll: true });
        assert.deepEqual(state(), [[], [1], [4]], "a script stops at its error, what follows has no icon");
        open("select 1;\nupdate c set a = 1 where b;\nselect 3");
        await QueryUnit.runQuery(null!, node, { runAll: true });
        assert.deepEqual(state(), [[], [0, 1, 2], []]);
        await QueryUnit.runQuery("select 7", node);
        assert.deepEqual(state(), [[], [0, 1, 2], []], "a query from elsewhere marks nothing");
    } finally { ConnectionManager.getConnection = getConnection; mock.window.activeTextEditor = undefined; mock.window.visibleTextEditors = []; }
});

test("marks follow their statement until it changes", () => {
    const sql = "-- a\nselect 1;\n  select 2", after = (rangeOffset: number, rangeLength: number, text: string) => moved(statementsAt(sql, "MySQL").map(({ from, to }) => ({ from, to })), { rangeOffset, rangeLength, text }).map(({ from }) => from);
    assert.deepEqual(statementsAt(sql, "MySQL").map(({ from, to }) => sql.slice(from, to)), ["select 1", "select 2"]);
    assert.deepEqual(after(0, 0, "x\n"), [7, 19]);
    assert.deepEqual(after(6, 0, "x"), [18]);
    assert.deepEqual(after(25, 0, "\nselect 3"), [5, 17]);
    assert.deepEqual(after(25, 0, "0"), [5]);
});
