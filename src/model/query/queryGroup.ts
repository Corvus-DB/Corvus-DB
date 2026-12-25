import { ModelType } from "@/common/constants";
import { Global } from "@/common/global";
import * as vscode from "vscode";
import { Node } from "../interface/node";
import { InfoNode } from "../other/infoNode";
import { listQueryFiles } from "./queryFiles";
import { QueryNode } from "./queryNode";

/** The query files of a database, listed next to its tables. */
export class QueryGroup extends Node {
    public contextValue = ModelType.QUERY_GROUP;
    public iconPath = new vscode.ThemeIcon("code")
    constructor(readonly parent: Node) {
        super("Query")
        this.init(parent)
    }

    /** The group as a list, to be spread into the children of its database. It is empty when the setting hides it. */
    static of(node: Node): QueryGroup[] {
        return Global.getConfig("showQuery", true) ? [new QueryGroup(node)] : [];
    }

    public async getChildren(): Promise<Node[]> {
        const files = listQueryFiles(this.parent);
        if (files.length) return files.map(file => new QueryNode(file, this));
        const hint = new InfoNode("New query file...");
        hint.command = { command: "corvusDB.query.add", title: "New Query File", arguments: [this] };
        return [hint];
    }

}
