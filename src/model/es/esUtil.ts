import { FileManager, FileModel } from "@/common/filesManager";
import { ConnectionManager } from "@/service/connectionManager";
import { HistoryRecorder } from "@/service/common/historyRecorder";
import { RunMarks } from "@/provider/codelen/runMarks";
import { confirmChange } from "@/service/guard";
import { QueryUnit } from "@/service/queryUnit";
import * as vscode from 'vscode';
import { Node } from "../interface/node";
import { ElasticMatch } from "./provider/ElasticMatch";

export class EsUtil {

    public static async executeEsQueryFile(em: ElasticMatch, parse: boolean) {
        const node = ConnectionManager.getByActiveFile() as Node;
        if (node == null) {
            vscode.window.showErrorMessage("Not active es server found!")
            return;
        }
        const query = `${em.Method.Text} ${em.Path.Text}\n${em.Body.Text}`;
        const origin = { document: vscode.window.activeTextEditor.document, range: em.Range };
        if (parse) {
            QueryUnit.runQuery(query, node, { origin })
            return;
        }
        await confirmChange(node, [query]);
        const connection = await node.getConnection(), start = Date.now();
        const marks = RunMarks.begin(origin, 1, node.dbType);
        marks?.set(0, "busy");
        connection.query(query, 'dontParse', async (err, data) => {
            marks?.set(0, err ? "failed" : "ok");
            HistoryRecorder.record(node, query, err ? undefined : Date.now() - start)
            const response = err?.message || JSON.stringify(data, null, 2);
            vscode.window.showTextDocument(
                await vscode.workspace.openTextDocument(await FileManager.record(`${node.getConnectId()}#result.json`, response, FileModel.WRITE)),
                vscode.ViewColumn.Two, true
            )
        })
    }

}