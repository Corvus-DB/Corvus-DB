import { createSelector, createSlice, current, isAnyOf, type PayloadAction } from "@reduxjs/toolkit";
import type { PlanNode } from "@/shared/plan";
import type { Guard } from "@/shared/policy";
import { boolAs, inputOf, kindOf, yesOrNo, type ColumnDetails, type Kind } from "@/shared/cells";
import { DatabaseType } from "@/shared/servers";
import { coerceLike, deleteSql, insertSql, refineEs, refinesOnServer, refineSql, rowCheck, updateSql, type Filters, type Row, type Sort, type Target } from "@/shared/sql";
import { formatRows, parseDelimited, type Format } from "@/shared/text";
import { hostEvent, routed, tabEvent, toHost } from "../../app/host";
import { startListening } from "../../app/listeners";
import type { AppThunk, RootState } from "../../app/store";
import { toast } from "../../app/toasts";
import { cellText, visibleRows } from "./rows";

export type ColumnInfo = ColumnDetails;
export interface ResultSet {
    /** What ran last, with our limit. */
    sql: string; countSql?: string; costTime: number; rows: Row[]; fields: { name: string }[]; readonly: boolean;
    database?: string; table?: string; tableRef?: string; columns: ColumnInfo[]; keys: ColumnInfo[];
    /** There is no key: a row is found by the values it has. */
    byValues?: boolean;
}
/** `count` is higher than the number of statements when only the first ones are shown. */
export interface Review { title: string; statements: string[]; count: number; danger?: boolean; warning?: string; error?: string; send: { type: string; content: unknown } }
export interface Plan { nodes: PlanNode[]; raw: string; costTime: number }
interface ResultNotice { kind: "success" | "error" | "info"; text: string; sql?: string }
/** The settings under `corvusDB.result`. */
export interface Style {
    sqlBox: boolean; rowHeight: number; maxColumnWidth: number; align: "auto" | "left" | "center" | "right"; borders: "all" | "horizontal" | "vertical" | "none";
    striped: boolean; rowNumbers: boolean; types: boolean; comments: boolean; countRows: boolean; confirmChanges: boolean;
}
export type View = "grid" | "flipped" | "json";
/** A place in the grid: indexes of a visible row and column. */
export interface Position { row: number; column: number }
/** The selected cells. `to` is where the cursor is, `also` what was selected before with Ctrl or Cmd. */
export interface Range { from: Position; to: Position; also?: { from: Position; to: Position }[] }
export interface ImportFile { file: string; name: string; columns: string[]; count: number; sample: Row[] }

type Changes = Pick<ResultTab, "edits" | "added">;

export interface ResultTab {
    id: string; title: string; dbType: string;
    /** The name of its database. */
    place: string;
    /** How careful to be with it. */
    guard?: Guard;
    pinned: boolean;
    running: boolean; startedAt: number;
    /** The statement being run is ours: the same query with other filters. */
    refining: boolean;
    /** The query as the user wrote it. Filters and sort are applied on top. */
    base: string;
    /** What the sql box holds. */
    draft: string;
    /** The queries this tab has shown, and which of them the box holds. */
    past: string[]; at: number;
    result: ResultSet | null;
    /** How the server would run the query, instead of its rows. */
    plan: Plan | null;
    page: { number: number; size: number; total: number | null };
    search: string; filters: Filters; sort: Sort | null; hidden: string[]; widths: Record<string, number>;
    /** Column names in the order they were dragged to. */
    order: string[]; frozen: string[];
    /** Filter and sort the loaded rows only. */
    local: boolean;
    view: View;
    /** Seconds between automatic refreshes, 0 for none. */
    every: number;
    selected: number[]; expanded: number[]; cells: Range | null;
    /** New rows that are not saved: numbers after those of the loaded ones. Their values are in `edits`. */
    added: number[];
    /** Changed cells by row index. */
    edits: Record<number, Row>;
    /** Earlier states of those two, and the ones that were undone. */
    before: Changes[]; after: Changes[];
    /** What a column refers to, with the columns of the whole key. */
    foreignKeys: Record<string, { table: string; columns: string[] }>;
    importing: ImportFile | null;
    saving: boolean; exporting: boolean;
    /** What would change the data, to be confirmed first. */
    review: Review | null;
    /** How often something was saved: a form closes when it goes up. */
    saves: number;
    notice: ResultNotice | null;
}

interface Common { dbType: string; title?: string; place?: string; guard?: Guard; pinned?: boolean; quiet?: boolean; background?: boolean; base?: string }
type DataMessage = Common & {
    sql: string; costTime: number; data: Row[]; fields: { name: string }[]; total?: number | string; pageSize?: number; readonly?: boolean; flipped?: boolean; page?: number; foreignKeys?: ResultTab["foreignKeys"];
    database?: string; table?: string; tableRef?: string; columnList?: ColumnInfo[]; primaryKeyList?: ColumnInfo[]; byValues?: boolean;
};
type DoneMessage = Common & { sql: string; costTime: number; affectedRows?: number };

