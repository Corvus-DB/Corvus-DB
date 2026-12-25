import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { Diagram, Places, Point } from "@/shared/diagram";
import { hostEvent, routed, toHost } from "../../app/host";
import type { AppThunk } from "../../app/store";

/** `moved` are the boxes the user has put somewhere. `only` is the table it was opened for. */
const shown = hostEvent<Diagram & { moved: Places; only?: string }>("diagram", "diagram"), failed = hostEvent<string>("diagram", "error");

/** With more tables than this only the keys are shown at first. */
const MANY = 40;

const initialState = { diagram: null as Diagram | null, error: null as string | null, loading: true, moved: {} as Places, keysOnly: false, /** Show this table and those it is linked to. */ only: null as string | null, chosen: null as string | null };

export const diagramSlice = createSlice({
    name: "diagram",
    initialState,
    reducers: {
        changed: (state, { payload }: PayloadAction<Partial<Pick<typeof initialState, "keysOnly" | "chosen" | "loading">>>) => { Object.assign(state, payload); },
        narrowed: (state, { payload }: PayloadAction<string | null>) => { Object.assign(state, { only: payload, chosen: payload ?? state.chosen }); },
        boxMoved: (state, { payload: { name, to } }: PayloadAction<{ name: string; to: Point }>) => { state.moved[name] = to; },
        arranged: state => { state.moved = {}; },
    },
    extraReducers: builder => builder
        .addCase(routed, () => initialState)
        .addCase(shown, (state, { payload: { moved, only = null, ...diagram } }) => {
            if (!state.diagram) Object.assign(state, { keysOnly: diagram.tables.length > MANY, only, chosen: only, moved });
            Object.assign(state, { diagram, error: null, loading: false });
        })
        .addCase(failed, (state, { payload }) => { Object.assign(state, { error: payload, loading: false }); }),
});

export const { changed, narrowed, boxMoved } = diagramSlice.actions;

/** Has the places remembered. Those of a part of the diagram are not kept. */
export const keepPlaces = (): AppThunk => (dispatch, getState) => {
    const { moved, only } = getState().diagram;
    if (!only) dispatch(toHost("moved", moved));
};
export const arrangeAgain = (): AppThunk => dispatch => {
    dispatch(diagramSlice.actions.arranged());
    dispatch(keepPlaces());
};
