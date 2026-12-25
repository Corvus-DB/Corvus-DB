import { createAction, type Middleware } from "@reduxjs/toolkit";

/**
 * The bridge to the extension. Its messages arrive in the store as
 * `host/<page>/<type>` actions, and the `toHost` action posts one back.
 */
interface VsCodeApi { postMessage(message: unknown): void }
declare function acquireVsCodeApi(): VsCodeApi;

export interface HostMessage { type: string; content?: unknown; tab?: string }

/** Declares a message the extension sends to a page. Pages use the same names, like "error", for different things. */
export const hostEvent = <T = void>(page: string, type: string) => createAction<T>(`host/${page}/${type}`);

/** Declares a message for one tab of the results view. */
export const tabEvent = <T = void>(type: string) => createAction(`host/results/${type}`, (payload: T, tab: string) => ({ payload, meta: { tab } }));

export const toHost = createAction("toHost", (type: string, content?: unknown, tab?: string) => ({ payload: { type, content, tab } satisfies HostMessage }));

export const hostMiddleware = (): Middleware => {
    const vscode = acquireVsCodeApi();
    return () => next => action => {
        if (toHost.match(action)) vscode.postMessage(action.payload);
        return next(action);
    };
};

/** Which page to show. Also sent when the page has to start over, for another table or key. */
export const routed = createAction<string>("host/route");