const run = tabEvent<Common & { sql: string; inBox?: boolean }>("RUN");
const data = tabEvent<DataMessage>("DATA");
const nextPage = tabEvent<{ sql: string; rows: Row[]; page: number; size: number; costTime: number }>("NEXT_PAGE");
const count = tabEvent<{ total: number; sql: string }>("COUNT"), reviewed = tabEvent<Review>("REVIEW");
const dml = tabEvent<DoneMessage>("DML"), ddl = tabEvent<DoneMessage>("DDL"), block = tabEvent<DoneMessage>("MESSAGE_BLOCK");
const failed = tabEvent<Partial<Common> & { message: string; sql?: string }>("ERROR");
const message = tabEvent<Common & { message: string; success: boolean }>("MESSAGE");
const planned = tabEvent<Common & Plan>("PLAN");
const mutated = tabEvent<{ count: number; imported?: boolean }>("MUTATED"), mutateFailed = tabEvent<{ message: string }>("MUTATE_FAILED");
const exported = tabEvent("EXPORTED"), stopped = tabEvent("STOPPED");
const restored = tabEvent<Common & { sql: string }>("RESTORED"), moved = tabEvent<ResultTab>("TAB"), database = tabEvent<{ place: string; guard: Guard }>("DATABASE");
const cellChanged = tabEvent<{ row: number; column: string; value: unknown }>("CELL"), related = tabEvent<ResultTab["foreignKeys"]>("FOREIGN_KEYS"), fileRead = tabEvent<ImportFile>("IMPORT_FILE"), pasted = tabEvent<string>("PASTE");
const styled = hostEvent<Partial<Style>>("results", "STYLE"), undocked = hostEvent("results", "UNDOCKED"), flip = hostEvent("results", "FLIP");
/** By session, see Guard. `lost`: its connection is gone, and with it the changes. */
export type OpenTransactions = Record<string, { changes: number; lost?: boolean }>;
const transacted = hostEvent<{ open: OpenTransactions; rolledBack?: string }>("results", "TRANSACTIONS");
const STYLE: Style = { sqlBox: true, rowHeight: 26, maxColumnWidth: 340, align: "auto", borders: "all", striped: true, rowNumbers: true, types: true, comments: false, countRows: true, confirmChanges: true };

const initialState = { tabs: [] as ResultTab[], active: null as string | null, style: STYLE, transactions: {} as OpenTransactions, /** This page is an editor that holds one tab. */ undocked: false };
type State = typeof initialState;
type Edit = { row: number; column: string; value: unknown };

const find = (state: State, id: string) => state.tabs.find(tab => tab.id == id);

/** What belongs to the rows, and goes with them. */
const clean = () => ({ selected: [], expanded: [], cells: null, added: [], edits: {}, before: [], after: [] });

/** Call it before unsaved changes are changed: that can be undone. */
function remember(tab: ResultTab) {
    tab.before = [...tab.before, current(tab)].slice(-100).map(({ edits, added }) => ({ edits, added }));
    tab.after = [];
}

function open(state: State, id: string, { dbType, title, place, guard, pinned, background, base }: Partial<Common>): ResultTab {
    let tab = find(state, id);
    if (!tab) {
        state.tabs.push({
            id, title: "Query", dbType: "", place: "", pinned: false, running: false, startedAt: 0, refining: false, base: "", draft: "", past: [], at: -1, result: null, plan: null, page: { number: 1, size: 100, total: null },
            search: "", filters: {}, sort: null, hidden: [], widths: {}, order: [], frozen: [], local: false, view: "grid", every: 0, ...clean(), foreignKeys: {}, importing: null, saving: false, exporting: false, review: null, saves: 0, notice: null,
        });
        tab = state.tabs.at(-1)!;
    }
    if (dbType) tab.dbType = dbType;
    if (title) tab.title = title;
    if (place) tab.place = place;
    if (guard) tab.guard = guard;
    if (pinned != null) tab.pinned = pinned;
    if (base && !tab.base) Object.assign(tab, { base, draft: base, past: [base], at: 0 });
    if (!tab.refining && !background) state.active = id;
    return tab;
}

