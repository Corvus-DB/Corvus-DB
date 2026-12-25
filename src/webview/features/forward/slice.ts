import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { hostEvent, routed, toHost } from "../../app/host";
import { startListening } from "../../app/listeners";
import type { AppThunk } from "../../app/store";

export interface Forward { id?: string; name?: string; localHost: string; localPort: number | null; remoteHost: string; remotePort: number | null; state?: boolean }

const configured = hostEvent<{ username: string; host: string; port?: number }>("forward", "config");
const listed = hostEvent<Forward[]>("forward", "forwardList");
const succeeded = hostEvent("forward", "success"), failed = hostEvent<string>("forward", "error");

const initialState = { server: null as { username: string; host: string; port?: number } | null, forwards: [] as Forward[], form: null as Forward | null, busy: false, error: null as string | null };

export const forwardSlice = createSlice({
    name: "forward",
    initialState,
    reducers: {
        formChanged: (state, { payload }: PayloadAction<Forward | null>) => { state.form = payload; },
        started: state => { state.busy = true; state.error = null; },
    },
    extraReducers: builder => builder
        .addCase(routed, () => initialState)
        .addCase(configured, (state, { payload: { username, host, port } }) => { state.server = { username, host, port }; })
        .addCase(listed, (state, { payload }) => { state.forwards = payload; state.busy = false; })
        .addCase(succeeded, state => { state.busy = false; state.form = null; })
        .addCase(failed, (state, { payload }) => { state.busy = false; state.error = payload; }),
});

export const { formChanged } = forwardSlice.actions;

export const act = (type: "start" | "stop" | "remove" | "update", content: unknown): AppThunk => dispatch => {
    dispatch(forwardSlice.actions.started());
    dispatch(toHost(type, content));
};

startListening({ actionCreator: succeeded, effect: (_, { dispatch }) => { dispatch(toHost("load")); } });
