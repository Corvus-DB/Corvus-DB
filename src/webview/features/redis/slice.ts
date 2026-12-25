import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { hostEvent, routed, toHost } from "../../app/host";
import { startListening } from "../../app/listeners";
import type { AppThunk } from "../../app/store";
import { toast } from "../../app/toasts";

export interface HashEntry { key: string; value: string }
export type RedisKey = { name: string; ttl: number } & ({ type: "string"; content: string } | { type: "hash"; content: HashEntry[] } | { type: "list" | "set" | "zset"; content: string[] });
interface Line { kind: "command" | "reply" | "error"; text: string }

const detail = hostEvent<{ res: RedisKey }>("keyView", "detail"), changed = hostEvent("keyView", "refresh"), informed = hostEvent<string>("keyView", "msg");
const info = hostEvent<string>("redisStatus", "info");
const config = hostEvent<{ host: string; port: number }>("terminal", "config"), result = hostEvent<unknown>("terminal", "result"), failed = hostEvent<string>("terminal", "error"), keyFailed = hostEvent<string>("keyView", "error");

/** A reply as redis-cli would print it. */
export function replyText(reply: unknown, indent = ""): string {
    if (reply == null) return `${indent}(nil)`;
    if (typeof reply == "number") return `${indent}(integer) ${reply}`;
    if (Array.isArray(reply)) return reply.length ? reply.map((item, i) => Array.isArray(item) ? `${indent}${i + 1})\n${replyText(item, indent + "   ")}` : `${indent}${i + 1}) ${replyText(item)}`).join("\n") : `${indent}(empty)`;
    return indent + (typeof reply == "object" ? JSON.stringify(reply, null, 2) : String(reply));
}

export const redisSlice = createSlice({
    name: "redis",
    initialState: { key: null as RedisKey | null, info: {} as Record<string, string>, lines: [] as Line[], history: [] as string[] },
    reducers: {
        entered: (state, { payload }: PayloadAction<string>) => {
            state.lines.push({ kind: "command", text: payload });
            if (state.history.at(-1) != payload) state.history.push(payload);
        },
        cleared: state => { state.lines = []; },
    },
    extraReducers: builder => builder
        .addCase(routed, state => { Object.assign(state, { key: null, lines: [] }); })
        .addCase(detail, (state, { payload }) => { state.key = payload.res; })
        .addCase(info, (state, { payload }) => {
            state.info = Object.fromEntries(payload.split(/\r?\n/).filter(line => line && !line.startsWith("#")).map(line => { const at = line.indexOf(":"); return [line.slice(0, at), line.slice(at + 1)]; }));
        })
        .addCase(config, (state, { payload: { host, port } }) => { state.lines.push({ kind: "reply", text: `Connected to ${host}:${port}` }); })
        .addCase(result, (state, { payload }) => { state.lines.push({ kind: "reply", text: replyText(payload) }); })
        .addCase(failed, (state, { payload }) => { state.lines.push({ kind: "error", text: payload }); }),
});

export const { cleared } = redisSlice.actions;

export const execute = (command: string): AppThunk => dispatch => {
    if (!command) return;
    if (command == "clear") { dispatch(cleared()); return; }
    if (/^(exit|quit)$/i.test(command)) { dispatch(toHost("exit")); return; }
    dispatch(redisSlice.actions.entered(command));
    dispatch(toHost("exec", command));
};

startListening({ actionCreator: changed, effect: (_, { dispatch }) => { dispatch(toHost("refresh")); } });
startListening({ actionCreator: informed, effect: ({ payload }, { dispatch }) => { dispatch(toast(payload)); } });
startListening({ actionCreator: keyFailed, effect: ({ payload }, { dispatch }) => { dispatch(toast(payload, "error")); } });
