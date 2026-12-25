import { Node } from "@/model/interface/node";

export interface ConnectionConfig {
    global: { [key: string]: Node };
    workspace: { [key: string]: Node };
}

/** Also reads files from before 0.4.0, which kept `database` and `nosql` apart. Throws rather than dropping every connection. */
export function readConfig(text: string): ConnectionConfig {
    const config = JSON.parse(text);
    const parts = [config, config.database, config.nosql].filter(part => part?.global || part?.workspace);
    if (!parts.length) throw new Error("no connections");
    const all = (scope: keyof ConnectionConfig) => Object.assign({}, ...parts.map(part => part[scope]));
    return { global: all("global"), workspace: all("workspace") };
}
