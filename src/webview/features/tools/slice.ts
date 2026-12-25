import { createSlice } from "@reduxjs/toolkit";
import { hostEvent, routed, toHost } from "../../app/host";
import { startListening } from "../../app/listeners";
import type { AppThunk } from "../../app/store";
import { toast } from "../../app/toasts";

type Value = string | number | boolean;
export interface Setting { key: string; type: string; description?: string; options?: string[]; minimum?: number; maximum?: number; standard: Value; value: Value }
export interface SettingSection { title: string; settings: Setting[] }
export interface SavedConnection { id: string; name: string; type: string; host?: string; workspace: boolean }
export interface ImportPlan { file: string; added: string[]; replaced: string[]; removed: string[]; queries: number }
interface Hashes { source: string; hashes: Record<string, string> }

const settings = hostEvent<SettingSection[]>("tools", "settings"), connections = hostEvent<SavedConnection[]>("tools", "connections");
const importPlan = hostEvent<ImportPlan>("tools", "importPlan"), imported = hostEvent<number>("tools", "imported");
const hashes = hostEvent<Hashes>("tools", "hashes"), saved = hostEvent<string>("tools", "saved"), failed = hostEvent<string>("tools", "error");
const tinyKey = hostEvent<boolean>("tools", "tinyKey"), compressed = hostEvent<string | null>("tools", "compressed");

const initialState = {
    settings: [] as SettingSection[], connections: [] as SavedConnection[], plan: null as ImportPlan | null,
    hashes: null as Hashes | null, hasTinyKey: false, compressing: false, /** Base64 of the last image. */ compressed: null as string | null,
};

/** What the host answers. What a tool is working on stays in its component. */
export const toolsSlice = createSlice({
    name: "tools",
    initialState,
    reducers: {
        planClosed: state => { state.plan = null; },
        compressStarted: state => { state.compressing = true; state.compressed = null; },
        compressCleared: state => { state.compressed = null; },
    },
    extraReducers: builder => builder
        .addCase(routed, () => initialState)
        .addCase(settings, (state, { payload }) => { state.settings = payload; })
        .addCase(connections, (state, { payload }) => { state.connections = payload; })
        .addCase(importPlan, (state, { payload }) => { state.plan = payload; })
        .addCase(imported, state => { state.plan = null; })
        .addCase(hashes, (state, { payload }) => { state.hashes = payload; })
        .addCase(tinyKey, (state, { payload }) => { state.hasTinyKey = payload; })
        .addCase(compressed, (state, { payload }) => { state.compressing = false; state.compressed = payload; }),
});

export const { planClosed, compressCleared } = toolsSlice.actions;

export const copy = (text: string): AppThunk => dispatch => {
    dispatch(toHost("copy", text));
    dispatch(toast("Copied"));
};
export const saveText = (name: string, text: string) => toHost("save", { name, text });
/** Takes a data url, as a canvas gives it. */
export const saveImage = (name: string, url: string) => toHost("save", { name, base64: url.slice(url.indexOf(",") + 1) });
export const compress = (url: string): AppThunk => dispatch => {
    dispatch(toolsSlice.actions.compressStarted());
    dispatch(toHost("compress", url.slice(url.indexOf(",") + 1)));
};

startListening({ actionCreator: failed, effect: ({ payload }, { dispatch }) => { dispatch(toast(payload, "error")); } });
startListening({ actionCreator: saved, effect: ({ payload }, { dispatch }) => { dispatch(toast(`Saved to ${payload}`)); } });
startListening({
    actionCreator: imported,
    effect: ({ payload }, { dispatch }) => { dispatch(toast(`Connections imported${payload ? `, with ${payload} query ${payload == 1 ? "file" : "files"}` : ""}`)); },
});
