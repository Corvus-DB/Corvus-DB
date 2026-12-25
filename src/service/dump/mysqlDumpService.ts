import { runTool } from "@/common/runTool";
import { Node } from "@/model/interface/node";
import { TableNode } from "@/model/main/tableNode";
import { ViewNode } from "@/model/main/viewNode";
import { DumpService } from "./dumpService";
import * as vscode from "vscode";
var commandExistsSync = require('command-exists').sync;

export class MysqlDumpService extends DumpService {

    /** https://dev.mysql.com/doc/refman/8.4/en/mysqldump.html */
    public async dump(node: Node, withData: boolean) {
        if (!commandExistsSync('mysqldump')) return super.dump(node, withData);
        const target = await this.triggerSave(node);
        if (!target) return;
        const tables = node instanceof TableNode || node instanceof ViewNode ? ["--skip-triggers", node.schema, node.label] : [node.schema], name = `${node.getHost()}_${node.schema}`;
        try {
            await runTool(`Doing backup ${name}...`, "mysqldump", node, [...withData ? [] : ["--no-data"], "--skip-add-locks", `--result-file=${target.fsPath}`, ...tables]);
        } catch (error) {
            vscode.window.showErrorMessage(`The backup failed, ${target.fsPath} is not complete. ${error.message}`);
            return;
        }
        if (await vscode.window.showInformationMessage(`Backup ${name} success!`, 'open') == 'open') vscode.commands.executeCommand('vscode.open', target);
    }

}
