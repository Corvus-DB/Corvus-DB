import { window } from "vscode";
import type { TableNode } from "@/model/main/tableNode";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { copyOf } from "@/shared/definition";
import { serverOf } from "@/shared/servers";
import { HistoryRecorder } from "./common/historyRecorder";
import { definitionOf } from "./definition";
import { asksFirst, Cancelled, confirmChange, policyOf, shorten } from "./guard";
import { QueryUnit } from "./queryUnit";

/** Asks for a name, shows the statements and runs them. */
export async function copyTable(node: TableNode) {
    const taken = new Set((await node.parent.getChildren()).map(({ label }) => label.toLowerCase())), first = `${node.label}_copy`;
    let value = first;
    for (let i = 2; taken.has(value.toLowerCase()); i++) value = `${first}${i}`;
    const name = (await window.showInputBox({ title: `Copy ${node.label}`, value, prompt: "Name of the new table", validateInput: text => !text.trim() ? "Enter a name." : taken.has(text.trim().toLowerCase()) ? `${text.trim()} is there already.` : undefined }))?.trim();
    if (!name) return;
    const rows = "With its rows", answer = await window.showQuickPick([rows, "Without rows"], { title: `Copy ${node.label} to ${name}` });
    if (!answer) return;
    const statements = copyOf((await definitionOf(node)).definition, name, node.dbType!, answer == rows);
    if (asksFirst(node) || policyOf(node).readOnly) await confirmChange(node, statements);
    else if (await window.showInformationMessage(`Copy ${node.label} to ${name}?`, { modal: true, detail: `${shorten(statements)}\n\n${["mysql", "postgres"].includes(serverOf(node.dbType).family) ? "Foreign keys and triggers" : "Triggers"} are not copied.` }, "Execute") != "Execute") throw new Cancelled();
    await HistoryRecorder.run(node, statements, async () => QueryUnit.runBatch(await node.getConnection(), statements));
    await node.parent.getChildren(true);
    DbTreeDataProvider.refresh(node.parent);
}