export const resultsSlice = createSlice({
    name: "results",
    initialState,
    reducers: {
        tabSelected: (state, { payload }: PayloadAction<string>) => { state.active = payload; },
        tabClosed: (state, { payload }: PayloadAction<string>) => {
            const index = state.tabs.findIndex(({ id }) => id == payload);
            state.tabs.splice(index, 1);
            if (state.active == payload) state.active = (state.tabs[index] ?? state.tabs.at(-1))?.id ?? null;
        },
        /** Changes to how a tab looks. */
        tabChanged: (state, { payload: { id, ...changes } }: PayloadAction<{ id: string } & Partial<Pick<ResultTab, "search" | "draft" | "hidden" | "notice" | "selected" | "saving" | "exporting" | "running" | "pinned" | "view" | "every" | "local" | "frozen" | "order" | "expanded" | "cells" | "importing" | "review">>>) => {
            const tab = find(state, id);
            if (tab) Object.assign(tab, changes);
        },
        columnResized: (state, { payload: { id, column, width } }: PayloadAction<{ id: string; column: string; width: number }>) => { find(state, id)!.widths[column] = Math.max(50, width); },
        /** Moves a column to the place of another. */
        columnMoved: (state, { payload: { id, column, to, names } }: PayloadAction<{ id: string; column: string; to: string; names: string[] }>) => {
            const tab = find(state, id)!, order = names.filter(name => name != column);
            order.splice(names.indexOf(to), 0, column);
            tab.order = order;
            tab.frozen = tab.frozen.filter(name => name != column);
            if (tab.frozen.includes(to)) tab.frozen.splice(tab.frozen.indexOf(to), 0, column);
        },
        refined: (state, { payload: { id, filters, sort, local } }: PayloadAction<{ id: string; filters: Filters; sort: Sort | null; local: boolean }>) => {
            Object.assign(find(state, id)!, { filters, sort, selected: [], cells: null, ...local ? {} : { refining: true, running: true, startedAt: Date.now() } });
        },
        /** `again` when it goes on with the last change, such as a date of which more parts are picked: one step to undo. */
        cellsEdited: (state, { payload: { id, edits, again } }: PayloadAction<{ id: string; edits: Edit[]; again?: boolean }>) => {
            const tab = find(state, id)!;
            if (!again && edits.some(({ row, column, value }) => valueAt(tab, row, column) !== value)) remember(tab);
            for (const { row, column, value } of edits) {
                const changes = tab.edits[row] ??= {}, before = tab.result!.rows[row]?.[column];
                if (row < tab.result!.rows.length && (before === value || before != null && typeof value == "string" && cellText(before) === value)) delete changes[column]; // back to what it was
                else changes[column] = value;
                if (!Object.keys(changes).length && !tab.added.includes(row)) delete tab.edits[row];
            }
        },
        /** Puts new rows on top. */
        rowsAdded: (state, { payload: { id, rows } }: PayloadAction<{ id: string; rows: Row[] }>) => {
            const tab = find(state, id)!, first = Math.max(tab.result!.rows.length, ...tab.added.map(row => row + 1));
            remember(tab);
            rows.forEach((values, i) => { tab.added.push(first + i); tab.edits[first + i] = values; });
            Object.assign(tab, { view: "grid", cells: null, selected: [] });
        },
        rowsDropped: (state, { payload: { id, rows } }: PayloadAction<{ id: string; rows: number[] }>) => {
            const tab = find(state, id)!;
            remember(tab);
            tab.added = tab.added.filter(row => !rows.includes(row));
            for (const row of rows) delete tab.edits[row];
            Object.assign(tab, { cells: null, selected: [] });
        },
        editsDiscarded: (state, { payload }: PayloadAction<string>) => { const tab = find(state, payload)!; remember(tab); Object.assign(tab, { edits: {}, added: [], cells: null }); },
        /** Takes back the last change that is not saved, or does it again. */
        undone: (state, { payload: { id, redo } }: PayloadAction<{ id: string; redo?: boolean }>) => {
            const tab = find(state, id)!, [from, to] = redo ? [tab.after, tab.before] : [tab.before, tab.after], changes = from.pop();
            if (!changes) return;
            const { edits, added } = current(tab);
            to.push({ edits, added });
            if (changes.added.length != added.length) Object.assign(tab, { cells: null, selected: [] }); // the rows are at other places
            Object.assign(tab, changes);
        },
        /** Takes the box to an older or newer query. */
        stepped: (state, { payload: { id, by } }: PayloadAction<{ id: string; by: number }>) => {
            const tab = find(state, id)!;
            if (tab.draft.trim() && tab.draft != tab.past[tab.at]) tab.at = tab.past.push(tab.draft) - 1; // to come back to
            tab.at = Math.max(0, Math.min(tab.past.length - 1, tab.at + by));
            tab.draft = tab.past[tab.at] ?? tab.draft;
        },
    },
    extraReducers: builder => builder
        .addCase(routed, () => initialState)
        .addCase(run, (state, { payload, meta }) => {
            const tab = open(state, meta.tab, payload);
            tab.running = true;
            tab.startedAt = Date.now();
            tab.notice = tab.review = null; // the next query may be for another server
            if (tab.refining) { if (!payload.quiet) tab.draft = payload.sql; return; }
            const text = payload.inBox && tab.draft.trim() ? tab.draft : payload.sql; // the box may hold more than what runs
            tab.draft = text;
            if (tab.past.at(-1) != text) tab.past = [...tab.past, text].slice(-50);
            tab.at = tab.past.length - 1;
            const same = tab.base == payload.sql;
            Object.assign(tab, { base: payload.sql, filters: {}, sort: null, search: "" }, !same && { hidden: [], widths: {}, order: [], frozen: [], view: "grid", every: 0 });
        })
        .addCase(data, (state, { payload, meta }) => {
            const tab = open(state, meta.tab, payload);
            const { sql, costTime, data: rows, fields, readonly = false, database, table, tableRef, columnList = [], primaryKeyList = [], total, pageSize, flipped, page = 1, foreignKeys = {}, byValues } = payload;
            if (!tab.base) Object.assign(tab, { base: sql, draft: sql });
            if (!payload.title) tab.title = "Query";
            const size = pageSize || rows.length;
            Object.assign(tab, {
                result: { sql, costTime, rows, fields, readonly, database, table, tableRef, columns: columnList, keys: primaryKeyList, byValues },
                page: { number: page, size, total: total != null ? Number(total) : readonly || page == 1 && rows.length < size ? rows.length : null },
                plan: null, running: false, refining: false, saving: false, ...clean(), ...payload.quiet && { cells: tab.cells }, foreignKeys, importing: null, notice: null, ...flipped && { view: "flipped" },
            });
        })
        .addCase(nextPage, (state, { payload: { sql, rows, page, size, costTime }, meta }) => {
            const tab = find(state, meta.tab);
            if (!tab?.result) return;
            Object.assign(tab.result, { sql, rows, costTime });
            Object.assign(tab.page, { number: page, size });
            Object.assign(tab, { running: false, ...clean() });
        })
        .addCase(count, (state, { payload, meta }) => { const tab = find(state, meta.tab); if (tab?.result) { tab.page.total = payload.total; tab.result.countSql = payload.sql; } })
        .addCase(failed, (state, { payload, meta }) => {
            const tab = open(state, meta.tab, payload);
            Object.assign(tab, { running: false, refining: false, saving: false, exporting: false, notice: { kind: "error", text: payload.message, sql: payload.sql } });
        })
        .addCase(planned, (state, { payload, meta }) => {
            const { nodes, raw, costTime } = payload;
            Object.assign(open(state, meta.tab, payload), { ...clean(), running: false, refining: false, every: 0, result: null, plan: { nodes, raw, costTime }, notice: null });
        })
        .addCase(message, (state, { payload, meta }) => {
            const tab = open(state, meta.tab, payload);
            tab.running = false;
            if (!tab.result) tab.notice = { kind: payload.success ? "success" : "error", text: payload.message };
        })
        .addCase(mutated, (state, { meta }) => { const tab = find(state, meta.tab); if (tab) Object.assign(tab, { ...clean(), saving: false, review: null, importing: null, saves: tab.saves + 1 }); })
        .addCase(reviewed, (state, { payload, meta }) => { const tab = find(state, meta.tab); if (tab) Object.assign(tab, { review: payload, saving: false }); })
        .addCase(mutateFailed, (state, { payload, meta }) => {
            const tab = find(state, meta.tab);
            if (tab) Object.assign(tab, { saving: false }, tab.review ? { review: { ...tab.review, error: payload.message } } : { importing: null, notice: { kind: "error", text: payload.message } });
        })
        .addCase(exported, (state, { meta }) => { const tab = find(state, meta.tab); if (tab) tab.exporting = false; })
        .addCase(stopped, (state, { meta }) => { const tab = find(state, meta.tab); if (tab) Object.assign(tab, { running: false, refining: false, every: 0, notice: { kind: "info", text: "Stopped" } }); })
        .addCase(restored, (state, { payload, meta }) => {
            const known = state.active, tab = open(state, meta.tab, payload);
            Object.assign(tab, { base: payload.sql, draft: payload.sql, past: [payload.sql], at: 0, notice: { kind: "info", text: "From the last time. Run the query to see its rows." } });
            state.active = known ?? tab.id;
        })
        .addCase(moved, (state, { payload }) => {
            state.tabs = [...state.tabs.filter(({ id }) => id != payload.id), payload];
            state.active = payload.id;
        })
        .addCase(database, (state, { payload, meta }) => {
            const tab = find(state, meta.tab);
            if (tab) Object.assign(tab, { ...clean(), ...payload, result: null, plan: null, running: false, title: "Query", notice: { kind: "info", text: `Now on ${payload.place}. Run the query to see its rows there.` } });
        })
        .addCase(cellChanged, (state, { payload, meta }) => { const tab = find(state, meta.tab); if (tab?.result) resultsSlice.caseReducers.cellsEdited(state, { type: "", payload: { id: tab.id, edits: [payload] } }); })
        .addCase(related, (state, { payload, meta }) => { const tab = find(state, meta.tab); if (tab) tab.foreignKeys = payload; })
        .addCase(fileRead, (state, { payload, meta }) => { const tab = find(state, meta.tab); if (tab) tab.importing = payload; })
        .addCase(styled, (state, { payload }) => { state.style = { ...STYLE, ...payload as Partial<Style> }; })
        .addCase(transacted, (state, { payload }) => { state.transactions = payload.open; })
        .addCase(flip, state => { const tab = find(state, state.active ?? ""); if (tab?.result) Object.assign(tab, { view: tab.view == "flipped" ? "grid" : "flipped", cells: null }); })
        .addCase(undocked, state => { state.undocked = true; })
        .addMatcher(isAnyOf(dml, ddl, block), (state, { payload, meta }) => {
            const tab = open(state, meta.tab, payload), { affectedRows: rows, costTime } = payload;
            const text = `${rows != null ? `${rows} ${rows == 1 ? "row" : "rows"} affected` : "Done"} in ${costTime} ms`;
            Object.assign(tab, { ...clean(), running: false, refining: false, every: 0, result: null, plan: null, title: "Query", notice: { kind: "success", text, sql: payload.sql } });
        }),
});

