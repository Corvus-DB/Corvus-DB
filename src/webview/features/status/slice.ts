import { createSlice } from "@reduxjs/toolkit";
import { sampleOf, type Counts, type Listing, type Sample, type ServerInfo } from "@/shared/status";
import { hostEvent, routed, toHost } from "../../app/host";

const info = hostEvent<ServerInfo>("status", "info"), failed = hostEvent<string>("status", "error");
const listings = { processList: hostEvent<Listing>("status", "processList"), variableList: hostEvent<Listing>("status", "variableList"), statusList: hostEvent<Listing>("status", "statusList") };
const dashboard = hostEvent<Counts>("status", "dashBoard");

const KEPT = 120;
const initialState = {
    server: null as ServerInfo | null, error: null as string | null,
    processList: null as Listing | null, variableList: null as Listing | null, statusList: null as Listing | null,
    samples: [] as Sample[],
    /** The server counts since it started; the charts show the difference between two polls. */
    before: null as Counts | null,
};

export const statusSlice = createSlice({
    name: "status",
    initialState,
    reducers: {},
    extraReducers: builder => builder
        .addCase(routed, () => initialState)
        .addCase(info, (state, { payload }) => { state.server = payload; })
        .addCase(failed, (state, { payload }) => { state.error = payload; })
        .addCase(toHost, state => { state.error = null; })
        .addCase(listings.processList, (state, { payload }) => { state.processList = payload; })
        .addCase(listings.variableList, (state, { payload }) => { state.variableList = payload; })
        .addCase(listings.statusList, (state, { payload }) => { state.statusList = payload; })
        .addCase(dashboard, (state, { payload }) => {
            if (state.before) state.samples = [...state.samples, sampleOf(state.before, payload, state.server?.charts ?? [])].slice(-KEPT);
            state.before = payload;
        }),
});
