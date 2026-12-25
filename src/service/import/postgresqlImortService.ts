import { window } from "vscode";
import { runTool } from "@/common/runTool";
import { Node } from "@/model/interface/node";
import { ImportService } from "./importService";
var commandExistsSync = require('command-exists').sync;

export class PostgresqlImortService extends ImportService {

    public importSql(importPath: string, node: Node): void {
        if (!commandExistsSync('psql')) { super.importSql(importPath, node); return; }
        runTool(`Importing sql file ${importPath}`, "psql", node, ["-q", "-v", "ON_ERROR_STOP=1", ...node.database ? ["-d", node.database] : []], importPath)
            .then(() => window.showInformationMessage(`Import sql file ${importPath} success!`), error => window.showErrorMessage(`The import failed: ${error.message}`));
    }

}