export const { tabSelected, tabChanged, columnResized, columnMoved, cellsEdited, rowsAdded, rowsDropped, editsDiscarded, undone, stepped } = resultsSlice.actions;

export const selectActiveTab = ({ results }: RootState) => find(results, results.active ?? "");

/** Filtering and sorting happens here, on the loaded rows, when the server cannot do it. */
export const isLocal = (tab: ResultTab) => tab.local || !!tab.result?.readonly || !refinesOnServer(tab.dbType);

const selectFound = createSelector(
    [(tab: ResultTab) => tab.result?.rows, tab => tab.search, tab => isLocal(tab) ? tab.filters : undefined, tab => isLocal(tab) ? tab.sort : undefined],
    (rows, search, filters, sort) => visibleRows(rows ?? [], search, filters, sort));
/** Indexes of the rows to show: new ones first, the latest on top. */
export const selectVisibleRows = createSelector([(tab: ResultTab) => tab.added, selectFound], (added, found) => added.length ? [...added.toReversed(), ...found] : found);

/** What a cell shows: its changed value, if there is one. */
export const valueAt = ({ edits, result }: ResultTab, row: number, name: string) => edits[row] && name in edits[row] ? edits[row][name] : result!.rows[row]?.[name];

/** The columns as they are shown: the frozen ones first. */
export const selectColumns = createSelector(
    [(tab: ResultTab) => tab.result?.fields, (tab: ResultTab) => tab.hidden, (tab: ResultTab) => tab.order, (tab: ResultTab) => tab.frozen],
    (fields = [], hidden, order, frozen): string[] => {
        const names = fields.map(({ name }) => name), known = order.filter(name => names.includes(name));
        const all = known.length ? [...known, ...names.filter(name => !known.includes(name))] : names;
        return [...frozen.filter(name => all.includes(name)), ...all.filter(name => !frozen.includes(name))].filter(name => !hidden.includes(name));
    });

