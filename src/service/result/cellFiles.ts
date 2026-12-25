import { isUtf8 } from "buffer";
import { askWhereToSave } from "@/common/saveDialog";
import { mkdtemp, readFile, rm, stat, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { Uri, window, workspace } from "vscode";
import { fileOf, formatJson, isJson } from "@/shared/cells";
import { bytesOf } from "@/shared/sql";

const LIMIT = 20 * 1024 * 1024;
const textOf = (value: unknown) => value == null ? "" : typeof value == "object" ? JSON.stringify(value) : String(value);
const contentOf = (value: unknown) => { const bytes = bytesOf(value); return bytes ? Buffer.from(bytes) : textOf(value); };

/** Opens a value in an editor. Saving there puts it in the grid, closing it removes the file. */
export async function editInEditor({ column, value }: { column: string; value: unknown }, change: (value: string) => void) {
    let text = textOf(value), type = "txt";
    if (/^\s*[[{]/.test(text) && isJson(text)) { text = formatJson(text); type = "json"; }
    const folder = await mkdtemp(join(tmpdir(), "corvusDB-")), file = join(folder, `${column.replace(/[^\w-]+/g, "_") || "value"}.${type}`);
    await writeFile(file, text);
    const document = await workspace.openTextDocument(Uri.file(file));
    const saved = workspace.onDidSaveTextDocument(({ fileName, getText }) => { if (fileName == document.fileName) change(getText()); });
    const closed = workspace.onDidCloseTextDocument(({ fileName }) => {
        if (fileName != document.fileName) return;
        for (const listener of [saved, closed]) listener.dispose();
        rm(folder, { recursive: true, force: true });
    });
    await window.showTextDocument(document);
}

export async function readCell(): Promise<string | Buffer | undefined> {
    const [file] = await window.showOpenDialog({ openLabel: "Load" }) ?? [];
    if (!file) return;
    if ((await stat(file.fsPath)).size > LIMIT) throw new Error("This file is too large for a cell: the limit is 20 MB.");
    const content = await readFile(file.fsPath);
    return isUtf8(content) ? content.toString() : content;
}

export async function writeCell(name: string, value: unknown) {
    const target = await askWhereToSave(`${name}.${extension(value)}`);
    if (target) await writeFile(target.fsPath, contentOf(value));
}

function extension(value: unknown) {
    const bytes = bytesOf(value);
    return bytes ? fileOf(bytes).extension : /^\s*[[{]/.test(textOf(value)) ? "json" : "txt";
}
