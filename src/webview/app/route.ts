import { createSlice } from "@reduxjs/toolkit";
import { routed } from "./host";

export const routeSlice = createSlice({
    name: "route",
    initialState: { page: null as string | null, visit: 0 },
    reducers: {},
    extraReducers: builder => builder.addCase(routed, (state, { payload }) => ({ page: payload, visit: state.visit + 1 })),
});
