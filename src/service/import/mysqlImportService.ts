import { window } from "vscode";
import { runTool } from "@/common/runTool";
import { Node } from "@/model/interface/node";
import { ImportService } from "./importService";
var commandExistsSync = require('command-exists').sync;

export class MysqlImportService extends ImportService {

    public importSql(importPath: string, node: Node): void {
        if (!commandExistsSync('mysql')) { super.importSql(importPath, node); return; }
        runTool(`Importing sql file ${importPath}`, "mysql", node, node.schema ? [node.schema] : [], importPath)
            .then(() => window.showInformationMessage(`Import sql file ${importPath} success!`), error => window.showErrorMessage(`The import failed: ${error.message}`));
    }

}
