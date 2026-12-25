import { ModelType } from "@/common/constants";
import { Node } from "@/model/interface/node";
import { InfoNode } from "@/model/other/infoNode";
import { ThemeIcon } from "vscode";
import { ESIndexNode } from "./esIndexNode";

/** Used like an index: it is searched, counted and dumped by its name. */
export class EsStreamNode extends ESIndexNode {
    public iconPath = new ThemeIcon("pulse");
    public contextValue: string = ModelType.ES_STREAM;
    constructor({ name, status, indices }: any, parent: Node) {
        super(`- - ${name}`, parent)
        this.description = `${indices.length} ${indices.length == 1 ? "index" : "indexes"} ${status.toLowerCase()}`
    }
}

export class EsStreamGroup extends Node {
    public iconPath = new ThemeIcon("pulse");
    public contextValue: string = ModelType.ES_STREAM_GROUP;
    constructor(readonly parent: Node) {
        super("Data Stream")
        this.init(parent)
    }

    async getChildren(): Promise<Node[]> {
        try {
            const { data_streams } = await this.execute<any>("get /_data_stream")
            return data_streams.length ? data_streams.map((stream: any) => new EsStreamNode(stream, this)) : [new InfoNode("This server has no data stream")]
        } catch (error) {
            return [new InfoNode(`No data streams: ${error?.message ?? error}`)] // servers before 7.9 do not have them
        }
    }
}
