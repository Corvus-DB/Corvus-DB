import * as vscode from "vscode";
import { Global } from "@/common/global";

export class SqlFormattingProvider implements vscode.DocumentRangeFormattingEditProvider {

    public async provideDocumentRangeFormattingEdits(document: vscode.TextDocument, range: vscode.Range): Promise<vscode.TextEdit[]> {
        const { default: sqlFormatter } = await import("@/service/format/sqlFormatter");
        return [new vscode.TextEdit(range, sqlFormatter.format(document.getText(range), { uppercase: Global.getConfig<boolean>("format.uppercase") }))];
    }


}