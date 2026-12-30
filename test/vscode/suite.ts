import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { parquetWriteBuffer } from "hyparquet-writer";
import * as assert from "node:assert/strict";
import { join } from "path";
import { setTimeout as sleep } from "timers/promises";
import * as vscode from "vscode";

const { executeCommand } = vscode.commands;

async function until<T>(what: string, probe: () => T | Promise<T>): Promise<T> {
    for (const end = Date.now() + 12_000; Date.now() < end;) {
        const value = await probe();
        if (value) return value;
        await sleep(100);
    }
    throw new Error("timed out waiting for: " + what);
}
const tabs = () => vscode.window.tabGroups.all.flatMap(g => g.tabs).map(t => t.label);

async function targets(type: string): Promise<any[]> {
    const port = readFileSync(join(process.env.TEST_DIR, "u", "DevToolsActivePort"), "utf8").split("\n")[0];
    return (await (await fetch(`http://127.0.0.1:${port}/json`)).json() as any[]).filter(target => target.type == type);
}

/** Saves what the window looks like. */
async function screenshot(path: string) {
    const [{ webSocketDebuggerUrl }] = await targets("page"), socket = new WebSocket(webSocketDebuggerUrl);
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Page.captureScreenshot" }));
    const answer: any = await new Promise(resolve => { socket.onmessage = resolve; });
    writeFileSync(path, Buffer.from(JSON.parse(answer.data).result.data, "base64"));
    socket.close();
}

/** Keeps the window focused in its own eyes while somebody uses another one: prompts would close, and the tree ignore the keyboard. */
async function holdFocus() {
    for (const { webSocketDebuggerUrl } of await targets("page")) {
        const socket = new WebSocket(webSocketDebuggerUrl); // stays open: the emulation ends with it
        socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: "Emulation.setFocusEmulationEnabled", params: { enabled: true } }));
        await new Promise(resolve => { socket.onmessage = resolve; });
    }
}

/** What the webviews show and the exceptions they threw, read over the devtools protocol. */
async function webviews(expression = "page.body.innerText") {
    const pages = await Promise.all((await targets("iframe")).map(t => new Promise<{ text: string, errors: string[] }>(resolve => {
        const errors: string[] = [];
        const socket = new WebSocket(t.webSocketDebuggerUrl);
        const finish = (text = "") => { socket.close(); resolve({ text, errors }); };
        setTimeout(finish, 2000);
        socket.onopen = () => {
            socket.send(JSON.stringify({ id: 1, method: "Runtime.enable" })); // replays earlier exceptions
            socket.send(JSON.stringify({ id: 2, method: "Runtime.evaluate", params: { returnByValue: true, expression: `(page => { if (page) return ${expression}; })(document.querySelector("iframe")?.contentDocument)` } }));
        };
        socket.onmessage = ({ data }) => {
            const { id, method, params, result } = JSON.parse(data as string);
            if (method == "Runtime.exceptionThrown") errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text);
            if (id == 2) finish(result?.result?.value);
        };
    })));
    return { text: pages.map(p => p.text).join("\n"), errors: pages.flatMap(p => p.errors) };
}

/** Something of the VS Code window itself. */
async function inWindow(expression: string): Promise<string> {
    const [{ webSocketDebuggerUrl }] = await targets("page"), socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise(resolve => { socket.onopen = resolve; });
    const answer = new Promise<string>(resolve => { socket.onmessage = ({ data }) => { const { id, result } = JSON.parse(data as string); if (id == 1) resolve(result.result.value); }; });
    socket.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { returnByValue: true, expression } }));
    try { return await answer; } finally { socket.close(); }
}
/** The icons in the gutter of the editor, from top to bottom. */
const gutter = () => inWindow(`[...document.querySelectorAll(".glyph-margin-widgets .cgmr, .margin-view-overlays .cgmr")].map(e => [e.getBoundingClientRect().y, /run-(\\w+)\\.svg/.exec(getComputedStyle(e).backgroundImage)?.[1]]).filter(([, name]) => name).sort(([a], [b]) => a - b).map(([, name]) => name).join()`);

/** Presses keys in the window, like a keyboard does: VS Code gets to see them. `Mod+` stands for Cmd or Ctrl. */
async function keys(...names: string[]) {
    const [{ webSocketDebuggerUrl }] = await targets("page"), socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise(resolve => { socket.onopen = resolve; });
    const codes: Record<string, number> = { ArrowUp: 38, ArrowDown: 40, Escape: 27, Enter: 13 };
    for (const name of names) {
        const key = name.replace("Mod+", ""), command = key != name, event = { key, code: codes[key] ? key : `Key${key.toUpperCase()}`, windowsVirtualKeyCode: codes[key] ?? key.toUpperCase().charCodeAt(0), modifiers: command ? process.platform == "darwin" ? 4 : 2 : 0 };
        for (const type of ["keyDown", "keyUp"]) socket.send(JSON.stringify({ id: 1, method: "Input.dispatchKeyEvent", params: { ...event, type, text: type == "keyDown" && !command && !codes[key] ? key : undefined } }));
        await sleep(80);
    }
    socket.close();
}

