import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { DatabaseCache } from "@/service/common/databaseCache";
import * as vscode from "vscode";
import { DatabaseType, ModelType } from "../../common/constants";
import { Util } from '../../common/util';
import { ConnectionManager } from "../../service/connectionManager";
import { CopyAble } from "../interface/copyAble";
import { Node } from "../interface/node";
import { MongoTableGroup } from "../mongo/mongoTableGroup";
import { openQueryFile } from "../query/queryFiles";
import { QueryGroup } from "../query/queryGroup";

export class CatalogNode extends Node implements CopyAble {


    public contextValue: string = ModelType.CATALOG;
    public iconPath: string|vscode.ThemeIcon = new vscode.ThemeIcon("database");
    constructor(public database: string, readonly parent: Node) {
        super(database)
        this.init(this.parent)
        this.cacheSelf()
        const lcp = ConnectionManager.activeNode;
        if (this.isActive(lcp) && (lcp.database == this.database)) {
            if (Util.supportColorIcon()) {
                this.iconPath=new vscode.ThemeIcon("database", new vscode.ThemeColor('charts.blue'));
            }else{
                this.description = `Active`
            }
        }
    }

    public async getChildren(): Promise<Node[]> {
        const children: Node[] = await (this.dbType == DatabaseType.MONGO_DB ? new MongoTableGroup(this).getChildren() : this.parent.getChildren.call(this, true));
        return [...QueryGroup.of(this), ...children]
    }

    public async newQuery() {

        await openQueryFile(this, this.database)

    }

    public dropDatatabase() {

        vscode.window.showInputBox({ prompt: `Are you sure you want to drop database ${this.schema} ?     `, placeHolder: 'Input database name to confirm.' }).then(async (inputContent) => {
            if (inputContent && inputContent.toLowerCase() == this.database.toLowerCase()) {
                this.runSql(`DROP DATABASE ${this.wrap(this.database)}`).then(() => {
                    DatabaseCache.clearDatabaseCache(`${this.getConnectId()}`)
                    DbTreeDataProvider.refresh(this.parent);
                    vscode.window.showInformationMessage(`Drop database ${this.schema} success!`)
                })
            } else {
                vscode.window.showInformationMessage(`Cancel drop database ${this.schema}!`)
            }
        })

    }

    public copyName() {
        Util.copyToBoard(this.schema)
    }

}
