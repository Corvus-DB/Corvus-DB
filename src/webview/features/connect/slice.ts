import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import { newConnection, serverOf, SSH_FIELDS, SSL_FIELDS, DatabaseType, type ConnectionOption, type Field } from "@/shared/servers";
import { hostEvent, routed, toHost } from "../../app/host";
import type { AppThunk } from "../../app/store";

type Outcome = { kind: "success" | "error"; text: string };

/** Values are addressed by the path in their field: "ssh.port". */
export const valueAt = (option: ConnectionOption, path: string): unknown => path.split(".").reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], option);

function assign(option: ConnectionOption, path: string, value: unknown) {
    const keys = path.split("."), last = keys.pop()!;
    const parent = keys.reduce<Record<string, unknown>>((owner, key) => (owner[key] ??= {}) as Record<string, unknown>, option as Record<string, unknown>);
    parent[last] = value;
}

/** The fields of a connection that are in use now, with what is missing. */
export function sectionsOf(option: ConnectionOption) {
    const { fields, ssh, ssl } = serverOf(option.dbType);
    const shown = (list: readonly Field[]) => list.filter(field => field.visible?.(option) ?? true);
    return { fields: shown(fields), ssh: ssh && option.usingSSH ? shown(SSH_FIELDS) : [], ssl: ssl && option.useSSL ? shown(SSL_FIELDS) : [] };
}
export const missingFields = (option: ConnectionOption) => Object.values(sectionsOf(option)).flat()
    .filter(({ key, required }) => required && [null, undefined, ""].includes(valueAt(option, key) as string)).map(({ key }) => key);

const edit = hostEvent<ConnectionOption>("connect", "edit");
const chosen = hostEvent<{ event: string; path: string }>("connect", "choose");
const succeeded = hostEvent<{ message: string; key?: string; test?: boolean }>("connect", "success");
const failed = hostEvent<string>("connect", "error");
const groups = hostEvent<{ all: string[]; group?: string }>("connect", "groups");
const sqliteState = hostEvent<boolean>("connect", "sqliteState");

const initialState = {
    option: newConnection(DatabaseType.MYSQL),
    /** An existing connection keeps its kind. */
    editing: false,
    busy: null as "save" | "test" | null,
    outcome: null as Outcome | null,
    /** Set once the user tried to save, to point out what is missing. */
    checked: false,
    sqliteInstalled: true,
    groups: [] as string[],
};

export const connectSlice = createSlice({
    name: "connect",
    initialState,
    reducers: {
        serverPicked: (state, { payload }: PayloadAction<DatabaseType>) => {
            const { name, global, environment, readOnly, group } = state.option;
            state.option = { ...newConnection(payload), name, global, environment, readOnly, group };
            state.outcome = null;
            state.checked = false;
        },
        fieldChanged: (state, { payload: { key, value } }: PayloadAction<{ key: string; value: string | number | boolean | null }>) => { assign(state.option, key, value); },
        submitted: (state, { payload }: PayloadAction<"save" | "test" | null>) => {
            state.checked = true;
            state.busy = payload;
            state.outcome = null;
        },
    },
    extraReducers: builder => builder
        .addCase(routed, state => ({ ...initialState, sqliteInstalled: state.sqliteInstalled }))
        .addCase(groups, (state, { payload: { all, group } }) => { state.groups = all; if (group) state.option.group = group; })
        .addCase(edit, (state, { payload }) => {
            const empty = newConnection(payload.dbType);
            state.option = { ...empty, ...payload, ssh: { ...empty.ssh, ...payload.ssh }, options: { ...empty.options, ...payload.options } };
            state.editing = true;
        })
        .addCase(chosen, (state, { payload }) => { assign(state.option, payload.event, payload.path); })
        .addCase(succeeded, (state, { payload: { message, key, test } }) => {
            state.busy = null;
            state.outcome = { kind: "success", text: message };
            if (test) return;
            Object.assign(state.option, { key, isGlobal: state.option.global });
            state.editing = true;
        })
        .addCase(failed, (state, { payload }) => {
            state.busy = null;
            state.outcome = { kind: "error", text: typeof payload == "string" ? payload : JSON.stringify(payload) };
        })
        .addCase(sqliteState, (state, { payload }) => { state.sqliteInstalled = payload; }),
});

export const { serverPicked, fieldChanged } = connectSlice.actions;

export const submit = (mode: "save" | "test"): AppThunk => (dispatch, getState) => {
    const { option } = getState().connect;
    const complete = !missingFields(option).length;
    dispatch(connectSlice.actions.submitted(complete ? mode : null));
    if (complete) dispatch(toHost("connecting", { connectionOption: option, test: mode == "test" }));
};
