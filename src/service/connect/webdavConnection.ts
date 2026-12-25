import { createReadStream, createWriteStream } from "fs";
import { basename } from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { AuthType, createClient, FileStat, WebDAVClient } from "webdav";
import type { Node } from "@/model/interface/node";
import { asFile, bytes, PREVIEW_LIMIT, Resource, ResourceAction, ResourceConnection, ResourceContent } from "./resourceConnection";

/** Folder names end with a slash, so the path joined is the path on the server. */
export class WebDavConnection extends ResourceConnection {
    private readonly client: WebDAVClient;

    constructor(node: Node) {
        super();
        const { user: username, password } = node;
        this.client = createClient(String(node.options?.url), username ? { username, password: password ?? "", authType: AuthType.Auto } : { authType: AuthType.None });
    }

    protected open() { return this.client.getDirectoryContents("/"); }

    async list(path: string[]): Promise<Resource[]> {
        const items = await this.client.getDirectoryContents(`/${path.join("")}`) as FileStat[];
        return items.sort((a, b) => a.type.localeCompare(b.type) || a.basename.localeCompare(b.basename)).map(({ basename, type, size, lastmod }) =>
            type == "directory" ? { name: `${basename}/`, folder: true } : { name: basename, icon: "file", description: bytes(size), tooltip: `${basename}\n${lastmod}` });
    }

    async read(path: string[]): Promise<ResourceContent> {
        const file = `/${path.join("")}`, { size } = await this.client.stat(file) as FileStat;
        if (size > PREVIEW_LIMIT) throw new Error(`The file is ${bytes(size)}, use Download instead.`);
        return asFile(file, new Uint8Array(await this.client.getFileContents(file) as ArrayBuffer));
    }

    actions(path: string[]): ResourceAction[] {
        const { client } = this, here = `/${path.join("")}`;
        const remove: ResourceAction = { label: "Delete", icon: "trash", confirm: here.endsWith("/") ? `Delete ${here} and everything in it?` : `Delete ${here}?`, run: async () => { await client.deleteFile(here); } };
        if (!here.endsWith("/")) return [
            { label: "Download", icon: "cloud-download", file: "save", run: async path => { await pipeline(client.createReadStream(here) as Readable, createWriteStream(path)); return `Saved ${path}`; } },
            { label: "Rename", icon: "edit", inputs: [{ prompt: "New path", value: here }], run: async to => { await client.moveFile(here, to); } },
            remove,
        ];
        return [
            { label: "Upload file", icon: "cloud-upload", file: "open", run: async path => { await client.putFileContents(here + basename(path), createReadStream(path)); } },
            { label: "New folder", icon: "new-folder", inputs: [{ prompt: "Name of the folder" }], run: async name => { await client.createDirectory(here + name); } },
            ...path.length ? [remove] : [],
        ];
    }
}
