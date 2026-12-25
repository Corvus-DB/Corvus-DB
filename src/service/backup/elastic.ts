import type { Node } from "@/model/interface/node";
import type { EsConnection } from "@/service/connect/esConnection";
import { ConnectionManager } from "@/service/connectionManager";
import { type Count, headOf, linesOf, parseExact, type Tally, writeInSteps } from "./files";

export const KIND = "elasticsearch";
const STEP = 1000, BYTES = 5 << 20, KEEP = "5m";
const at = (name: string) => `/${encodeURIComponent(name)}`;

export const withEs = <T>(node: Node, task: (es: EsConnection) => Promise<T>) => ConnectionManager.using(node, connection => task(connection as EsConnection));

/** What the server sets by itself, and what would stop the documents from being written. */
function portable({ settings, mappings }: any, stream: boolean) {
    const { uuid, creation_date, provided_name, version, resize, blocks, verified_before_close, history, ...index } = settings.index;
    if (stream) delete index.hidden;
    const { _data_stream_timestamp, ...fields } = mappings;
    return { settings: { index }, mappings: fields };
}

/** Settings, mappings and documents, one per line. */
export async function dumpIndex(node: Node, stream: boolean, path: string, count: Count) {
    let documents = 0;
    await withEs(node, es => writeInSteps(path, async add => {
        const line = (value: unknown) => JSON.stringify(value) + "\n";
        const found = Object.entries<any>(await es.request("GET", at(node.label))).sort(([one], [other]) => one < other ? -1 : 1).at(-1)![1]; // of a stream: the newest index
        await add(line({ dump: KIND, name: node.label, stream, ...portable(found, stream) }));
        let page = await es.request("POST", `${at(node.label)}/_search?scroll=${KEEP}`, JSON.stringify({ size: STEP, sort: ["_doc"], query: { match_all: {} } }));
        try {
            while (true) {
                if (page._shards?.failed) throw new Error(`${page._shards.failed} of ${page._shards.total} shards did not answer. Nothing was saved.`);
                const { hits } = page.hits;
                if (!hits.length) break;
                if (!hits[0]._source) throw new Error(`${node.label} does not keep its documents (_source is off).`);
                for (const { _id, _type, _routing, _source } of hits) await add(line({ _id, _type, _routing, _source }));
                documents += hits.length;
                count(hits.length);
                page = await es.request("POST", "/_search/scroll", JSON.stringify({ scroll: KEEP, scroll_id: page._scroll_id }));
            }
        } finally {
            await es.request("DELETE", "/_search/scroll", JSON.stringify({ scroll_id: page._scroll_id })).catch(() => { }); // it ends by itself too
        }
    }));
    return documents;
}

export const exists = (es: EsConnection, name: string) => es.request("GET", `${at(name)}/_settings`).then(() => true, error => { if (error.status == 404) return false; throw error; });

/** A stream needs a template that matches its name. When there is none, one with the name of the stream is made. */
export async function createStream(es: EsConnection, name: string, template: object = {}) {
    try {
        await es.request("PUT", `/_data_stream${at(name)}`);
    } catch (error) {
        if (!/template/i.test(error.message)) throw error;
        await es.request("PUT", `/_index_template${at(name)}?create=true`, JSON.stringify({ index_patterns: [name], data_stream: {}, priority: 500, template }));
        await es.request("PUT", `/_data_stream${at(name)}`);
    }
}

/** Documents that are there already are replaced, or in a stream left as they are. */
export async function restoreIndex(node: Node, name: string, path: string, count: Count): Promise<Tally> {
    const { stream, settings, mappings } = await headOf(path, KIND), tally: Tally = { done: 0, skipped: 0, failed: 0 };
    await withEs(node, async es => {
        if (!await exists(es, name)) stream ? await createStream(es, name, { settings, mappings }) : await es.request("PUT", at(name), JSON.stringify({ settings, mappings }));
        const { version } = await es.request("GET", "/"), typed = version.distribution != "opensearch" && parseInt(version.number) < 7;
        let body: string[] = [], size = 0;
        const send = async () => {
            if (!body.length) return;
            const { items } = await es.request("POST", `${at(name)}/_bulk?filter_path=items.*.status,items.*.error`, body.join(""));
            for (const item of items) {
                const { status, error } = Object.values<any>(item)[0];
                if (status < 300) tally.done++;
                else if (status == 409) tally.skipped++;
                else { tally.failed++; tally.reason ??= [error?.reason, error?.caused_by?.reason].filter(Boolean).join(": "); }
            }
            const sent = items.length;
            body = []; size = 0;
            count(sent);
        };
        let first = true;
        for await (const line of linesOf(path)) {
            if (first) { first = false; continue; }
            if (!line.trim()) continue;
            const { _id, _type, _routing: routing, _source } = parseExact(line);
            const text = `${JSON.stringify({ [stream ? "create" : "index"]: { _id, routing, ...typed && { _type: _type ?? "_doc" } } })}\n${JSON.stringify(_source)}\n`;
            if (body.length && (body.length >= STEP || size + text.length > BYTES)) await send();
            body.push(text);
            size += text.length;
        }
        await send();
        await es.request("POST", `${at(name)}/_refresh`);
    });
    return tally;
}
