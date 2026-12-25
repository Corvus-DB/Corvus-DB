import { ConfigKey } from '@/common/constants';
import { Global } from '@/common/global';
import { ConnectionManager } from '@/service/connectionManager';
import { onlySelects } from '@/shared/writes';
import * as vscode from 'vscode';
import { SQLParser } from '../parser/sqlParser';

export class SqlCodeLensProvider implements vscode.CodeLensProvider {


    onDidChangeCodeLenses?: vscode.Event<void>;
    provideCodeLenses(document: vscode.TextDocument, token: vscode.CancellationToken): vscode.ProviderResult<vscode.CodeLens[]> {
        return this.parseCodeLens(document)
    }
    resolveCodeLens?(codeLens: vscode.CodeLens, token: vscode.CancellationToken): vscode.ProviderResult<vscode.CodeLens> {
        throw new Error('Method not implemented.');
    }

    public parseCodeLens(document: vscode.TextDocument): vscode.ProviderResult<vscode.CodeLens[]> {
        if (Global.getConfig<number>(ConfigKey.DISABLE_SQL_CODELEN) || document.uri?.scheme == "vscode-notebook-cell") { // a cell has a button of its own
            return []
        }

        const dbType = ConnectionManager.tryGetConnection()?.dbType;
        return SQLParser.parseBlocks(document).flatMap(({ sql, range }) => [
            new vscode.CodeLens(range, { command: "corvusDB.codeLens.run", title: "$(run) Run", tooltip: "Run this query", arguments: [sql, { document, range }] }),
            ...onlySelects(sql, dbType) ? [new vscode.CodeLens(range, { command: "corvusDB.codeLens.analyze", title: "$(type-hierarchy-sub) Analyze", tooltip: "Show how the server runs this query, without running it", arguments: [sql] })] : [],
        ])
    }

}
