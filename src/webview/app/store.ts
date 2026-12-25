import { configureStore, type ThunkAction, type UnknownAction } from "@reduxjs/toolkit";
import { useDispatch, useSelector } from "react-redux";
import { connectSlice } from "../features/connect/slice";
import { designSlice } from "../features/design/slice";
import { diagramSlice } from "../features/diagram/slice";
import { forwardSlice } from "../features/forward/slice";
import { redisSlice } from "../features/redis/slice";
import { resultsSlice } from "../features/results/slice";
import { statusSlice } from "../features/status/slice";
import { structDiffSlice } from "../features/structDiff/slice";
import { toolsSlice } from "../features/tools/slice";
import { hostMiddleware, routed, type HostMessage } from "./host";
import { listeners } from "./listeners";
import { routeSlice } from "./route";
import { toastsSlice } from "./toasts";

export const store = configureStore({
    reducer: {
        route: routeSlice.reducer,
        toasts: toastsSlice.reducer,
        connect: connectSlice.reducer,
        results: resultsSlice.reducer,
        design: designSlice.reducer,
        structDiff: structDiffSlice.reducer,
        diagram: diagramSlice.reducer,
        forward: forwardSlice.reducer,
        status: statusSlice.reducer,
        redis: redisSlice.reducer,
        tools: toolsSlice.reducer,
    },
    middleware: defaults => defaults().prepend(listeners.middleware).concat(hostMiddleware()),
});

window.addEventListener("message", ({ data }: MessageEvent<HostMessage>) => {
    if (!data?.type) return;
    const type = routed.type == `host/${data.type}` ? routed.type : `host/${store.getState().route.page}/${data.type}`;
    store.dispatch({ type, payload: data.content, meta: { tab: data.tab } });
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
export type AppThunk = ThunkAction<void, RootState, unknown, UnknownAction>;
export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