/** Holds Cmd or Ctrl and clicks on a word of the editor, with the mouse. */
async function commandClick(word: string) {
    const mac = process.platform == "darwin", modifiers = mac ? 4 : 2;
    const [x, y] = JSON.parse(await inWindow(`(() => { for (const line of document.querySelectorAll(".editor-instance .view-line")) { const walk = document.createTreeWalker(line, 4); for (let node; node = walk.nextNode();) { const at = node.data.indexOf("${word}"); if (at < 0) continue; const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + ${word.length}); const { x, y, width, height } = range.getBoundingClientRect(); return JSON.stringify([x + width / 2, y + height / 2]); } } return "[0,0]"; })()`));
    assert.ok(x > 0, `${word} is not in the editor`);
    const [{ webSocketDebuggerUrl }] = await targets("page"), socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise(resolve => { socket.onopen = resolve; });
    const send = (method: string, params: object) => socket.send(JSON.stringify({ id: 1, method, params }));
    send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x - 1, y });
    await sleep(100);
    send("Input.dispatchKeyEvent", { type: "keyDown", key: mac ? "Meta" : "Control", code: mac ? "MetaLeft" : "ControlLeft", windowsVirtualKeyCode: mac ? 91 : 17, modifiers });
    send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, modifiers });
    await sleep(900); // the word becomes a link
    for (const type of ["mousePressed", "mouseReleased"]) send("Input.dispatchMouseEvent", { type, x, y, modifiers, button: "left", buttons: 1, clickCount: 1 });
    await sleep(100);
    send("Input.dispatchKeyEvent", { type: "keyUp", key: mac ? "Meta" : "Control", code: mac ? "MetaLeft" : "ControlLeft", windowsVirtualKeyCode: mac ? 91 : 17 });
    await sleep(100);
    socket.close();
}

/** Clicks on a button above a query, with the mouse. */
async function clickLens(label: string) {
    const [x, y] = JSON.parse(await inWindow(`(link => { const { x, y, width, height } = link.getBoundingClientRect(); return JSON.stringify([x + width / 2, y + height / 2]); })([...document.querySelectorAll(".codelens-decoration a")].find(link => link.textContent.includes("${label}")))`));
    const [{ webSocketDebuggerUrl }] = await targets("page"), socket = new WebSocket(webSocketDebuggerUrl);
    await new Promise(resolve => { socket.onopen = resolve; });
    const send = (type: string, more = {}) => socket.send(JSON.stringify({ id: 1, method: "Input.dispatchMouseEvent", params: { type, x, y, ...more } }));
    send("mouseMoved");
    await sleep(100);
    for (const type of ["mousePressed", "mouseReleased"]) send(type, { button: "left", buttons: 1, clickCount: 1 });
    await sleep(100);
    socket.close();
}

/** Clicks a button of the page that has it, by its label. After the answer, as the click may close the page. */
const press = async (label: string) => {
    await until(`button "${label}"`, async () => (await webviews(`(button => { setTimeout(() => button?.click(), 50); return button ? "pressed" : ""; })([...page.querySelectorAll("button")].findLast(each => (each.ariaLabel ?? each.textContent).trim().startsWith("${label}")))`)).text.includes("pressed"));
    await sleep(300);
};
const page = async (what: string, text: RegExp) => until(what, async () => text.test((await webviews()).text)).catch(async error => { throw new Error(`${error.message}. It shows: ${(await webviews()).text}`); });

/** Shortcuts VS Code ships with that ours would take away. */
async function clashes(keybindings: { key: string, command: string, when?: string }[]) {
    await executeCommand("workbench.action.openDefaultKeybindingsFile");
    const editor = await until("default shortcuts", () => vscode.window.activeTextEditor?.document.getText().includes('"key"') && vscode.window.activeTextEditor);
    const taken = editor.document.getText().split("\n").filter(line => !line.trim().startsWith("//")).join("\n").matchAll(/"key": "([^"]+)",\s*"command": "([^"]+)"/g);
    const ours = new Set(keybindings.filter(k => !k.when).map(k => k.key.split("+").sort().join("+")));
    await executeCommand("workbench.action.closeActiveEditor");
    return [...taken].filter(([, key, command]) => !command.includes("corvusDB") && ours.has(key.split("+").sort().join("+"))).map(([, key, command]) => `${key} is ${command}`);
}

