import { ModelType } from "@/common/constants";
import { ThemeIcon } from "vscode";
import { Node } from "../../interface/node";

export class EsColumnNode extends Node {

    public iconPath = new ThemeIcon("symbol-field");
    public contextValue: string = ModelType.ES_COLUMN;
    constructor(name: string, property: any, readonly parent: Node) {
        super(name)
        this.description=property.type
        this.init(parent)
    }
}
