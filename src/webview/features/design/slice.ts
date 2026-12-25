import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { Abilities, Definition } from "@/shared/definition";
import { countChanges } from "@/shared/definition";
import { hostEvent, routed, toHost } from "../../app/host";
import { startListening } from "../../app/listeners";
import type { AppThunk } from "../../app/store";
import { toast } from "../../app/toasts";

export interface DesignData {
    definition: Definition; ddl: string; dbType: string; types: string[]; abilities: Abilities; tables: string[];
    /** Why nothing can be changed. */
    locked?: string;
    place: string; environment?: string; label?: string;
}
interface State {
    data: DesignData | null; draft: Definition | null;
    past: Definition[]; future: Definition[]; /** The field that is being typed in: that is one step to undo. */ field?: string;
    /** The statements to confirm. */
    review: string[] | null; problem: string | null; busy: boolean;
    /** The columns of the tables that foreign keys refer to. */
    columns: Record<string, { names: string[]; keys: string[] }>;
    /** A table of the last time VS Code was open, which is not read before somebody wants it. */
    asleep: string | null;
}

const on = <T = void>(type: string) => hostEvent<T>("design", type);
const loaded = on<DesignData>("design-data"), reviewed = on<{ statements: string[] }>("review"), problem = on<string>("problem"), failed = on<string>("failed"), applied = on("applied"), error = on<string>("error"),
    columns = on<{ table: string; names: string[]; keys: string[] }>("columns"), asleep = on<string>("asleep");
const initialState: State = { data: null, draft: null, past: [], future: [], review: null, problem: null, busy: false, columns: {}, asleep: null };
/** What a foreign key refers to, by the name the host knows it by. */
export const targetOf = ({ schema, table }: { schema?: string; table: string }) => schema ? `${schema}.${table}` : table;

export const designSlice = createSlice({
    name: "design",
    initialState,
    reducers: {
        changed: (state, { payload: { draft, field } }: PayloadAction<{ draft: Definition; field?: string }>) => {
            if (!field || field != state.field) state.past.push(state.draft!);
            Object.assign(state, { draft, field, future: [], problem: null });
        },
        stepped: (state, { payload: undo }: PayloadAction<boolean>) => {
            const [from, to] = undo ? [state.past, state.future] : [state.future, state.past], draft = from.pop();
            if (draft) { to.push(state.draft!); Object.assign(state, { draft, field: undefined, problem: null }); }
        },
        discarded: state => Object.assign(state, { draft: state.data!.definition, past: [], future: [], problem: null }),
        started: state => { state.busy = true; state.problem = null; },
        reviewClosed: state => { state.review = null; state.problem = null; },
    },
    extraReducers: builder => builder
        .addCase(routed, () => initialState)
        .addCase(loaded, (_, { payload }) => ({ ...initialState, data: payload, draft: payload.definition }))
        .addCase(asleep, (state, { payload }) => { state.asleep = payload; })
        .addCase(reviewed, (state, { payload }) => { state.busy = false; state.review = payload.statements; })
        .addCase(problem, (state, { payload }) => { state.busy = false; state.problem = payload; })
        .addCase(failed, (state, { payload }) => { state.busy = false; state.problem = payload; })
        .addCase(error, (state, { payload }) => { state.busy = false; state.problem = payload; })
        .addCase(columns, (state, { payload: { table, names, keys } }) => {
            state.columns[table] = { names, keys };
            for (const key of state.draft?.keys ?? []) { // a new one nearly always refers to the key
                const old = state.data!.definition.keys.find(({ was }) => was != null && was == key.was);
                if (targetOf(key) == table && !key.toColumns.length && !(old && targetOf(old) == table)) key.toColumns = keys;
            }
        }),
});
export const { changed, stepped, discarded, reviewClosed } = designSlice.actions;

const send = (type: string): AppThunk => (dispatch, getState) => {
    const { draft } = getState().design;
    dispatch(designSlice.actions.started());
    dispatch(toHost(type, type == "review" ? draft : undefined));
};
export const review = (): AppThunk => (dispatch, getState) => {
    const { data, draft, busy } = getState().design;
    if (data && draft && !data.locked && !busy && countChanges(data.definition, draft)) dispatch(send("review"));
};
export const apply = () => send("apply");
export const refresh = () => send("refresh");

startListening({ actionCreator: applied, effect: (_, { dispatch }) => { dispatch(toast("Table changed")); } });
