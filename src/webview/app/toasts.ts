import { createSlice, nanoid, type PayloadAction } from "@reduxjs/toolkit";

export interface Toast { id: string; kind: "success" | "error" | "info"; text: string }

/** Short messages in the corner. */
export const toastsSlice = createSlice({
    name: "toasts",
    initialState: [] as Toast[],
    reducers: {
        toast: {
            reducer: (state, { payload }: PayloadAction<Toast>) => { state.push(payload); },
            prepare: (text: string, kind: Toast["kind"] = "success") => ({ payload: { id: nanoid(), kind, text } }),
        },
        dismissed: (state, { payload }: PayloadAction<string>) => state.filter(({ id }) => id != payload),
    },
});

export const { toast, dismissed } = toastsSlice.actions;
