import { ModelType } from "@/common/constants";
import { Util } from "@/common/util";
import { DbTreeDataProvider } from "@/provider/treeDataProvider";
import { QueryUnit } from "@/service/queryUnit";
import { ThemeColor, ThemeIcon, window } from "vscode";
import { Node } from "../interface/node";
import { InfoNode } from "../other/infoNode";

/** What a schema has besides tables and code. They are listed, shown, made and dropped in the same way. */
const KINDS = {
    Event: { group: ModelType.EVENT_GROUP, item: ModelType.EVENT, icon: "calendar", list: "showEvents", source: "showEventSource", template: "eventTemplate" },
    Sequence: { group: ModelType.SEQUENCE_GROUP, item: ModelType.SEQUENCE, icon: "list-ordered", list: "showSequences", source: "showSequenceSource", template: "sequenceTemplate" },
} as const;
type Kind = keyof typeof KINDS;

export class ObjectGroup extends Node {
    public contextValue: string;
    constructor(readonly kind: Kind, readonly parent: Node) {
        super(kind);
        this.contextValue = KINDS[kind].group;
        this.iconPath = new ThemeIcon(KINDS[kind].icon, new ThemeColor("terminal.ansiCyan"));
        this.init(parent);
    }

    public async getChildren(refresh = false): Promise<Node[]> {
        const known = this.getChildCache();
        if (known && !refresh) return known;
        try {
            const rows = await this.execute<{ name: string; info?: unknown }[]>(this.dialect![KINDS[this.kind].list](this.schema)!);
            const nodes = rows.length ? rows.map(({ name, info }) => new ObjectNode(this.kind, name, info == null ? "" : String(info), this)) : [new InfoNode(`This schema has no ${this.kind.toLowerCase()}s`)];
            this.setChildCache(nodes);
            return nodes;
        } catch (error) { return [new InfoNode(error)]; }
    }

    public createTemplate() { QueryUnit.showSQLTextDocument(this, this.dialect![KINDS[this.kind].template](), `create-${this.kind.toLowerCase()}-template.sql`); }
}

export class ObjectNode extends Node {
    public contextValue: string;
    constructor(readonly kind: Kind, name: string, info: string, readonly parent: Node) {
        super(name);
        this.contextValue = KINDS[kind].item;
        this.description = info;
        this.iconPath = new ThemeIcon(KINDS[kind].icon);
        this.init(parent);
        this.command = { command: "corvusDB.object.show", title: "Show Source", arguments: [this] };
    }

    private get path() { return `${this.wrap(this.schema)}.${this.wrap(this.label)}`; }
    public async source(): Promise<string> {
        const [row] = await this.execute<any[]>(this.dialect![KINDS[this.kind].source](this.schema, this.label)!);
        return `DROP ${this.kind.toUpperCase()} IF EXISTS ${this.path};\n${row[`Create ${this.kind}`]};`;
    }
    public async showSource() { QueryUnit.showSQLTextDocument(this, await this.source()); }

    public drop() {
        const what = `${this.kind.toLowerCase()} ${this.label}`;
        Util.confirm(`Are you sure you want to drop ${what} ?`, async () => {
            await this.runSql(`DROP ${this.kind.toUpperCase()} ${this.path}`);
            this.parent.setChildCache(null!);
            DbTreeDataProvider.refresh(this.parent);
            window.showInformationMessage(`Dropped ${what}.`);
        });
    }
}