const NO_COLUMNS: ColumnInfo[] = [];
/** What the columns hold and how they are filled in, by name. The columns of a join are not known. */
export const selectInputs = createSelector([(tab: ResultTab) => tab.result?.columns ?? NO_COLUMNS, (tab: ResultTab) => tab.dbType], (columns, dbType) => new Map(columns.map(column => [column.name, inputOf(column, dbType)])));
export const kindAt = (tab: ResultTab, row: number, name: string): Kind => kindOf(selectInputs(tab).get(name), valueAt(tab, row, name));
/** Why a cell cannot be set to a value, or not be changed at all. */
export function refusal(tab: ResultTab, row: number, name: string, value?: unknown): string | undefined {
    const input = selectInputs(tab).get(name);
    if (input?.filled == "always") return `${name} is computed by the server`;
    if (value === null) return input && !input.nullable ? `${name} cannot be NULL` : undefined;
    return kindAt(tab, row, name) == "bytes" && !tab.added.includes(row) ? "Files and other binary values can be downloaded, but not changed" : undefined;
}

export const isEditable = (tab: ResultTab) => !!(tab.result?.keys.length || tab.result?.byValues) && !tab.guard?.readOnly;
/** Rows can also be added to a table without a primary key. */
export const canInsert = (tab: ResultTab) => !!tab.result?.table && !tab.result.readonly && !!tab.result.columns.length && !tab.guard?.readOnly;
/** The table that a cell refers to, and the values that find its row. Nothing when a part of the key is empty or not in the result. */
export function relatedTo(tab: ResultTab, row: number, column: string): { table: string; values: unknown[] } | undefined {
    const key = tab.foreignKeys[column], values = key?.columns.map(name => valueAt(tab, row, name));
    return values?.every(value => value != null && value !== "") ? { table: key.table, values } : undefined;
}
export const openRelated = (tab: ResultTab, row: number, column: string) => toHost("related", { column, values: relatedTo(tab, row, column)!.values }, tab.id);
/** The open transaction the changes of a tab go into. */
export const selectTransaction = (tab: ResultTab) => ({ results }: RootState) => results.transactions[tab.guard?.session ?? ""];

const targetOf = ({ dbType, result }: ResultTab): Target =>
    ({ dbType, database: result!.database, table: result!.table!, tableRef: result!.tableRef, columns: result!.columns, primaryKeys: result!.keys, byValues: result!.byValues });

export const closeTab = (id: string): AppThunk => dispatch => {
    dispatch(resultsSlice.actions.tabClosed(id));
    dispatch(toHost("close", undefined, id));
};

export const pinTab = (id: string, pinned: boolean): AppThunk => dispatch => {
    dispatch(tabChanged({ id, pinned }));
    dispatch(toHost("pin", pinned, id));
};

