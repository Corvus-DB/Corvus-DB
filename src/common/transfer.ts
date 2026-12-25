import { Readable, Transform, Writable } from "stream";
import { pipeline } from "stream/promises";
import * as vscode from "vscode";
import prettyBytes = require("pretty-bytes");

/** Copies a file with a notification that shows the progress and can cancel. Tells whether all of it arrived. */
export function transfer(title: string, size: number, from: Readable, to: Writable): Thenable<boolean> {
    return vscode.window.withProgress({ title, location: vscode.ProgressLocation.Notification, cancellable: true }, async (progress, token) => {
        const cancel = new AbortController();
        token.onCancellationRequested(() => cancel.abort());
        let copied = 0, shown = 0;
        const meter = new Transform({
            transform(chunk, _, next) {
                copied += chunk.length;
                const percent = Math.min(100, Math.floor(copied / size * 100));
                if (percent > shown) progress.report({ increment: percent - shown, message: `${prettyBytes(Math.max(0, size - copied))} left` });
                shown = Math.max(shown, percent);
                next(null, chunk);
            }
        });
        try {
            await pipeline(from, meter, to, { signal: cancel.signal });
            return true;
        } catch (error) {
            if (!cancel.signal.aborted) vscode.window.showErrorMessage(error.message);
            return false;
        }
    });
}
