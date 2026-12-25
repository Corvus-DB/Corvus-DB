import { createListenerMiddleware, type TypedStartListening } from "@reduxjs/toolkit";
import type { AppDispatch, RootState } from "./store";

/** Side effects: what has to happen after an action, next to the slice it belongs to. */
export const listeners = createListenerMiddleware();
export const startListening = listeners.startListening as TypedStartListening<RootState, AppDispatch>;
