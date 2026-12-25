import { once } from "events";
import { createReadStream, createWriteStream } from "fs";
import { rename, rm } from "fs/promises";
import { finished } from "stream/promises";
import { ProgressLocation, window } from "vscode";
import { Cancelled } from "@/service/guard";

/** What became of a restore. `reason` is why the first one failed. */
export interface Tally { done: number; skipped: number; failed: number; reason?: string }

/** Counts what is done. Throws when the user has cancelled, so call it between steps. */
export type Count = (more: number) => void;

export function track<T>(title: string, unit: string, task: (count: Count) => Promise<T>): Thenable<T> {
    return window.withProgress({ title, location: ProgressLocation.Notification, cancellable: true }, (progress, token) => {
        let total = 0;
        return task(more => {
            if (token.isCancellationRequested) throw new Cancelled();
            progress.report({ message: `${(total += more).toLocaleString()} ${unit}` });
        });
    });
}

/** Writes a file under another name first: what fails or is cancelled leaves nothing behind, and a file that is there as it was. */
export async function writeInSteps(path: string, write: (add: (chunk: string | Buffer) => Promise<void>) => Promise<void>) {
    const part = `${path}.part`, out = createWriteStream(part);
    let failure: Error | undefined;
    out.on("error", error => failure = error);
    try {
        await write(async chunk => {
            if (failure) throw failure;
            if (!out.write(chunk)) await once(out, "drain");
        });
        if (failure) throw failure;
        out.end();
        await finished(out);
        await rename(part, path);
    } catch (error) {
        out.destroy();
        await rm(part, { force: true });
        throw error;
    }
}

/** The lines of a file. Not with readline, that also breaks at U+2028, which json leaves as it is. */
export async function* linesOf(path: string): AsyncGenerator<string> {
    let rest = "";
    for await (const chunk of createReadStream(path, { encoding: "utf8", highWaterMark: 1 << 20 })) {
        const lines = (rest + chunk).split("\n");
        rest = lines.pop()!;
        yield* lines;
    }
    if (rest) yield rest;
}

const { rawJSON } = JSON as any;
/** JSON.parse for what is written again: a number that javascript would change stays as it is written. */
export const parseExact = (text: string): any => (JSON.parse as any)(text, (_key: string, value: unknown, context?: { source: string }) =>
    typeof value == "number" && String(value) !== context!.source ? rawJSON(context!.source) : value);

/** The first line of a dump of `kind`, which says what it is. */
export async function headOf(path: string, kind: string): Promise<any> {
    for await (const line of linesOf(path)) {
        try {
            const head = parseExact(line);
            if (head?.dump == kind) return head;
        } catch { /* some other file */ }
        break;
    }
    throw new Error(`${path} is not a dump of ${kind} made with this extension.`);
}