export async function run() {
    const extension = vscode.extensions.getExtension("LxanderCorvus.corvus-db");
    await holdFocus();
    const start = performance.now();
    await extension.activate();
    const took = Math.round(performance.now() - start);

    const registered = new Set(await vscode.commands.getCommands(true));
    const { commands, keybindings, menus } = extension.packageJSON.contributes;
    const used = [...commands, ...keybindings, ...Object.values<any[]>(menus).flat()].map(c => c.command).filter(Boolean);
    assert.deepEqual([...new Set(used)].filter(c => !registered.has(c)), [], "contributed but not registered");
    assert.deepEqual(await clashes(keybindings), [], "shortcuts that are taken");
    console.log(`ok - activated in ${took} ms, ${commands.length} commands registered, shortcuts are free`);

    await executeCommand("corvusDB.connection.add");
    await until("connect page", () => tabs().includes("New connection"));
    await page("connect form", /Connect to MySQL[^]*SSH tunnel/);
    await executeCommand("workbench.action.closeActiveEditor");
    console.log("ok - connect page renders");

    // add connections through the config file
    await executeCommand("corvusDB.connection.config");
    const config = (await until("config.json", () => vscode.window.activeTextEditor?.document.fileName.endsWith("config.json") && vscode.window.activeTextEditor));
    const sqlite = (name: string) => ({ dbType: "SQLite", dbPath: join(process.env.TEST_DIR, "shop.db"), name, global: true, key: name });
    const content = { global: { zoo: { ...sqlite("zoo"), environment: "production", readOnly: true }, shop: sqlite("shop"), tokens: { dbType: "Redis", host: "127.0.0.1", port: 1, name: "tokens", global: true, key: "tokens", group: "Caches" } }, workspace: {} };
    await config.edit(e => e.replace(new vscode.Range(0, 0, 9999, 0), JSON.stringify(content)));
    await config.document.save();
    await executeCommand("corvusDB.connections.focus");
    await sleep(500);
    await executeCommand("workbench.action.closeActiveEditor");

    // without a folder it asks for one, and creates nothing. VS Code refuses such questions in tests, with an error that has their text
    const files = join(process.env.TEST_DIR, "files");
    executeCommand("corvusDB.database.open");
    await sleep(700);
    await executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    await until("the question for a folder", () => inWindow("document.querySelector('.notifications-toasts')?.textContent ?? ''").then(text => /Where should your files be saved/.test(text)));
    await executeCommand("notifications.clearAll");
    assert.equal(vscode.window.activeTextEditor, undefined, "nothing opens without a folder");
    mkdirSync(files, { recursive: true });
    await vscode.workspace.getConfiguration("corvusDB").update("filesFolder", files, true);
    console.log("ok - asks for a folder before it creates a file");

    // shift+alt+d: the first connection by name is shop, and its query file opens
    const active = (name: string) => until(name, () => at(name));
    const at = (name: string) => vscode.window.activeTextEditor?.document.fileName.endsWith(name) && vscode.window.activeTextEditor;
    /** Runs the command and takes what its prompt offers. A prompt closes when somebody uses another window: then once more. */
    const accept = async (command: string, done: () => any) => {
        for (let attempt = 0; attempt < 3; attempt++) {
            executeCommand(command);
            await sleep(700);
            await executeCommand("workbench.action.acceptSelectedQuickOpenItem");
            for (let i = 0; i < 20; i++) { if (await done()) return; await sleep(200); }
        }
    };
    await accept("corvusDB.database.open", () => at("shop.sql"));
    const editor = await active("shop.sql");
    await editor.edit(e => e.replace(new vscode.Range(0, 0, 9999, 0), "select * from item;"));
    assert.equal(editor.document.fileName, join(files, "shop", "shop.sql"));
    console.log("ok - database opened from the prompt");

    const write = async (text: string) => (await vscode.window.showTextDocument(editor.document)).edit(e => e.replace(new vscode.Range(0, 0, 9999, 0), text));
    const history = async (what: RegExp) => {
        await executeCommand("corvusDB.history.open");
        assert.match((await active("history.sql")).document.getText(), what);
        console.log("ok - the history has what ran");
        await sleep(Number(process.env.HOLD_MS ?? 0));
    };
    await (process.env.PART == "2" ? tablesAndFiles() : results());

async function results() {
    // results show up in the bottom panel, and the editor keeps the focus
    await executeCommand("corvusDB.runQuery");
    await page("rows in the grid", /item[^]*INTEGER[^]*first[^]*NULL[^]*2 rows/);
    await until("the query as it was written", async () => /^\s*select \* from item\s*$/.test((await webviews("page.querySelector('.sql-text .cm-content')?.innerText")).text)); // the box loads after the rows
    await sleep(300);
    await executeCommand("type", { text: " " });
    assert.match(editor.document.getText(), /^ ?select \* from item; ?$/);
    assert.equal(editor.document.getText().length, 20, "the editor lost the focus");
    assert.deepEqual(tabs(), ["shop.sql"], "results do not open an editor tab");
    const heights = await until("the query box", async () => /^\d/m.exec((await webviews("page.querySelector('.sql-box .cm-editor') ? page.documentElement.scrollHeight + '/' + page.documentElement.clientHeight : ''")).text)?.input.trim());
    assert.equal(...heights.split("/") as [string, string], "the page does not scroll, only the rows do");
    console.log("ok - query renders its rows in the panel, the editor keeps the focus");

    const bolt = /bolt[^]*hexagon[^]*1 row/;
    await accept("corvusDB.table.open", async () => bolt.test((await webviews()).text));
    await page("table opened from the prompt", bolt);
    await executeCommand("corvusDB.runQuery", "select * from missing");
    await page("an error", /no such table: missing/);
    const { text, errors } = await webviews();
    assert.deepEqual(errors, []);
    assert.doesNotMatch(text, /read-only/, "tables with a primary key can be edited");
    console.log("ok - table prompt and error message");

    // a delete shows its statement, and runs only after Execute
    await executeCommand("corvusDB.runQuery", "select * from bolt");
    await until("the table again", async () => bolt.test((await webviews()).text) && !/no such table/.test((await webviews()).text));

    // undo in a cell, and the arrow keys in the query box
    const cell = async (what: string, value: string) => until(what, async () => (await webviews("'cell:' + page.querySelector('.cell-editor')?.value + ';'")).text.includes(`cell:${value};`));
    const box = async (what: string, value: RegExp) => until(what, async () => value.test((await webviews("page.querySelector('.sql-text .cm-content')?.innerText")).text));
    await until("an open cell", async () => { // the rows of before stay until the new ones are there, and take an open cell with them
        await webviews("page.querySelector('.cell-editor') || ['mousedown', 'mouseup', 'dblclick'].forEach(type => [...page.querySelectorAll('.cell')].find(each => each.textContent == 'hexagon')?.dispatchEvent(new MouseEvent(type, { bubbles: true })))");
        await sleep(300);
        return (await webviews("page.querySelector('.cell-editor')?.value")).text.includes("hexagon");
    });
    await keys("a", "b");
    await cell("the typed text", "ab");
    await keys("Mod+z");
    await cell("the text before it", "hexagon");
    await keys("Escape");
    await webviews("page.querySelector('.sql-text .cm-content').focus()");
    await keys("ArrowUp");
    await box("the query before", /missing/);
    await keys("ArrowDown");
    await box("the last query", /from bolt/);
    assert.equal(vscode.window.activeTextEditor?.document.getText(), editor.document.getText(), "the file is as it was");
    console.log("ok - undo in a cell, earlier queries with the arrow keys");

    await until("a ticked row", async () => (await webviews("(box => { if (!box.checked) box.click(); return 'ticked'; })(page.querySelector('.grid-row input[type=checkbox]'))")).text.includes("ticked"));
    await press("Delete selected rows");
    await page("the statement to confirm", /Delete 1 row from bolt[^]*DELETE FROM [^]*bolt[^]*WHERE/i);
    await page("nothing has run yet", /hexagon/);
    await press("Cancel");
    await press("Delete selected rows");
    await press("Execute");
    await page("the row is gone", /bolt[^]*0 rows/);
    await executeCommand("corvusDB.runQuery", "select * from item");
    await page("rows to export", /first[^]*2 rows/);
    await press("Export");
    await press("Open in an editor");
    await until("an editor with the rows", () => vscode.window.activeTextEditor?.document.getText().replace(/["\r]/g, "").startsWith("id,name\n1,first\n2,"));
    await executeCommand("workbench.action.revertAndCloseActiveEditor");
    console.log("ok - a delete is confirmed with its statement, and rows open in an editor");

    // the panel: pinned tabs stay, scripts get a tab per result, a tab moves to an editor and back
    await executeCommand("corvusDB.runQuery", "select 11 as eleven");
    await page("a first result", /eleven/);
    await press("Pin Query");
    await executeCommand("corvusDB.runQuery", "select 22 as one_more; select 33 as and_another");
    await page("the first result of a script", /one_more/);
    const count = async () => (await webviews("page.querySelectorAll('.result-tab').length")).text.trim();
    await until("a pinned tab and one per statement", async () => await count() == "3");
    await press("Move to an editor");
    await until("an editor with the result", () => tabs().includes("Query"));
    await until("one tab less in the panel", async () => /^2$/m.test(await count()));
    await press("Back to the panel");
    await until("the editor closed", () => !tabs().includes("Query"));
    await until("three tabs again", async () => await count() == "3");
    await vscode.window.showTextDocument(editor.document);
    await executeCommand("corvusDB.runQueryInNewTab");
    await until("a fourth tab", async () => await count() == "4");
    console.log("ok - pinned tabs, scripts, a result in an editor and back");

    // names, completion, parameters, plan and diagram
    await write("select nmae from item;");
    const problem = await until("a name that does not exist", () => vscode.languages.getDiagnostics(editor.document.uri)[0]);
    assert.match(problem.message, /nmae/);
    const [fix] = await executeCommand<vscode.CodeAction[]>("vscode.executeCodeActionProvider", editor.document.uri, problem.range);
    assert.match(fix.title, /name/);
    await write("select  from item");
    const offered = await until("the columns of the table", async () => {
        const { items } = await executeCommand<vscode.CompletionList>("vscode.executeCompletionItemProvider", editor.document.uri, new vscode.Position(0, 7));
        const labels = items.map(({ label }) => typeof label == "string" ? label : label.label);
        return labels.includes("name") && labels;
    });
    assert.ok(offered.includes("id"), offered.slice(0, 20).join());
    await until("no problems", () => !vscode.languages.getDiagnostics(editor.document.uri).length);
    await write("select name as asked from item where id = :id;");
    executeCommand("corvusDB.runQuery");
    await sleep(700);
    await keys("1");
    await executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    await page("the row with that value", /asked[^]*first[^]*1 row/);
    // buttons above each query, also for somebody who turned code lenses off
    await vscode.workspace.getConfiguration("editor").update("codeLens", false, vscode.ConfigurationTarget.Global);
    await write("update item set name = 'x' where id = 99;\n\nselect * from item where name like 'f%';\n");
    const lenses = () => inWindow("[...document.querySelectorAll('.codelens-decoration')].map(line => [...line.querySelectorAll('a')].map(link => link.textContent.trim()).join('+')).join()");
    await until("the buttons", async () => await lenses() == "Run,Run+Analyze").catch(async error => { throw new Error(`${error.message}: ${await lenses()}`); });
    assert.equal(await inWindow("[...document.querySelectorAll('.editor-actions .action-label')].map(button => button.getAttribute('aria-label')).filter(label => /^(Run|Explain)/.test(label)).join()"), "", "none at the top");
    if (process.env.LENS_SHOT) await screenshot(process.env.LENS_SHOT);
    await clickLens("Analyze");
    await page("the plan, with the full scan", /Reads every row of item/);
    await write("select 'by its button' as ran;");
    await until("one button", async () => await lenses() == "Run+Analyze");
    await sleep(500); // the button gets the new query
    await clickLens("Run");
    await page("the rows", /by its button[^]*1 row/);
    for (const words of ["explain query plan", "explain"]) { // the same when it is written
        await write(`${words} select id as ${words.split(" ").at(-1)}ed from item;`);
        await executeCommand("corvusDB.runQuery");
        await until(`${words} as steps`, async () => new RegExp(`${words} select[^|]*\\|[^]*Full table scan`).test((await webviews("page.querySelector('.sql-text .cm-content')?.innerText + '|' + page.querySelector('.plan')?.innerText")).text));
    }
    await executeCommand("corvusDB.diagram.open");
    await until("the diagram", async () => /item/.test((await webviews("page.querySelector('.diagram svg')?.textContent")).text));
    assert.deepEqual((await webviews()).errors, []);
    await executeCommand("workbench.action.closeActiveEditor");
    console.log("ok - unknown names, completion, parameters, plan and diagram");
    await history(/SQLite shop \*\/ select \* from item[^]*bolt[^]*\[failed\] SQLite shop \*\/ select \* from missing/);
}

async function tablesAndFiles() {
    // Cmd or Ctrl and a click on a table: its definition, where it is changed
    const value = (label: string) => webviews(`"value:" + page.querySelector('[aria-label="${label}"]')?.value + ";"`).then(({ text }) => text);
    const fill = async (label: string, text: string) => until(`field "${label}"`, async () => (await webviews(`(field => { if (!field) return ""; Object.getOwnPropertyDescriptor(field.constructor.prototype, "value").set.call(field, ${JSON.stringify(text)}); field.dispatchEvent(new Event("input", { bubbles: true })); return "filled"; })(page.querySelector('[aria-label="${label}"]'))`)).text.includes("filled"));
    await write("select p.name from part p;");
    await sleep(500);
    await commandClick("part");
    await until("the definition of the table", async () => tabs().includes("part") && (await value("Name of column 2")).includes("value:name;")).catch(async error => { throw new Error(`${error.message}. Tabs: ${tabs()}. It shows: ${(await webviews()).text}. ${await inWindow("document.querySelector('.monaco-editor .detected-link-active, .goto-definition-link')?.textContent ?? 'no link'")}`); });
    assert.match(await value("Type of name"), /value:TEXT;/i);
    await fill("Default of name", "it's");
    await webviews("(field => { field.focus(); field.blur(); field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })); /* the window may not have the focus */ })(page.querySelector('[aria-label=\"Default of name\"]'))");
    await until("quotes around a text", async () => (await value("Default of name")).includes("value:'it''s';"));
    await press("Undo");
    await until("no default again", async () => (await value("Default of name")).includes("value:;"));
    await fill("Name of column 2", "title");
    await fill("Type of price", "REAL");
    await press("Save 2 changes");
    await page("the statements that change it", /Change part[^]*CREATE TABLE "corvusDB_new_part"[^]*"title" TEXT[^]*"price" REAL NOT NULL DEFAULT 5[^]*DROP TABLE "part"/i);
    await press("Execute");
    await until("the changed table", async () => (await webviews("page.querySelector('dialog') ? 'asking' : page.querySelector('.sections')?.innerText")).text.match(/Save…/) && (await value("Type of price")).includes("value:REAL;"));
    assert.deepEqual((await webviews()).errors, []);
    await executeCommand("workbench.action.closeActiveEditor");
    await vscode.window.showTextDocument(editor.document);
    await write("select p.title from part p;");
    editor.selection = new vscode.Selection(0, 8, 0, 8);
    const [link] = await executeCommand<vscode.LocationLink[]>("vscode.executeDefinitionProvider", editor.document.uri, new vscode.Position(0, 7)); // its alias
    assert.match((await vscode.workspace.openTextDocument(link.targetUri)).getText(), /CREATE TABLE "part"/, "what is shown at the pointer");
    assert.equal((await executeCommand<vscode.LocationLink[]>("vscode.executeDefinitionProvider", editor.document.uri, new vscode.Position(0, 11))).length, 0, "a column is no table");
    console.log("ok - a click on a table opens its definition, and changes it");

    // a new row in a form
    await write("select * from part;");
    await executeCommand("corvusDB.runQuery");
    await page("the changed table", /title[^]*nut[^]*1 row/);
    await press("Open the row of item in a new tab");
    await page("the row that the foreign key refers to", /first[^]*1 row/);
    assert.match((await webviews("[...page.querySelectorAll('.result-tab')].map(tab => tab.innerText.trim() + (tab.matches('.active') ? '!' : '')).join('|')")).text, /part\|item!/, "next to the row it came from");
    await press("part");
    await page("the first tab again", /nut[^]*1 row/);
    await press("Insert row");
    await press("Insert…");
    await page("what is missing", /title is required/);
    await fill("title", "it's a washer");
    await press("Insert…");
    await page("the statement of the new row", /INSERT INTO [^]*title[^]*it''s a washer/i);
    await press("Execute");
    await page("the new row, with its default", /nut[^]*it's a washer[^]*5[^]*2 rows/);
    const confirms = (on?: boolean) => vscode.workspace.getConfiguration("corvusDB").update("result.confirmChanges", on, vscode.ConfigurationTarget.Global);
    await confirms(false);
    await press("Insert row");
    await fill("title", "a rivet");
    await press("Insert…");
    await page("one more row, without a question", /a rivet[^]*3 rows/);
    await confirms();
    await webviews("(line => { const range = page.createRange(), walker = page.createTreeWalker(line, 4); let left = 16, text; while ((text = walker.nextNode()) && text.length < left) left -= text.length; range.setStart(text, left - 1); range.setEnd(text, left); const { x, y, height } = range.getBoundingClientRect(); ['mousedown', 'mouseup', 'click'].forEach(type => line.dispatchEvent(new MouseEvent(type, { bubbles: true, metaKey: true, clientX: x + 2, clientY: y + height / 2 }))); })(page.querySelector('.sql-text .cm-line'))");
    await until("the definition, from the query of the results", async () => tabs().includes("part") && (await value("Name of column 2")).includes("value:title;"));
    await executeCommand("workbench.action.closeActiveEditor");
    await write("select * from item;");
    console.log("ok - a row is inserted from a form that knows what is required");

    await executeCommand("corvusDB.tools.open");
    await until("the gear screen", () => tabs().includes("Settings and tools"));
    await page("settings by section", /SQL editor[^]*Ask before running[^]*Results[^]*Confirm changes[^]*Row height/);
    assert.deepEqual((await webviews()).errors, []);
    await sleep(Number(process.env.HOLD_MS ?? 0) / 4);
    await executeCommand("workbench.action.closeActiveEditor");
    console.log("ok - the gear opens settings and tools");

    // a second query file: named in a prompt, tied to its database, listed in the tree
    await accept("corvusDB.query.add", () => at("query-1.sql"));
    const second = await active("query-1.sql");
    await second.edit(e => e.insert(new vscode.Position(0, 0), "select 'from the second file' as origin"));
    await second.document.save();
    await executeCommand("corvusDB.runQuery");
    await page("result of the second file", /from the second file/);
    await until("its icon in the gutter", async () => await gutter() == "ok");
    await second.edit(e => e.insert(new vscode.Position(0, 9999), "\nselect * from missing"));
    await executeCommand("corvusDB.runAllQuery");
    await until("an icon for each statement", async () => await gutter() == "ok,failed");
    await sleep(Number(process.env.HOLD_MS ?? 0) / 4);
    await vscode.workspace.saveAll();
    await executeCommand("workbench.action.closeAllEditors");
    await executeCommand("corvusDB.connections.focus");
    // Caches > tokens, zoo, shop > Query > query-1.sql
    for (let attempt = 0; attempt < 5 && !at("query-1.sql"); attempt++) { // the tree does not always have the focus yet
        await executeCommand("corvusDB.connections.focus");
        for (const step of ["focusFirst", "focusDown", "focusDown", "focusDown", "expand", "focusDown", "expand", "focusDown", "select"]) { await executeCommand("list." + step); await sleep(400); }
    }
    await active("query-1.sql").catch(async error => { throw new Error(`${error.message}. The tree: ${await inWindow("[...document.querySelectorAll('.monaco-list-row')].map(row => row.textContent + (row.matches('.focused') ? ' <' : '')).join(' | ')")}`); });
    console.log("ok - a second query file runs, and opens from the tree");

    // a connection in a group is found from the prompt
    executeCommand("corvusDB.database.open");
    await sleep(700);
    await keys("t", "o", "k");
    await executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    await until("the row of the connection", async () => /^tokens/.test(await inWindow("document.querySelector('.customview-tree .monaco-list-row.focused')?.textContent ?? ''")));
    assert.match(await inWindow("document.querySelector('.customview-tree .monaco-list-row')?.textContent"), /^Caches/);
    console.log("ok - a connection is revealed in its group");

    // zoo is labelled production and read-only
    assert.match(await inWindow("[...document.querySelectorAll('.monaco-list-row')].map(row => row.textContent).join('\\n')"), /zoo.*production · read-only/);
    executeCommand("corvusDB.database.open");
    await sleep(700);
    await keys("z", "o", "o");
    await executeCommand("workbench.action.acceptSelectedQuickOpenItem");
    const zoo = await active("zoo.sql");
    await zoo.edit(e => e.replace(new vscode.Range(0, 0, 9999, 0), "delete from item where id = 2;"));
    await executeCommand("corvusDB.runQuery");
    await sleep(500);
    await zoo.edit(e => e.replace(new vscode.Range(0, 0, 9999, 0), "select count(*) as still from item;"));
    await executeCommand("corvusDB.runQuery");
    await page("the label, and both rows", /still\s+1\s+2\s+Production, read-only/);
    await vscode.workspace.saveAll();
    console.log("ok - a production connection is labelled, and a read-only one is not written to");

    // a text in all tables: the list stays while its rows are shown
    copyFileSync(join(process.env.TEST_DIR, "shop.db"), join(process.env.TEST_DIR, "clicked.sqlite"));
    await executeCommand("vscode.open", vscode.Uri.file(join(process.env.TEST_DIR, "clicked.sqlite")));
    await until("the file among the connections", async () => /^clicked\.sqlite/.test(await inWindow("document.querySelector('.customview-tree .monaco-list-row.focused')?.textContent ?? ''")));
    await until("the tab is gone", () => !tabs().includes("clicked.sqlite"));
    console.log("ok - a database file opens in the tree");
    // the button on the row of a table
    const focused = () => inWindow("document.querySelector('.customview-tree .monaco-list-row.focused')?.textContent ?? ''");
    await executeCommand("corvusDB.connections.focus");
    await until("the group of tables", async () => { if (/^Table/.test(await focused())) return true; await executeCommand("list.focusDown"); await sleep(200); return false; });
    await executeCommand("list.expand"); await sleep(500); await executeCommand("list.focusDown");
    const opened = tabs().length;
    const row = await until("the button of the table", () => inWindow("(row => { const button = row?.querySelector('.action-label[aria-label=\"Table Definition\"]'); button?.click(); return button ? row.textContent.trim() : ''; })(document.querySelector('.customview-tree .monaco-list-row.focused'))"));
    await until(`the definition of ${row}`, () => tabs().length > opened && tabs().includes(row));
    await sleep(Number(process.env.HOLD_MS ?? 0) / 4);
    console.log("ok - a table in the tree has a button for its definition");
    await write("select 1;");
    executeCommand("corvusDB.search");
    await sleep(700);
    await keys("n", "u", "t", "Enter");
    await until("the table that has it", async () => /part.*1 in title/.test(await inWindow("document.querySelector('.quick-input-widget')?.textContent ?? ''"))).catch(async error => { throw new Error(`${error.message}. It shows: ${await inWindow("document.querySelector('.quick-input-widget')?.textContent ?? ''")}`); });
    await sleep(Number(process.env.HOLD_MS ?? 0) / 4);
    await keys("Enter");
    await page("its rows", /nut/);
    await keys("Escape");
    console.log("ok - a text is found in all tables");

    // a parquet file shows its rows
    writeFileSync(join(process.env.TEST_DIR, "clicked.parquet"), Buffer.from(parquetWriteBuffer({ columnData: [{ name: "origin", data: ["from a parquet file"] }] })));
    await executeCommand("vscode.open", vscode.Uri.file(join(process.env.TEST_DIR, "clicked.parquet")));
    await page("the rows of the file", /from a parquet file/);
    console.log("ok - a parquet file opens in the results");

    // a notebook: its file has the database, and it runs without the results view
    const file = vscode.Uri.file(join(process.env.TEST_DIR, "report.sqlnb"));
    writeFileSync(file.fsPath, JSON.stringify({ database: { key: "shop", type: "connection", name: "shop", connection: "shop" }, cells: [{ language: "markdown", markup: true, text: ["# Report"] }, { language: "sql", text: ["select 'from <b>a</b> cell' as said,", "  id from part where id = 1"] }, { language: "sql", text: ["select nope from part"] }, { language: "sql", text: ["select 1"] }] }));
    await executeCommand("vscode.open", file);
    const notebook = (await until("the notebook", () => vscode.window.activeNotebookEditor)).notebook;
    assert.equal(notebook.notebookType, "corvusDB-notebook");
    await executeCommand("notebook.execute");
    const output = (at: number) => notebook.cellAt(at).outputs.flatMap(({ items }) => items).map(({ data }) => new TextDecoder().decode(data)).join("");
    await until("the cell that fails", () => /nope/.test(output(2))).catch(error => { throw new Error(`${error.message}: ${[1, 2, 3].map(output)}`); });
    assert.match(output(1), /from &lt;b&gt;a&lt;\/b&gt; cell<\/td><td style="text-align:right[^>]*>1</);
    assert.equal(output(3), "", "what comes after an error does not run");
    assert.match(await until("the name of the database", () => inWindow("[...document.querySelectorAll('.cell-status-item')].map(item => item.textContent).join()").then(text => /shop/.test(text) && text)), /shop/);
    if (process.env.SHOT) await screenshot(process.env.SHOT);
    await notebook.save();
    await executeCommand("workbench.action.closeActiveEditor");
    await accept("corvusDB.notebook.new", () => vscode.window.activeNotebookEditor);
    assert.equal(vscode.window.activeNotebookEditor.notebook.uri.fsPath, join(process.env.TEST_DIR, "files", "shop", "notebook-1.sqlnb"));
    await executeCommand("workbench.action.closeActiveEditor");
    console.log("ok - a notebook runs its cells, and a new one is in the folder of its database");

    // what the AI chat of VS Code gets
    const { lm } = vscode as any, tool = async (name: string, input: object): Promise<string> => (await lm.invokeTool(name, { input, toolInvocationToken: undefined })).content[0].value;
    assert.deepEqual(lm.tools.filter(({ name }: any) => name.startsWith("corvusDB_")).map(({ name }: any) => name).sort(), ["corvusDB_list_databases", "corvusDB_list_tables", "corvusDB_run_query"]);
    assert.match(await tool("corvusDB_list_databases", {}), /"name":"shop","type":"SQLite"/);
    console.log("ok - the AI chat has its tools");

    await history(/SQLite shop \*\/ select \* from part[^]*insert into [^]*from the second file/i);

    // saving the connections closes them. Then no database is active, and running a query asks for one
    const status = () => inWindow("[...document.querySelectorAll('.statusbar-item')].filter(item => item.offsetParent).map(item => item.textContent).join('|')");
    assert.match(await status(), /shop/);
    await executeCommand("workbench.action.closeAllEditors");
    await executeCommand("corvusDB.connection.config");
    const list = await active("config.json");
    await list.edit(e => e.insert(new vscode.Position(0, 0), " "));
    await list.document.save();
    await until("no database in the status bar", async () => !/shop/.test(await status()));
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: "sql", content: "select 'it was asked' as said;" }));
    await accept("corvusDB.runQuery", async () => /shop/.test(await status()));
    await page("the rows, after the question", /it was asked/);
    console.log("ok - without an active database, running a query asks for one");

    // links: a button in the cell, and in the json editor each of them
    const linked = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: "sql", content: `select 'https://a.example/1' as page, '{"a":["https://b.example/2","x"],"c":"https://c.example/3"}' as doc;` }));
    assert.ok(linked);
    await executeCommand("corvusDB.runQuery");
    await until("the button of a link", async () => (await webviews(`page.querySelector('.cell [aria-label="Open https://a.example/1"]') ? "there" : ""`)).text.includes("there"));
    await webviews(`[...page.querySelectorAll(".cell")].find(cell => cell.textContent.startsWith('{"a"'))?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`);
    await until("the links in the json", async () => (await webviews(`[...page.querySelectorAll("dialog .cm-link")].map(link => link.textContent).join()`)).text.includes("https://b.example/2,https://c.example/3"));
    await press("Done");
    console.log("ok - links in a cell and in its json");
}
}
