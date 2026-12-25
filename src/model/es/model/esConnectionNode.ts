import { serverIcon } from "@/common/serverIcon";
import { DatabaseType } from "@/shared/servers";
import { Global } from "@/common/global";
import { Util } from "@/common/util";
import { openQueryFile } from "@/model/query/queryFiles";
import { QueryGroup } from "@/model/query/queryGroup";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { ExtensionContext, ThemeIcon, TreeItemCollapsibleState } from "vscode";
import { ConfigKey, ModelType } from "../../../common/constants";
import { ConnectionManager } from "../../../service/connectionManager";
import { CommandKey, Node } from "../../interface/node";
import { EsIndexGroup } from "./esIndexGroupNode";
import { EsStreamGroup } from "./esStreamNode";
import { EsTemplate } from "./esTemplate";

/**
 * https://www.elastic.co/guide/en/elasticsearch/reference/current/index.html
 */
export class EsConnectionNode extends Node {

    private static versionMap = {}
    public iconPath: string|ThemeIcon = serverIcon(DatabaseType.ES);
    public contextValue: string = ModelType.ES_CONNECTION;
    constructor(readonly key: string, readonly parent: Node) {
        super(key)
        this.init(parent)
        this.label = (this.usingSSH) ? `${this.ssh.host}@${this.ssh.port}` : this.host;

        if (parent.name) {
            this.name = parent.name
            const preferName = Global.getConfig(ConfigKey.PREFER_CONNECTION_NAME, true)
            preferName ? this.label = parent.name : this.description = parent.name;
        }
        
        this.cacheSelf()
        const lcp = ConnectionManager.activeNode;

        if (this.disable) {
            this.collapsibleState = TreeItemCollapsibleState.None;
            this.description=(this.description||'')+" closed"
            return;
        }

        this.description = EsConnectionNode.versionMap[this.label] ?? this.description

        if (this.isActive(lcp)) {
            this.description = `${this.description || ''}   Active`;
        }

    }


    newQuery() {
        return openQueryFile(this, this.host, EsTemplate.query)
    }

    async getChildren(): Promise<Node[]> {
        if (!EsConnectionNode.versionMap[this.label]) this.showVersion()
        return [...QueryGroup.of(this), new EsIndexGroup(this), new EsStreamGroup(this)]
    }

    private showVersion() {
        this.execute<any>('get /').then(res => {
            this.description = EsConnectionNode.versionMap[this.label] = `version: ${res.version.number}`
            DbTreeDataProvider.refresh(this)
        }).catch(err => console.log(err))
    }

    public copyName() {
        Util.copyToBoard(this.host)
    }

    public async deleteConnection(context: ExtensionContext) {

        Util.confirm(`Are you sure you want to Delete Connection ${this.label} ? `, async () => {
            this.indent({command:CommandKey.delete})
        })

    }

}
