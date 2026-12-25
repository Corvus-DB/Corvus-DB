import { ModelType } from "@/common/constants";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { ConnectionManager } from "@/service/connectionManager";
import { QueryUnit } from "@/service/queryUnit";
import { basename } from "path";
import * as vscode from "vscode";
import { Node } from "../interface/node";
import { renameQueryFile } from "./queryFiles";

export class QueryNode extends Node {
    public contextValue = ModelType.QUERY;
    public iconPath = new vscode.ThemeIcon("file-code")
    constructor(readonly file: string, readonly parent: Node) {
        super(basename(file))
        this.init(parent)
        this.collapsibleState = vscode.TreeItemCollapsibleState.None
        this.tooltip = file
        this.command = {
            command: "corvusDB.query.open",
            title: "Open Query",
            arguments: [this, true],
        }
    }

    public async run() {
        const document = await vscode.workspace.openTextDocument(vscode.Uri.file(this.file)) // with what is not saved yet
        await QueryUnit.runQuery(document.getText(), this, { origin: { document } })
    }

    public async open() {
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(this.file)));
        if (!ConnectionManager.getByActiveFile()) ConnectionManager.changeActive(this.parent.parent); // its folder does not tell the database
    }

    public async rename() {
        await renameQueryFile(this.file)
        DbTreeDataProvider.refresh(this.parent)
    }

    public async delete() {
        if (await vscode.window.showWarningMessage(`Move ${this.label} to the trash?`, { modal: true }, "Move to Trash") != "Move to Trash") return;
        await vscode.workspace.fs.delete(vscode.Uri.file(this.file), { useTrash: true })
        DbTreeDataProvider.refresh(this.parent)
    }

}