/** Moves a tab to an editor of its own, or back. */
export const moveTab = (id: string): AppThunk => (dispatch, getState) => {
    const { results } = getState(), out = !results.undocked;
    dispatch(toHost(out ? "undock" : "dock", find(results, id), id));
    if (out) dispatch(resultsSlice.actions.tabClosed(id));
};

/** Runs the query again, with other filters or another order if given. */
export const refine = (id: string, changes: { filters?: Filters; sort?: Sort | null } = {}, quiet = false): AppThunk => (dispatch, getState) => {
    const tab = find(getState().results, id);
    if (!tab?.result) return;
    const { filters, sort } = { filters: tab.filters, sort: tab.sort, ...changes };
    const local = isLocal(tab), changed = "filters" in changes || "sort" in changes;
    dispatch(resultsSlice.actions.refined({ id, filters, sort, local: local && (changed || tab.result.readonly) }));
    if (local && (changed || tab.result.readonly)) return;
    const sql = local ? tab.base : tab.dbType == DatabaseType.ES ? refineEs(tab.base, filters, sort) : refineSql(tab.base, filters, sort, tab.result.columns, tab.dbType);
    dispatch(toHost("execute", { sql, quiet }, id));
};

/** What the timer does: the same page again, unless something is being changed. */
export const refreshQuietly = (id: string): AppThunk => (dispatch, getState) => {
    const tab = find(getState().results, id);
    if (!tab?.result || tab.running || tab.saving || tab.review || tab.added.length || Object.keys(tab.edits).length || tab.cells && (tab.cells.from != tab.cells.to || tab.cells.also)) return;
    dispatch(tab.page.number > 1 ? goToPage(id, tab.page.number) : refine(id, {}, true));
};

/** Runs what is in the sql box, or a part of it. */
export const runDraft = (id: string, part?: string): AppThunk => (dispatch, getState) => {
    const sql = (part ?? find(getState().results, id)?.draft)?.trim();
    if (sql) dispatch(toHost("execute", { sql, ask: true }, id));
};

/** Shows how the server would run what is in the box. */
export const explainDraft = (id: string, part?: string): AppThunk => (dispatch, getState) => {
    const sql = (part ?? find(getState().results, id)?.draft)?.trim();
    if (sql) dispatch(toHost("explain", sql, id));
};

export const goToPage = (id: string, page: number, size?: number): AppThunk => (dispatch, getState) => {
    const tab = find(getState().results, id)!;
    dispatch(tabChanged({ id, running: true, notice: null }));
    if (size) dispatch(toHost("pageSize", size, id));
    dispatch(toHost("page", { page, size: size ?? tab.page.size }, id));
};

/** Every change of data starts here: it shows the statements, and `executeReview` sends them. Without `confirmChanges` they go at once, and the host shows them when the connection is production. */
const mutate = (id: string, look: { title: (table: string) => string; danger?: boolean }, build: (tab: ResultTab, target: Target) => string[], /** The rows each statement is for, as they were. */ touches: (tab: ResultTab) => Row[][], savesEdits = false): AppThunk => (dispatch, getState) => {
    const { style } = getState().results, tab = find(getState().results, id)!, about = { title: look.title(tab.result!.table!), danger: look.danger };
    const lost = !savesEdits && Object.keys(tab.edits).length > 0;
    try {
        const target = targetOf(tab), statements = build(tab, target);
        if (!statements.length) return;
        const checks = target.byValues ? touches(tab).filter(rows => rows.length).map(rows => rowCheck(target, rows)) : [];
        const warning = [checks.length && "This table has no primary key, so rows are found by their old values. Nothing is changed when more rows than these have them.", lost && "The other changes in the table are not part of this, and are lost. Save them first to keep them."].filter(Boolean).join(" ");
        const content = { statements, checks }, review: Review = { ...about, statements, count: statements.length, send: { type: "mutate", content }, ...warning && { warning } };
        if (style.confirmChanges || lost) return void dispatch(tabChanged({ id, notice: null, review }));
        if (tab.saving) return;
        dispatch(tabChanged({ id, saving: true, notice: null }));
        dispatch(toHost("mutate", { ...content, unseen: review }, id));
    } catch (error) {
        dispatch(tabChanged({ id, review: { ...about, statements: [], count: 0, error: (error as Error).message, send: { type: "mutate", content: { statements: [] } } } }));
    }
};

export const executeReview = (id: string): AppThunk => (dispatch, getState) => {
    const { review, saving } = find(getState().results, id)!;
    if (!review?.count || saving) return;
    dispatch(tabChanged({ id, saving: true, notice: null, review: { ...review, error: undefined } }));
    dispatch(toHost(review.send.type, review.send.content, id));
};

/** Statements as one text that can be run as it is. */
export const scriptOf = (statements: readonly string[], dbType: string) => statements.map(sql => isDocument(dbType) || /;\s*$/.test(sql) ? sql : sql + ";").join("\n");

