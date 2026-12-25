import { basename } from "path";
import { QueryRows, SimpleConnection } from "./simpleConnection";

/** One entry in the tree of a server that has no tables: a topic, key, container, file... */
export interface Resource {
    /** Unique within its parent, becomes the last part of the path. */
    name: string;
    label?: string;
    description?: string;
    tooltip?: string;
    /** Codicon id. */
    icon?: string;
    folder?: boolean;
}

export type ResourceContent =
    | { kind: "rows" } & QueryRows
    | { kind: "text", text: string, language?: string }
    /** Opened with whatever editor vscode has for the file name. */
    | { kind: "file", name: string, data: Uint8Array }
    /** A terminal that shows what comes in, until it is closed. */
    | { kind: "live", name: string, start(terminal: LiveTerminal): Promise<LiveSession> }
    /** A program of this computer, without a shell in between. */
    | { kind: "command", name: string, command: string, args: string[], cwd?: string, env?: Record<string, string> };

export interface LiveTerminal { write(text: string): void; /** Nothing more will come. */ ended(): void; columns: number; rows: number }
export interface LiveSession { input?(text: string): void; resize?(columns: number, rows: number): void; stop(): void }

export interface ResourceAction {
    label: string;
    icon?: string;
    /** Asked for with an input box first, passed to run. Cancelling one cancels the action. */
    inputs?: { prompt: string, value?: string, optional?: boolean }[];
    /** Ask before running. */
    confirm?: string;
    /** Let the user pick a local file first, or a place to save one. Its path is passed to run after the inputs. */
    file?: "open" | "save";
    /** May return a message to show, or content to open. */
    run(...inputs: string[]): Promise<string | ResourceContent | void>;
}

/** A server browsed as a tree of resources instead of tables. Paths are the names from the root down. */
export abstract class ResourceConnection extends SimpleConnection {
    abstract list(path: string[]): Promise<Resource[]>;
    /** What clicking a leaf shows. */
    read?(path: string[]): Promise<ResourceContent>;
    /** Context menu of the resource at the path, [] is the connection itself. */
    actions(path: string[]): ResourceAction[] { return []; }
    protected run(sql: string): Promise<QueryRows> { return Promise.reject(new Error("This server does not support queries.")); }
}

/** Bigger files are only downloaded, not opened. */
export const PREVIEW_LIMIT = 20 * 1024 * 1024;
export const asFile = (path: string, data: Uint8Array): ResourceContent => ({ kind: "file", name: basename(path), data });
export function bytes(size = 0): string {
    const unit = Math.min(4, Math.floor(Math.log2(size || 1) / 10));
    return `${+(size / 1024 ** unit).toFixed(1)} ${["B", "KB", "MB", "GB", "TB"][unit]}`;
}
