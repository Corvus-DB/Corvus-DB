import type { Node } from "@/model/interface/node";
import { plain } from "./convert/lossless";
import { HttpResourceConnection } from "./httpConnection";
import { Resource, ResourceAction, ResourceContent } from "./resourceConnection";
import { QueryRows } from "./simpleConnection";

/** Labels and their values; a value shows its newest lines. */
export class LokiConnection extends HttpResourceConnection {
    constructor(node: Node) {
        super(node);
        if (node.options?.tenant) this.headers["X-Scope-OrgID"] = String(node.options.tenant);
    }

    protected open() { return this.json("/loki/api/v1/labels"); }

    async list([label]: string[]): Promise<Resource[]> {
        const since = `start=${(Date.now() - 30 * 86400_000) * 1e6}`;
        const { data = [] } = await this.json(label == null ? `/loki/api/v1/labels?${since}` : `/loki/api/v1/label/${encodeURIComponent(label)}/values?${since}`);
        return data.map((name: string) => label == null ? { name, folder: true, icon: "tag" } : { name, icon: "output" });
    }

    async read([label, value]: string[]): Promise<ResourceContent> { return { kind: "rows", ...await this.run(`{${label}=${JSON.stringify(value)}}`) }; }

    /** LogQL over the last `hours`, newest first. The end is sent too: a server clock running behind would hide the newest lines. */
    protected async run(query: string, hours = 24, limit = 1000): Promise<QueryRows> {
        const { data: { resultType, result } } = await this.json(`/loki/api/v1/query_range?${new URLSearchParams({ query, limit: `${limit}`, start: `${(Date.now() - hours * 3600_000) * 1e6}`, end: `${Date.now() + 60_000}000000`, direction: "backward" })}`);
        if (resultType == "streams") {
            const lines = result.flatMap(({ stream, values }) => values.map(([time, line]) => ({ time, line, labels: stream }))).sort((a, b) => a.time < b.time ? 1 : -1);
            return { rows: lines.map(line => ({ ...line, time: plain(new Date(+line.time.slice(0, -6))) })), fields: ["time", "line", "labels"] };
        }
        return { rows: result.flatMap(({ metric, values, value }) => (values ?? [value]).map(([time, value]) => ({ time: plain(new Date(time * 1000)), value, labels: metric }))), fields: ["time", "value", "labels"] };
    }

    actions([label, value]: string[]): ResourceAction[] {
        const selector = value == null ? `{${label ?? "job"}=~".+"}` : `{${label}=${JSON.stringify(value)}}`;
        const query: ResourceAction = {
            label: "Run LogQL query", icon: "play", inputs: [{ prompt: "LogQL", value: `${selector} |= ""` }, { prompt: "How many hours back?", value: "24" }],
            run: async (logql, hours) => ({ kind: "rows", ...await this.run(logql, +hours || 24) }),
        };
        const push: ResourceAction = {
            label: "Push line", icon: "send", inputs: [{ prompt: "Log line" }],
            run: async line => { await this.json("/loki/api/v1/push", { json: { streams: [{ stream: { [label]: value }, values: [[`${Date.now()}000000`, line]] }] } }); },
        };
        return value == null ? [query] : [query, push];
    }
}