export const isDocument = (dbType: string) => dbType == DatabaseType.MONGO_DB || dbType == DatabaseType.ES;
const changesOf = (tab: ResultTab, row: Row, changes: Row): Row => isDocument(tab.dbType)
    ? Object.fromEntries(Object.entries(changes).map(([name, value]) => [name, value == null || typeof value == "string" ? coerceLike(row[name], (value as string) ?? null, tab.result!.columns.find(column => column.name == name)?.type) : value])) : changes;
/** New documents get the types of the others. */
const inserted = (tab: ResultTab, target: Target, values: Row, like?: number) => insertSql(target, changesOf(tab, tab.result!.rows[like ?? 0] ?? {}, values));

export const saveEdits = (id: string) => mutate(id, { title: table => `Save the changes to ${table}` }, (tab, target) => Object.entries(tab.edits).filter(([, changes]) => Object.keys(changes).length).map(([index, changes]) => {
    const row = tab.result!.rows[+index];
    return tab.added.includes(+index) ? inserted(tab, target, changes) : updateSql(target, row, changesOf(tab, row, changes));
}), tab => Object.keys(tab.edits).filter(index => !tab.added.includes(+index)).map(index => [tab.result!.rows[+index]]), true);
export const saveRow = (id: string, row: number, changes: Row) => mutate(id, { title: table => `Update a row of ${table}` }, (tab, target) => [updateSql(target, tab.result!.rows[row], changesOf(tab, tab.result!.rows[row], changes))], tab => [[tab.result!.rows[row]]]);
export const insertRow = (id: string, values: Row, like?: number) => mutate(id, { title: table => `Insert a row into ${table}` }, (tab, target) => [inserted(tab, target, values, like)], () => []);

/** Rows that were never saved just go away. When there are others they go with those, once that is confirmed. */
export const deleteRows = (id: string, rows: number[]): AppThunk => (dispatch, getState) => {
    const { added } = find(getState().results, id)!, saved = rows.filter(row => !added.includes(row));
    if (!saved.length) dispatch(resultsSlice.actions.rowsDropped({ id, rows }));
    else dispatch(mutate(id, { title: table => `Delete ${saved.length.toLocaleString()} ${saved.length == 1 ? "row" : "rows"} from ${table}`, danger: true }, (tab, target) => [deleteSql(target, saved.map(row => tab.result!.rows[row]))], tab => [saved.map(row => tab.result!.rows[row])]));
};

/** Adds copies of rows, to be changed and saved. They get keys of their own. */
export const copyRows = (id: string, rows: number[]): AppThunk => (dispatch, getState) => {
    const tab = find(getState().results, id)!, keys = tab.result!.keys.map(({ name }) => name), names = tab.result!.columns.map(({ name }) => name).filter(name => !keys.includes(name));
    dispatch(rowsAdded({ id, rows: rows.map(row => Object.fromEntries(names.map((name): [string, unknown] => [name, valueAt(tab, row, name)]).filter(([, value]) => value !== undefined))) }));
};

/** Copies the given rows, all columns that are shown or only some. What `has` leaves out stays empty. */
export const copyAs = (id: string, rows: number[], format: Format, { columns, has, header = true }: { columns?: string[]; has?: Chosen["has"]; header?: boolean } = {}): AppThunk => (dispatch, getState) => {
    const tab = find(getState().results, id)!, names = columns ?? selectColumns(tab);
    dispatch(toHost("copy", formatRows(format, names, rows.map(row => Object.fromEntries(names.filter(name => !has || has(row, name)).map(name => [name, valueAt(tab, row, name)]))), { header, target: tab.result!.table ? targetOf(tab) : undefined }), id));
};

/** The rows and columns of a range, whichever way it was drawn. */
export const boundsOf = ({ from, to }: Range) => ({ top: Math.min(from.row, to.row), bottom: Math.max(from.row, to.row), left: Math.min(from.column, to.column), right: Math.max(from.column, to.column) });

/** Whether the position belongs to the selection, in any of its parts. */
export const isInside = (cells: Range, row: number, column: number) => [cells, ...cells.also ?? []].some(part => {
    const { top, bottom, left, right } = boundsOf(part);
    return row >= top && row <= bottom && column >= left && column <= right;
});

/** Row indexes and column names. `has` tells which of their cells are meant, when it is not all of them. */
export interface Chosen { rows: number[]; columns: string[]; has?: (row: number, column: string) => boolean }

/** The selected cells. */
export function chosenCells(tab: ResultTab): Chosen {
    const { cells } = tab, visible = selectVisibleRows(tab), names = selectColumns(tab);
    if (!cells) return { rows: [], columns: [] };
    if (!cells.also?.length) {
        const { top, bottom, left, right } = boundsOf(cells);
        return { rows: visible.slice(top, bottom + 1), columns: names.slice(left, right + 1) };
    }
    const parts = [cells, ...cells.also].map(boundsOf), position = new Map(visible.map((row, i) => [row, i]));
    return {
        rows: visible.filter((_, i) => parts.some(({ top, bottom }) => i >= top && i <= bottom)), columns: names.filter((_, i) => parts.some(({ left, right }) => i >= left && i <= right)),
        has: (row, column) => isInside(cells, position.get(row)!, names.indexOf(column)),
    };
}
export const cellsOf = ({ rows, columns, has }: Chosen) => rows.flatMap(row => columns.filter(column => !has || has(row, column)).map(column => ({ row, column })));

