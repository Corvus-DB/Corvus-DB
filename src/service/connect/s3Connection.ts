import {
    CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, DeleteObjectsCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, ListBucketsCommand,
    paginateListObjectsV2, PutObjectCommand, S3Client,
} from "@aws-sdk/client-s3";
import { createReadStream, createWriteStream } from "fs";
import { stat } from "fs/promises";
import { basename } from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import { env } from "vscode";
import type { Node } from "@/model/interface/node";
import { awsConfig } from "./awsConfig";
import { asFile, bytes, PREVIEW_LIMIT, Resource, ResourceAction, ResourceConnection, ResourceContent } from "./resourceConnection";

const LIMIT = 10_000;

/** Paths are the bucket and then the key, split after every slash. */
export class S3Connection extends ResourceConnection {
    private readonly client: S3Client;
    private readonly bucket?: string;

    constructor(node: Node) {
        super();
        const { bucket, endpoint, pathStyle } = node.options ?? {};
        this.bucket = bucket ? String(bucket) : undefined;
        this.client = new S3Client({
            ...awsConfig(node), forcePathStyle: !!pathStyle || !!endpoint,
            // other servers than amazon's do not know the newer checksums
            requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
        });
    }

    protected open(): Promise<unknown> { return this.bucket ? this.client.send(new HeadBucketCommand({ Bucket: this.bucket })) : this.client.send(new ListBucketsCommand({})); }

    async list([Bucket, ...rest]: string[]): Promise<Resource[]> {
        if (Bucket == null) {
            const names = this.bucket ? [this.bucket] : (await this.client.send(new ListBucketsCommand({}))).Buckets?.map(({ Name }) => Name) ?? [];
            return names.map(name => ({ name, folder: true, icon: "archive" }));
        }
        const Prefix = rest.join(""), folders: Resource[] = [], files: Resource[] = [];
        for await (const page of paginateListObjectsV2({ client: this.client }, { Bucket, Prefix, Delimiter: "/" })) {
            for (const { Prefix: key } of page.CommonPrefixes ?? []) folders.push({ name: key.slice(Prefix.length), folder: true });
            for (const { Key, Size, LastModified } of page.Contents ?? []) {
                if (Key != Prefix) files.push({ name: Key.slice(Prefix.length), icon: "file", description: bytes(Size), tooltip: `${Key}\n${LastModified?.toISOString()}` });
            }
            // ponytail: enough to look around, a search would be needed for more
            if (folders.length + files.length >= LIMIT) { files.push({ name: "\0more", label: `Only the first ${LIMIT} objects are shown`, icon: "info", folder: true }); break; }
        }
        return [...folders, ...files];
    }

    async read([Bucket, ...rest]: string[]): Promise<ResourceContent> {
        const Key = rest.join("");
        const { ContentLength } = await this.client.send(new HeadObjectCommand({ Bucket, Key }));
        if (ContentLength > PREVIEW_LIMIT) throw new Error(`The file is ${bytes(ContentLength)}, use Download instead.`);
        return asFile(Key, await (await this.client.send(new GetObjectCommand({ Bucket, Key }))).Body.transformToByteArray());
    }

    actions([Bucket, ...rest]: string[]): ResourceAction[] {
        const { client } = this, Key = rest.join("");
        if (Bucket == null) return this.bucket ? [] : [{ label: "Create bucket", icon: "add", inputs: [{ prompt: "Name of the bucket" }], run: async Bucket => { await client.send(new CreateBucketCommand({ Bucket })); } }];
        if (Key && !Key.endsWith("/")) return [
            {
                label: "Download", icon: "cloud-download", file: "save",
                run: async path => {
                    const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }));
                    await pipeline(Body as Readable, createWriteStream(path));
                    return `Saved ${path}`;
                },
            },
            {
                label: "Copy temporary link", icon: "link", inputs: [{ prompt: "For how many hours? Anybody who has the link can download the file until then. At most 168", value: "1" }],
                run: async hours => {
                    const expiresIn = Math.round(Number(hours) * 3600);
                    if (!(expiresIn > 0 && expiresIn <= 7 * 24 * 3600)) throw new Error("Enter a number of hours up to 168, which is a week.");
                    const { getSignedUrl } = await import("@aws-sdk/s3-request-presigner");
                    await env.clipboard.writeText(await getSignedUrl(client, new GetObjectCommand({ Bucket, Key }), { expiresIn }));
                    return `The link is in the clipboard. It works until ${new Date(Date.now() + expiresIn * 1000).toLocaleString()}, or until the credentials expire.`;
                },
            },
            { label: "Delete", icon: "trash", confirm: `Delete ${Key}?`, run: async () => { await client.send(new DeleteObjectCommand({ Bucket, Key })); } },
        ];
        return [
            { label: "Upload file", icon: "cloud-upload", file: "open", run: async path => { await client.send(new PutObjectCommand({ Bucket, Key: Key + basename(path), Body: createReadStream(path), ContentLength: (await stat(path)).size })); } },
            { label: "New folder", icon: "new-folder", inputs: [{ prompt: "Name of the folder" }], run: async name => { await client.send(new PutObjectCommand({ Bucket, Key: `${Key}${name.replace(/\/+$/, "")}/`, Body: "" })); } },
            Key ? {
                label: "Delete folder", icon: "trash", confirm: `Delete ${Key} and everything in it?`,
                run: async () => {
                    for await (const { Contents } of paginateListObjectsV2({ client }, { Bucket, Prefix: Key })) {
                        if (!Contents?.length) continue;
                        const { Errors } = await client.send(new DeleteObjectsCommand({ Bucket, Delete: { Quiet: true, Objects: Contents.map(({ Key }) => ({ Key })) } }));
                        if (Errors?.length) throw new Error(Errors[0].Message);
                    }
                },
            } : { label: "Delete bucket", icon: "trash", confirm: `Delete the bucket ${Bucket}? It has to be empty.`, run: async () => { await client.send(new DeleteBucketCommand({ Bucket })); } },
        ];
    }

    protected close() { this.client.destroy(); }
}
