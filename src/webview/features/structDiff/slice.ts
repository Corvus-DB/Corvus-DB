import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { hostEvent, routed, toHost } from "../../app/host";
import { startListening } from "../../app/listeners";
import type { AppThunk } from "../../app/store";
import { toast } from "../../app/toasts";

export interface TreeEntry { uid: string; label: string; database?: string; schema?: string }
export interface Difference { type: "add" | "remove" | "change"; sql: string }
/** `connection` is the uid of a connection, `database` the label of one of its databases. */
export interface Side { connection: string; database: string }
/** `from` is the database that gets changed, `to` the one it has to match. */
type Sides = { from: Side; to: Side };

const loaded = hostEvent<{ nodes: TreeEntry[]; databaseList: Record<string, TreeEntry[]> }>("structDiff", "structDiffData");
const compared = hostEvent<{ sqlList: Difference[] }>("structDiff", "compareResult");
const synced = hostEvent("structDiff", "syncSuccess"), failed = hostEvent<string>("structDiff", "error");
const nowhere: Side = { connection: "", database: "" };

const initialState = {
    connections: null as TreeEntry[] | null, databases: {} as Record<string, TreeEntry[]>, sides: { from: nowhere, to: nowhere } as Sides,
    differences: null as Difference[] | null, busy: null as "compare" | "sync" | null,
};

export const structDiffSlice = createSlice({
    name: "structDiff",
    initialState,
    reducers: {
        sideChanged: (state, { payload: { side, value } }: PayloadAction<{ side: keyof Sides; value: Side }>) => { state.sides[side] = value; state.differences = null; },
        started: (state, { payload }: PayloadAction<"compare" | "sync">) => { state.busy = payload; },
    },
    extraReducers: builder => builder
        .addCase(routed, () => initialState)
        .addCase(loaded, (state, { payload: { nodes, databaseList } }) => { state.connections = nodes; state.databases = databaseList; })
        .addCase(compared, (state, { payload }) => { state.differences = payload.sqlList; state.busy = null; })
        .addCase(synced, state => { state.busy = null; })
        .addCase(failed, state => { state.busy = null; }),
});

export const { sideChanged } = structDiffSlice.actions;

const send = (type: "start" | "sync", sqlList?: Difference[]): AppThunk => (dispatch, getState) => {
    const { sides, databases } = getState().structDiff;
    const withNode = (side: Side) => ({ ...side, db: databases[side.connection]?.find(({ label }) => label == side.database) });
    const option = { from: withNode(sides.from), to: withNode(sides.to) };
    dispatch(structDiffSlice.actions.started(type == "start" ? "compare" : "sync"));
    dispatch(toHost(type, type == "start" ? option : { option, sqlList }));
};
export const compare = () => send("start");
export const sync = (differences: Difference[]) => send("sync", differences);

startListening({ actionCreator: synced, effect: (_, { dispatch }) => { dispatch(toast("The changes were applied")); dispatch(compare()); } });
startListening({ actionCreator: failed, effect: ({ payload }, { dispatch }) => { dispatch(toast(payload, "error")); } });