/** The cells that typing changes: the selected ones, or that column of every ticked row when the cursor is on one of those. */
export function filledCells(tab: ResultTab): Chosen {
    const chosen = chosenCells(tab), { rows, columns } = chosen;
    if (rows.length != 1 || columns.length != 1 || !tab.selected.includes(rows[0])) return chosen;
    const ticked = new Set(tab.selected);
    return { rows: selectVisibleRows(tab).filter(row => ticked.has(row)), columns };
}

/** Sets all of them to one value. */
export const fillCells = (id: string, value: unknown, again = false): AppThunk => (dispatch, getState) => {
    const tab = find(getState().results, id)!;
    dispatch(editCells(tab, cellsOf(filledCells(tab)).map(cell => ({ ...cell, value })), again));
};
/** Leaves out the cells that cannot be changed, and says so. */
const editCells = (tab: ResultTab, edits: Edit[], again = false): AppThunk => dispatch => {
    const open = edits.filter(({ row }) => isEditable(tab) || tab.added.includes(row)), fine = open.filter(({ row, column, value }) => !refusal(tab, row, column, value)), refused = open.find(edit => !fine.includes(edit));
    if (refused) dispatch(toast(`${fine.length ? `${open.length - fine.length} of ${open.length} cells were left as they are. ` : ""}${refusal(tab, refused.row, refused.column, refused.value)}`, "info"));
    if (fine.length) dispatch(cellsEdited({ id: tab.id, edits: fine, again }));
};
/** Sets the ones that are a yes or no. */
export const checkCells = (id: string, on: boolean): AppThunk => (dispatch, getState) => {
    const tab = find(getState().results, id)!, inputs = selectInputs(tab);
    dispatch(editCells(tab, cellsOf(filledCells(tab)).filter(({ row, column }) => kindAt(tab, row, column) == "bool" && yesOrNo(valueAt(tab, row, column)) !== on)
        .map(({ row, column }) => ({ row, column, value: boolAs(inputs.get(column), on, tab.result!.rows[row]?.[column]) }))));
};

/** One value fills the selected cells. More are put next to each other from the first one, and what is below the last row becomes new rows. */
export const pasteCells = (id: string, text: string): AppThunk => (dispatch, getState) => {
    const tab = find(getState().results, id);
    if (!tab?.cells || !text) return;
    const lines = parseDelimited(text, "\t"), { top, left } = boundsOf(tab.cells);
    if (lines.length == 1 && lines[0].length == 1) { dispatch(fillCells(id, lines[0][0])); return; }
    const names = selectColumns(tab).slice(left), below = selectVisibleRows(tab).slice(top).filter(row => isEditable(tab) || tab.added.includes(row));
    dispatch(editCells(tab, lines.slice(0, below.length).flatMap((line, i) => line.slice(0, names.length).map((value, j) => ({ row: below[i], column: names[j], value })))));
    const rest = lines.slice(below.length);
    if (rest.length && canInsert(tab)) dispatch(rowsAdded({ id, rows: rest.toReversed().map(line => Object.fromEntries(line.slice(0, names.length).map((value, j) => [names[j], value]))) }));
};

startListening({ actionCreator: pasted, effect: ({ payload, meta }, { dispatch }) => { dispatch(pasteCells(meta.tab, payload)); } });
startListening({
    actionCreator: data,
    effect: ({ meta }, { getState, dispatch }) => {
        const { results } = getState(), tab = find(results, meta.tab)!;
        if (tab.page.total == null && results.style.countRows) dispatch(toHost("count", undefined, tab.id));
    },
});
startListening({
    actionCreator: mutated,
    effect: ({ payload, meta }, { dispatch, getState }) => {
        const kept = !selectTransaction(find(getState().results, meta.tab)!)(getState());
        dispatch(kept ? toast(payload.imported ? `Imported ${payload.count} ${payload.count == 1 ? "row" : "rows"}` : payload.count == 1 ? "Saved" : `Saved ${payload.count} changes`) : toast("Done in the open transaction. Commit to keep it.", "info"));
        dispatch(refine(meta.tab));
    },
});
startListening({
    actionCreator: transacted,
    effect: ({ payload }, { dispatch, getState }) => {
        if (payload.rolledBack) for (const { id, guard } of getState().results.tabs) if (guard?.session == payload.rolledBack) dispatch(refreshQuietly(id));
    },
});
startListening({
    actionCreator: message,
    effect: ({ payload, meta }, { dispatch, getState }) => {
        if (!find(getState().results, meta.tab)?.result) return;
        dispatch(toast(payload.message, payload.success ? "success" : "error"));
        dispatch(refine(meta.tab));
    },
});
