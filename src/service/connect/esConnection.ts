import axios, { AxiosRequestConfig } from "axios";
import { Node } from "@/model/interface/node";
import { parseExact } from "@/service/backup/files";
import { IConnection, queryCallback } from "./connection";

/** By itself axios makes one json text of a body with several lines, which _bulk needs. */
const asWritten = (body: unknown) => body;

export class EsConnection extends IConnection {

    private url: string;
    private conneted: boolean;
    constructor(private opt: Node) {
        super()
        this.url = opt.esUrl || opt.host
        if (!this.url.match(/^(http|https):/)) {
            this.url = `${opt.scheme || "http"}://${this.url}`;
        }
    }

    query(sql: string, callback?: queryCallback): void;
    query(sql: string, values: any, callback?: queryCallback): void;
    query(sql: any, values?: any, callback?: any) {
        if (!callback && values instanceof Function) {
            callback = values;
        }
        const splitIndex = sql.indexOf('\n')
        let [type, path] = (splitIndex == -1 ? sql : sql.substring(0, splitIndex)).split(' ')
        if (path?.charAt(0) != "/") {
            path = "/" + path
        }
        const body = splitIndex == -1 ? undefined : sql.substring(splitIndex + 1) + "\n"

        let config: AxiosRequestConfig = {
            method: type,
            url: `${this.url}${path}`,
            headers: {
                'Content-Type': 'application/json',
            },
            timeout: this.opt.connectTimeout || 2000,
            responseType: 'json',
            data: body,
            transformRequest: asWritten,
        };

        this.bindAuth(config);

        axios(config).then(async ({ data }) => {
            if (values == "dontParse") {
                callback(null, data)
                return;
            }
            if (data.count) {
                callback(null, [{ count: data.count }], [{ name: 'count', nullable: 'YES' }])
            } else if (data.items || data?.result == 'created' || data?.result == 'updated' || data?.result == 'deleted') {
                callback(null, { affectedRows: data.items ? data.items.length : 1 })
            } else if (data?.hits?.hits) {
                this.handleSearch(path, data, callback);
            } else {
                callback(null, data)
            }
        }).catch(err => {
            const reason = err?.response?.data?.error?.reason || err?.response?.data?.error;
            if (reason) {
                callback(new Error(reason))
                return;
            }
            callback(err)
        })
    }
    /** For what takes longer than a query. Numbers keep every digit when the answer is written as json again. */
    async request(method: "GET" | "PUT" | "POST" | "DELETE", path: string, body?: string, timeout = 300_000): Promise<any> {
        const config: AxiosRequestConfig = { method, url: `${this.url}${path}`, headers: { "Content-Type": "application/json" }, timeout, data: body, responseType: "text", transformResponse: text => text, transformRequest: asWritten };
        this.bindAuth(config);
        try {
            return parseExact((await axios(config)).data);
        } catch (error) {
            const { status, data } = error.response ?? {};
            let reason: any;
            try { reason = JSON.parse(data).error; } catch { /* no answer, or not from the server */ }
            throw Object.assign(new Error(reason?.reason ?? (typeof reason == "string" ? reason : error.message)), { status });
        }
    }

    bindAuth(config: AxiosRequestConfig) {
        if (this.opt.esAuth == 'account' && this.opt.user && this.opt.password) {
            config.auth = {
                username: this.opt.user,
                password: this.opt.password
            }
        } else if (this.opt.esAuth == 'token' && this.opt.esToken) {
            if (config.headers) {
                config.headers.Authorization = this.opt.esToken;
            } else {
                config.headers = {
                    Authorization: this.opt.esToken
                }
            }
        }
    }
    private async handleSearch(path: any, data: any, callback: any) {
        let fields = null;

        let rows = data.hits.hits.map((hit: any) => {
            if (!fields) {
                fields = [];
                for (const key in hit._source) {
                    fields.push({ name: key, type: 'text', nullable: 'YES' });
                }
            }
            let row = { _index: hit._index, _type: hit._type, _id: hit._id, _score: hit._score };
            for (const key in hit._source) {
                row[key] = hit._source[key];
                if (row[key] instanceof Object) {
                    row[key] = JSON.stringify(row[key]);
                }
            }
            if (hit.highlight) {
                for (const key in hit.highlight) {
                    row[key] = hit.highlight[key].map((hv: any) => (hv instanceof Object) ? JSON.stringify(hv) : hv).join(",")
                }
            }
            return row;
        });
        if (!fields) {
            const indexName = path.split('/')[1];
            const config: AxiosRequestConfig = {};
            this.bindAuth(config)
            const { data: indexes } = await axios.get(`${this.url}/${indexName}/_mapping`, config);
            const mappings = (Object.values(indexes)[0] as any)?.mappings ?? {};
            // before es7 there is a type in between
            const properties = mappings.properties ?? (Object.values(mappings)[0] as any)?.properties ?? {};
            fields = Object.keys(properties).map(name => ({ name, type: properties[name].type, nullable: 'YES' }));
        }
        fields.unshift({ name: "_id" }, { name: "_score" });
        callback(null, rows, fields, data.hits.total.value || data.hits.total);
    }

    connect(callback: (err: Error) => void): void {
        const config = {};
        this.bindAuth(config)
        axios.get(`${this.url}/_cluster/health`, config).then(res => {
            this.conneted = true;
            callback(null)
        }).catch(err => {
            callback(err)
        })

    }
    beginTransaction(callback: (err: Error) => void): void {
    }
    rollback(): void {
    }
    commit(): void {
    }
    end(): void {
    }
    isAlive(): boolean {
        return this.conneted;
    }

}