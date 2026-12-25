import { hasTables, serverOf } from "@/shared/servers";
import { Global } from "@/common/global";
import { Node } from "@/model/interface/node";
import { TableNode } from "@/model/main/tableNode";
import { NodeUtil } from "@/model/nodeUtil";
import { ColumnNode } from "@/model/other/columnNode";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { ViewManager } from "@/common/viewManager";
import { ConnectionManager } from "../connectionManager";
import { HistoryRecorder } from "../common/historyRecorder";
import { confirmChange } from "../guard";
import { QueryUnit } from "../queryUnit";
import { UserGroup } from "@/model/database/userGroup";
import { QueryGroup } from "@/model/query/queryGroup";
import { TableGroup } from "@/model/main/tableGroup";
import { InfoNode } from "@/model/other/infoNode";

export class DiffService {
    startDiff(provider: DbTreeDataProvider) {

        ViewManager.createWebviewPanel({
            title: "Compare structure",
            iconPath: Global.getExtPath("resources", "icon", "cloud-sync.svg"),
            eventHandler: (handler => {
                handler.on("init", () => {
                    handler.emit('route', 'structDiff')
                }).on("route-structDiff", async () => {
                    const nodes = (await provider.getConnectionNodes()).filter(node => hasTables(node.dbType))
                    let databaseList = {}
                    await Promise.all(nodes.map(async node => {
                        try {
                            databaseList[node.uid] = (await node.getChildren()).filter(dbNode => !(dbNode instanceof UserGroup || dbNode instanceof QueryGroup))
                        } catch  {
                            databaseList[node.uid] = [new InfoNode("Load fail.")]
                        }
                    }))
                    const data = { nodes: NodeUtil.removeParent(nodes), databaseList: NodeUtil.removeParent(databaseList) };
                    handler.emit('structDiffData', data)
                }).on("execute", async sql => {
                    try {
                        // await this.execute(sql)
                        handler.emit("success")
                    } catch (error) {
                        handler.emit("error", error.message)
                    }
                }).on("start", async (opt) => {
                    const fromTables = await new TableGroup(Node.nodeCache[opt.from.db.uid]).getChildren()
                    const toTables = await new TableGroup(Node.nodeCache[opt.to.db.uid]).getChildren()
                    let sqlList = await this.compareTables(fromTables, toTables);
                    handler.emit("compareResult", { sqlList })
                }).on("sync", async ({ option, sqlList }) => {

                    const databaseId = `${option.from.connection}@${option.from.database}@${option.from.schema}`
                    const dbNode = Node.nodeCache[databaseId]
                    try {
                        const statements: string[] = sqlList.map(sql => sql.sql)
                        await confirmChange(dbNode, statements)
                        await HistoryRecorder.run(dbNode, statements, async () => QueryUnit.runBatch(await ConnectionManager.getConnection(dbNode), statements))
                        handler.emit("syncSuccess")
                    } catch (error) {
                        handler.emit("error", error.message)
                    }
                })
            })
        })


    }


    private async compareTables(fromTables: Node[], toTables: Node[]) {
        let toTablesMap = {}
        let sqlList: any[] = [];
        for (const table of toTables) {
            toTablesMap[table.label] = table;
        }

        for (const table of fromTables) {
            if (toTablesMap[table.label]) {
                const fromChilds = await table.getChildren()
                const toChilds = await (toTablesMap[table.label] as TableNode).getChildren()
                sqlList.push(...await this.comapreChilds(fromChilds, toChilds))
                delete toTablesMap[table.label];
            } else {
                sqlList.push({ type: 'remove', sql: `Drop table ${table.label}` });
            }
        }

        for (const newTable in toTablesMap) {
            const newTableNode = toTablesMap[newTable] as TableNode;
            sqlList.push({ type: 'add', sql: await newTableNode.showSource(false) });
        }
        return sqlList;
    }

    private async comapreChilds(fromColumns: Node[], toTables: Node[]) {
        let toColumnsMap = {}
        let sqlList = [];
        for (const table of toTables) {
            toColumnsMap[table.label] = table;
        }

        fromColumns.forEach((fromColumn: ColumnNode) => {
            if (toColumnsMap[fromColumn.label]) {
                const toColumnNode = toColumnsMap[fromColumn.label] as ColumnNode
                if (toColumnNode.type != fromColumn.type) {
                    if (["mssql", "postgres"].includes(serverOf(toColumnNode.dbType).family)) {
                        sqlList.push({ type: 'change', sql: `ALTER TABLE ${toColumnNode.table} ALTER COLUMN ${toColumnNode.label} ${toColumnNode.type}` });
                    } else {
                        sqlList.push({ type: 'change', sql: `ALTER TABLE ${toColumnNode.table} CHANGE ${toColumnNode.label} ${toColumnNode.label} ${toColumnNode.type} ;` });
                    }
                }
                delete toColumnsMap[fromColumn.label];
            } else {
                sqlList.push({ type: 'remove', sql: `ALTER TABLE ${fromColumn.wrap(fromColumn.table)} DROP COLUMN ${fromColumn.wrap(fromColumn.label)};` });
            }
        })

        for (const toColumn in toColumnsMap) {
            const newColumnNode = toColumnsMap[toColumn] as ColumnNode;
            if (serverOf(newColumnNode.dbType).family == "mssql") {
                sqlList.push({ type: 'add', sql: `ALTER TABLE ${newColumnNode.table} ADD ${newColumnNode.label} ${newColumnNode.column.type};` });
            } else {
                sqlList.push({ type: 'add', sql: `ALTER TABLE ${newColumnNode.table} ADD COLUMN ${newColumnNode.label} ${newColumnNode.column.type};` });

            }
        }
        return sqlList;
    }

}