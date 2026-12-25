import { ModelType } from "@/common/constants";
import { DatabaseCache } from "@/service/common/databaseCache";
import { ThemeIcon } from "vscode";
import { Node } from "../interface/node";

/** A folder at the top of the tree: a group of connections, or the favorites. */
export class ConnectionFolder extends Node {
    public contextValue: string;
    constructor(label: string, isGroup: boolean, private readonly load: () => Promise<Node[]>) {
        super(label);
        this.contextValue = isGroup ? ModelType.CONNECTION_GROUP : ModelType.FAVORITES;
        this.iconPath = new ThemeIcon(isGroup ? "folder-library" : "star-full");
        this.uid = this.id = `${this.contextValue}:${label}`;
        this.collapsibleState = DatabaseCache.getElementState(this);
    }
    public getChildren() { return this.load(); }
}
