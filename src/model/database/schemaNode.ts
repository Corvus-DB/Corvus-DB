import { serverOf } from "@/shared/servers";
import { Global } from "@/common/global";
import * as vscode from "vscode";
import { DatabaseType, ModelType } from "../../common/constants";
import { Util } from '../../common/util';
import { HistoryRecorder } from "@/service/common/historyRecorder";
import { DbTreeDataProvider } from '../../provider/treeDataProvider';
import { DatabaseCache } from "../../service/common/databaseCache";
import { ConnectionManager } from "../../service/connectionManager";
import { confirmChange } from "../../service/guard";
import { QueryUnit } from "../../service/queryUnit";
import { CopyAble } from "../interface/copyAble";
import { Node } from "../interface/node";
import { FunctionGroup } from "../main/functionGroup";
import { ProcedureGroup } from "../main/procedureGroup";
import { TableGroup } from "../main/tableGroup";
import { TriggerGroup } from "../main/triggerGroup";
import { ObjectGroup } from "../main/schemaObject";
import { ViewGroup } from "../main/viewGroup";
import { MongoTableGroup } from "../mongo/mongoTableGroup";
import { openQueryFile } from "../query/queryFiles";
import { QueryGroup } from "../query/queryGroup";

export class SchemaNode extends Node implements CopyAble {


    public contextValue: string = ModelType.SCHEMA;
    constructor(public schema: string, readonly parent: Node) {
        super(schema)
        this.init(this.parent)
        this.cacheSelf()
        this.iconPath = this.getIcon()
        const lcp = ConnectionManager.activeNode;
        if (this.isActive(lcp) && (lcp.database == this.database) && (lcp.schema == this.schema)) {
            this.iconPath=this.getIcon(true)
            this.description = `Active`
        }
    }

    private getIcon(active?: boolean): vscode.ThemeIcon {

        const iconId = serverOf(this.dbType).tree == "schemas" ? "database" : "symbol-struct"
        if(Util.supportColorIcon()){
            return new vscode.ThemeIcon(iconId, new vscode.ThemeColor(active?'charts.blue':'dropdown.foreground'));
        }
        return new vscode.ThemeIcon(iconId);
    }

    public getChildren(): Promise<Node[]> | Node[] {

        if(this.dbType==DatabaseType.MONGO_DB){
            return [ ...QueryGroup.of(this), new MongoTableGroup(this) ]
        }

        let childs: Node[] = [...QueryGroup.of(this), new TableGroup(this)];

        // the dialect returns nothing for what the server does not have
        if (Global.getConfig('showView') && this.dialect.showViews(this.schema)) {
            childs.push(new ViewGroup(this))
        }

        if (Global.getConfig('showProcedure') && this.dialect.showProcedures(this.schema)) {
            childs.push(new ProcedureGroup(this))
        }
        if (Global.getConfig('showFunction') && this.dialect.showFunctions(this.schema)) {
            childs.push(new FunctionGroup(this))
        }
        if (Global.getConfig('showTrigger') && this.dialect.showTriggers(this.schema)) {
            childs.push(new TriggerGroup(this))
        }
        if (Global.getConfig('showSequence', true) && this.dialect.showSequences(this.schema)) childs.push(new ObjectGroup("Sequence", this))
        if (Global.getConfig('showEvent', true) && this.dialect.showEvents(this.schema)) childs.push(new ObjectGroup("Event", this))

        return childs;
    }

    public dropDatatabase() {

        const target = serverOf(this.dbType).tree == "catalogs" ? 'schema' : 'database';
        vscode.window.showInputBox({ prompt: `Are you sure you want to drop ${target} ${this.schema} ?     `, placeHolder: `Input ${target} name to confirm.` }).then(async (inputContent) => {
            if (inputContent && inputContent.toLowerCase() == this.schema.toLowerCase()) {
                this.runSql(`DROP ${target} ${this.wrap(this.schema)}`).then(async () => {
                    for (const child of await this.getChildren()) {
                        child.setChildCache(null)
                    }
                    DatabaseCache.clearDatabaseCache(`${this.getConnectId()}`)
                    DbTreeDataProvider.refresh(this.parent);
                    vscode.window.showInformationMessage(`Drop ${target} ${this.schema} success!`)
                })
            } else {
                vscode.window.showInformationMessage(`Cancel drop ${target} ${this.schema}`)
            }
        })

    }


    public async truncateDb() {


        vscode.window.showInputBox({ prompt: `Dangerous: Are you sure you want to truncate database ${this.schema} ?     `, placeHolder: 'Input database name to confirm.' }).then(async (inputContent) => {
            if (inputContent && inputContent.toLowerCase() == this.schema.toLowerCase()) {
                const connection = await ConnectionManager.getConnection(this);
                QueryUnit.queryPromise(connection, this.dialect.truncateDatabase(this.schema)).then(async (res: any) => {
                    const statements: string[] = res.map(data => data.trun)
                    await confirmChange(this, statements)
                    await HistoryRecorder.run(this, statements, () => QueryUnit.runBatch(connection, statements))
                    vscode.window.showInformationMessage(`Truncate database ${this.schema} success!`)
                })
            } else {
                vscode.window.showInformationMessage(`Cancel truncate database ${this.schema}!`)
            }
        })

    }

    public async newQuery() {

        await openQueryFile(this, this.schema)

    }

    public copyName() {
        Util.copyToBoard(this.schema)
    }

}
