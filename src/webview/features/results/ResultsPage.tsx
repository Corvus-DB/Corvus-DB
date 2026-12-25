import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { ENVIRONMENTS } from "@/shared/policy";
import { hasTables, serverOf } from "@/shared/servers";
import { isSql } from "@/shared/sql";
import { summarize } from "@/shared/text";
import "./results.css";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { toast } from "../../app/toasts";
import { Button, Checkbox, Dialog, Empty, FieldRow, Icon, IconButton, Input, Menu, Notice, Popover, Progress, Select, type MenuItem, type Point } from "../../ui";
import { cx } from "../../ui/cx";
import { Grid, type Ask } from "./Grid";
import type { RowForm } from "./RowDialog";
import type { SqlBoxHandle } from "./SqlBox";
import {
    canInsert, cellsOf, chosenCells, filledCells, closeTab, deleteRows, editsDiscarded, explainDraft, goToPage, isDocument, isEditable, isLocal, moveTab, pinTab, refine, refreshQuietly, rowsAdded, runDraft, saveEdits, selectActiveTab, selectTransaction, selectVisibleRows, stepped,
    tabChanged, tabSelected, valueAt, type ResultTab, type Style, type View,
} from "./slice";

const RowDialog = lazy(() => import("./RowDialog").then(module => ({ default: module.RowDialog })));
const ReviewDialog = lazy(() => import("./ReviewDialog").then(module => ({ default: module.ReviewDialog })));
const ExportDialog = lazy(() => import("./ExportDialog").then(module => ({ default: module.ExportDialog })));
const ImportDialog = lazy(() => import("./ImportDialog").then(module => ({ default: module.ImportDialog })));
const CellDialog = lazy(() => import("./CellDialog").then(module => ({ default: module.CellDialog })));
const ValuesDialog = lazy(() => import("./CellDialog").then(module => ({ default: module.ValuesDialog })));
const Flipped = lazy(() => import("./OtherViews").then(module => ({ default: module.Flipped })));
const PlanView = lazy(() => import("./PlanView").then(module => ({ default: module.PlanView })));
const SqlBox = lazy(() => import("./SqlBox").then(module => ({ default: module.SqlBox })));
const JsonView = lazy(() => import("./OtherViews").then(module => ({ default: module.JsonView })));

export default function ResultsPage() {
    const tab = useAppSelector(selectActiveTab), undocked = useAppSelector(state => state.results.undocked);
    if (!tab) return <main className="results"><Empty icon="table" title="No results yet">Run a query, or open a table from the Connections view.</Empty></main>;
    return (
        <main className="results">
            {!undocked && <TabBar active={tab.id} />}
            <ResultView key={tab.id} tab={tab} />
        </main>
    );
}

function TabBar({ active }: { active: string }) {
    const dispatch = useAppDispatch(), tabs = useAppSelector(state => state.results.tabs);
    const [menu, setMenu] = useState<{ at: Point; tab: ResultTab } | null>(null);
    const strip = useRef<HTMLElement>(null);
    useEffect(() => { strip.current?.querySelector(".active")?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [active]);
    const close = (which: (tab: ResultTab) => boolean) => { for (const tab of tabs.filter(which)) dispatch(closeTab(tab.id)); };
    const items = ({ id, pinned }: ResultTab): MenuItem[] => [
        { label: pinned ? "Unpin" : "Pin", icon: pinned ? "pinned-dirty" : "pin", run: () => dispatch(pinTab(id, !pinned)) },
        { label: "Move to an editor", icon: "link-external", run: () => { dispatch(tabSelected(id)); dispatch(moveTab(id)); } },
        "separator",
        { label: "Close", icon: "close", run: () => dispatch(closeTab(id)) },
        { label: "Close the others", disabled: tabs.length < 2, run: () => close(other => other.id != id && !other.pinned) },
        { label: "Close all but the pinned ones", icon: "close-all", run: () => close(other => !other.pinned) },
    ];
    return (
        <nav ref={strip} className="result-tabs" role="tablist" aria-label="Results" onWheel={event => { strip.current!.scrollLeft += event.deltaY; }}>
            {tabs.map(tab => {
                const { id, title, place, guard, running, edits, pinned } = tab;
                return (
                    <div key={id} className={cx("result-tab", id == active && "active", pinned && "pinned", guard?.environment)} onAuxClick={event => { if (event.button == 1) dispatch(closeTab(id)); }}
                        onContextMenu={event => { event.preventDefault(); setMenu({ at: { x: event.clientX, y: event.clientY }, tab }); }}>
                        <button type="button" role="tab" aria-selected={id == active} title={[title, [guard?.connection, place].filter(Boolean).join(" › "), labelOf(tab), tab.base].filter(Boolean).join("\n").slice(0, 400)} onClick={() => dispatch(tabSelected(id))}>
                            <Icon name={running ? "loading" : "table"} spin={running} />{title}{Object.keys(edits).length > 0 && " •"}
                        </button>
                        <IconButton icon={pinned ? "pinned" : "pin"} className="pin" active={pinned} label={pinned ? `Unpin ${title}` : `Pin ${title}: the next query opens another tab`} onClick={() => dispatch(pinTab(id, !pinned))} />
                        <IconButton icon="close" label={`Close ${title}`} onClick={() => dispatch(closeTab(id))} />
                    </div>
                );
            })}
            {menu && <Menu at={menu.at} items={items(menu.tab)} onClose={() => setMenu(null)} />}
        </nav>
    );
}

function ResultView({ tab }: { tab: ResultTab }) {
    const dispatch = useAppDispatch();
    const [form, setForm] = useState<RowForm | null>(null), [asked, setAsked] = useState<Ask | null>(null), [exporting, setExporting] = useState(false);
    const visible = selectVisibleRows(tab);
    const { id, result, notice, running, every, saves } = tab;
    useEffect(() => setForm(null), [saves]);

    useEffect(() => {
        if (!every) return;
        const timer = setInterval(() => dispatch(refreshQuietly(id)), every * 1000);
        return () => clearInterval(timer);
    }, [dispatch, id, every]);

    return (
        <>
            <Toolbar tab={tab} onInsert={() => setForm({ mode: "insert" })} onExport={() => setExporting(true)} />
            <TransactionBar tab={tab} />
            {running || tab.saving || tab.exporting ? <Progress /> : <div className="progress" />}
            {notice && (
                <Notice kind={notice.kind} onClose={result ? () => dispatch(tabChanged({ id, notice: null })) : undefined}>
                    {notice.text}{notice.sql && <code>{notice.sql}</code>}
                    {!result && notice.kind == "info" && <Button icon="play" onClick={() => dispatch(runDraft(id))}>Run</Button>}
                </Notice>
            )}
            <Suspense fallback={<Progress />}>
                {!result ? tab.plan ? <PlanView plan={tab.plan} tab={id} /> : !notice && <Empty icon="loading" title="Running…" />
                    : tab.view == "grid" ? <Grid tab={tab} visible={visible} onEditRow={setForm} onAsk={setAsked} />
                        : tab.view == "json" ? <JsonView tab={tab} visible={visible} /> : <Flipped tab={tab} visible={visible} onAsk={setAsked} />}
                {(result || running) && <Pager tab={tab} shown={visible.length - tab.added.length} />}
            </Suspense>
            <Suspense>
                {form && result && <RowDialog tab={tab} form={form} onClose={() => setForm(null)} />}
                {exporting && result && <ExportDialog tab={tab} onClose={() => setExporting(false)} />}
                {tab.importing && result && <ImportDialog tab={tab} file={tab.importing} onClose={() => dispatch(tabChanged({ id, importing: null }))} />}
                {asked?.kind == "cell" && result && <CellDialog tab={tab} row={asked.row} column={asked.column} many={asked.many} onClose={() => setAsked(null)} />}
                {asked?.kind == "values" && result && <ValuesDialog tab={tab} column={asked.column} onClose={() => setAsked(null)} />}
                {tab.review && result && <ReviewDialog tab={tab} />}
            </Suspense>
        </>
    );
}

/** What the connection is labelled: "production, read-only". */
const labelOf = ({ guard }: ResultTab) => [ENVIRONMENTS.find(({ value }) => value == guard?.environment)?.label, guard?.readOnly && "read-only connection"].filter(Boolean).join(", ");

/** What was changed but not committed. The tabs of one connection share it. */
function TransactionBar({ tab }: { tab: ResultTab }) {
    const dispatch = useAppDispatch(), open = useAppSelector(selectTransaction(tab));
    if (!open) return null;
    const end = (how: "commit" | "rollback") => dispatch(toHost(how, undefined, tab.id));
    return (
        <div className={cx("transaction", open.lost && "lost")} role="status">
            <Icon name={open.lost ? "warning" : "git-commit"} />
            <span className="spacer">{open.lost ? "The connection was lost, and the open transaction with it. Nothing of it was kept."
                : `Open transaction: ${open.changes ? `${open.changes} ${open.changes == 1 ? "change is" : "changes are"} not kept until you commit` : "nothing changed yet"}`}</span>
            {open.lost ? <Button onClick={() => end("rollback")}>OK</Button> : <>
                <Button kind="primary" icon="check" onClick={() => end("commit")}>Commit</Button>
                <Button icon="discard" onClick={() => end("rollback")}>Roll back</Button>
            </>}
        </div>
    );
}

const VIEWS: { id: View; label: string; icon: string }[] = [{ id: "grid", label: "Table", icon: "table" }, { id: "flipped", label: "Rows as columns", icon: "split-horizontal" }, { id: "json", label: "JSON", icon: "json" }];
const TIMES = [0, 5, 10, 30, 60];

function Toolbar({ tab, onInsert, onExport }: { tab: ResultTab; onInsert: () => void; onExport: () => void }) {
    const dispatch = useAppDispatch(), style = useAppSelector(state => state.results.style), undocked = useAppSelector(state => state.results.undocked), transaction = useAppSelector(selectTransaction(tab));
    const [menu, setMenu] = useState<Point | null>(null);
    const search = useRef<HTMLSpanElement>(null), box = useRef<SqlBoxHandle>(null);
    const { id, result, selected, running, added } = tab;
    const changes = added.length + Object.entries(tab.edits).reduce((sum, [row, cells]) => sum + (added.includes(+row) ? 0 : Object.keys(cells).length), 0);

    useEffect(() => {
        const shortcut = (event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey) || document.querySelector("dialog[open]")) return;
            if (event.key == "s") { if (changes) dispatch(saveEdits(id)); }
            else if (event.key == "f") search.current?.querySelector("input")?.focus();
            else return;
            event.preventDefault();
        };
        addEventListener("keydown", shortcut);
        return () => removeEventListener("keydown", shortcut);
    }, [dispatch, id, changes]);

    const runs = !result?.readonly, step = (by: number) => dispatch(stepped({ id, by }));
    return (
        <div className="result-toolbar">
            {runs && style.sqlBox ? (
                <div className={cx("sql-box", tab.guard?.environment)}>
                    <Suspense fallback={<div className="sql-text">{tab.draft}</div>}><SqlBox key={tab.id} tab={tab} onStep={step} handle={box} /></Suspense>
                    <span className="sql-buttons">
                        {tab.past.length > 1 && <>
                            <IconButton icon="arrow-up" label="Previous query (Up)" disabled={tab.at <= 0 && tab.draft == tab.past[tab.at]} onClick={() => step(-1)} />
                            <IconButton icon="arrow-down" label="Next query (Down)" disabled={tab.at >= tab.past.length - 1} onClick={() => step(1)} />
                        </>}
                        {!running && isSql(tab.dbType) && <IconButton icon="type-hierarchy-sub" label="Explain: how the server would run this" onClick={() => dispatch(explainDraft(id, box.current?.part()))} />}
                        {running ? <IconButton icon="debug-stop" className="stop" label="Stop" onClick={() => dispatch(toHost("stop", undefined, id))} />
                            : <IconButton icon="play" className="play" label="Run (Ctrl+Enter): what is selected, or the statement with the cursor" onClick={() => dispatch(runDraft(id, box.current?.part()))} />}
                    </span>
                </div>
            ) : <span className="spacer" />}
            {runs && !style.sqlBox && running && <IconButton icon="debug-stop" className="stop" label="Stop" onClick={() => dispatch(toHost("stop", undefined, id))} />}
            {result && <>
                {changes > 0 && <>
                    <Button kind="primary" icon="save" busy={tab.saving} title="See the statements and save (Ctrl+S)" onClick={() => dispatch(saveEdits(id))}>Save {changes}</Button>
                    <IconButton icon="discard" label="Discard changes" onClick={() => dispatch(editsDiscarded(id))} />
                </>}
                <span ref={search} className="search"><Input icon="search" type="search" placeholder="Search in rows" aria-label="Search in the loaded rows" value={tab.search} onChange={text => dispatch(tabChanged({ id, search: text, cells: null }))} /></span>
                <div className="tools">
                    {canInsert(tab) && <>
                        <Button icon="insert" title={`Insert a row into ${result.table}: a form with all of its columns`} onClick={onInsert}>Insert row</Button>
                        <IconButton icon="add" label="New row in the table" onClick={() => dispatch(rowsAdded({ id, rows: [{}] }))} onContextMenu={event => { event.preventDefault(); setMenu({ x: event.clientX, y: event.clientY }); }} />
                    </>}
                    {(isEditable(tab) || added.length > 0) && <IconButton icon="trash" label="Delete selected rows" danger onClick={() => {
                        const chosen = selected.length ? selected : chosenCells(tab).rows;
                        dispatch(chosen.length ? deleteRows(id, chosen) : toast("Select the rows to delete first", "info"));
                    }} />}
                    {runs && <>
                        <IconButton icon="refresh" label="Refresh" disabled={running} onClick={() => dispatch(refine(id))} />
                        <Popover icon="watch" label={tab.every ? `Refreshes every ${tab.every} seconds` : "Refresh by itself"} on={tab.every > 0}>
                            <div className="choices" role="radiogroup" aria-label="Refresh by itself">
                                {TIMES.map(seconds => <label key={seconds} className="checkbox"><input type="radio" name="every" checked={tab.every == seconds} onChange={() => dispatch(tabChanged({ id, every: seconds }))} />{seconds ? `Every ${seconds} seconds` : "Off"}</label>)}
                            </div>
                        </Popover>
                    </>}
                    {runs && tab.guard?.transactions && !tab.guard.readOnly && !transaction && <IconButton icon="git-commit" label="Start a transaction: changes are only kept when you commit" onClick={() => dispatch(toHost("begin", undefined, id))} />}
                    <i className="line" />
                    {canInsert(tab) && <IconButton icon="cloud-upload" label="Import from a file…" onClick={() => dispatch(toHost("importFile", undefined, id))} />}
                    <IconButton icon="cloud-download" label="Export…" onClick={onExport} />
                    <i className="line" />
                    {VIEWS.map(({ id: view, label, icon }) => <IconButton key={view} icon={icon} label={label} active={tab.view == view} onClick={() => dispatch(tabChanged({ id, view, cells: null }))} />)}
                    <i className="line" />
                    {runs && <IconButton icon={isLocal(tab) ? "filter-filled" : "filter"} label={isLocal(tab) ? "Filters and sorting apply to the loaded rows. Click to ask the server" : "Filters and sorting ask the server. Click to apply them to the loaded rows"} active={tab.local}
                        onClick={() => dispatch(tabChanged({ id, local: !tab.local }))} />}
                    <Columns tab={tab} />
                    <Look style={style} />
                    <IconButton icon={undocked ? "layout-panel" : "link-external"} label={undocked ? "Back to the panel" : "Move to an editor"} onClick={() => dispatch(moveTab(id))} />
                </div>
            </>}
            {menu && <Menu at={menu} onClose={() => setMenu(null)} items={[5, 10, 50].map(count => ({ label: `${count} new rows`, icon: "add", run: () => dispatch(rowsAdded({ id, rows: Array.from({ length: count }, () => ({})) })) }))} />}
        </div>
    );
}

function Columns({ tab: { id, hidden, order, frozen, widths, result } }: { tab: ResultTab }) {
    const dispatch = useAppDispatch();
    const [search, setSearch] = useState("");
    const names = result!.fields.map(({ name }) => name), changed = hidden.length + order.length + frozen.length + Object.keys(widths).length > 0;
    return (
        <Popover icon="list-selection" label="Columns" on={hidden.length > 0}>
            <div className="column-list">
                {names.length > 8 && <Input icon="search" type="search" placeholder="Find a column" value={search} onChange={setSearch} />}
                <Checkbox label={<strong>All columns</strong>} checked={!hidden.length} indeterminate={hidden.length > 0 && hidden.length < names.length} onChange={all => dispatch(tabChanged({ id, hidden: all ? [] : names }))} />
                {names.filter(name => name.toLowerCase().includes(search.toLowerCase())).map(name => (
                    <Checkbox key={name} label={name} checked={!hidden.includes(name)} onChange={on => dispatch(tabChanged({ id, hidden: on ? hidden.filter(other => other != name) : [...hidden, name] }))} />
                ))}
                {changed && <button type="button" className="link" onClick={() => dispatch(tabChanged({ id, hidden: [], order: [], frozen: [] }))}>Reset order and visibility</button>}
            </div>
        </Popover>
    );
}

const options = (...values: string[]) => values.map(value => ({ value, label: value[0].toUpperCase() + value.slice(1) }));
const SWITCHES: [keyof Style, string][] = [["sqlBox", "Query box"], ["rowNumbers", "Row numbers"], ["striped", "Shade every other row"], ["types", "Column types"], ["comments", "Column comments"]];

/** How results look: these are settings, so they apply to every result and are kept. */
function Look({ style }: { style: Style }) {
    const dispatch = useAppDispatch(), set = (change: Partial<Record<keyof Style, unknown>>) => dispatch(toHost("style", change));
    return (
        <Popover icon="settings" label="Look">
            <div className="look">
                {SWITCHES.map(([name, label]) => <Checkbox key={name} label={label} checked={!!style[name]} onChange={on => set({ [name]: on })} />)}
                <FieldRow label="Align">{id => <Select id={id} value={style.align} options={options("auto", "left", "center", "right")} onChange={align => set({ align })} />}</FieldRow>
                <FieldRow label="Lines">{id => <Select id={id} value={style.borders} options={options("all", "horizontal", "vertical", "none")} onChange={borders => set({ borders })} />}</FieldRow>
                <Slider label="Row height" value={style.rowHeight} min={18} max={80} step={1} onChange={rowHeight => set({ rowHeight })} />
                <Slider label="Widest column" value={style.maxColumnWidth} min={80} max={1000} step={20} onChange={maxColumnWidth => set({ maxColumnWidth })} />
                <span className="with-button">
                    <span className="spacer">Panel</span>
                    <IconButton icon="layout-panel" label="Panel at the bottom" onClick={() => dispatch(toHost("panelPosition", "bottom"))} />
                    <IconButton icon="layout-sidebar-right" label="Panel on the right" onClick={() => dispatch(toHost("panelPosition", "right"))} />
                </span>
                <button type="button" className="link" onClick={() => set(Object.fromEntries(["sqlBox", "rowNumbers", "striped", "types", "comments", "align", "borders", "rowHeight", "maxColumnWidth"].map(name => [name, null])))}>Reset the look</button>
            </div>
        </Popover>
    );
}

/** Tells the new value when it is let go of: each one is written to the settings. */
function Slider({ label, value, onChange, ...rest }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void }) {
    const [now, setNow] = useState(value), done = () => { if (now != value) onChange(now); };
    useEffect(() => setNow(value), [value]);
    return <FieldRow label={`${label}: ${now}`}>{id => <input id={id} type="range" {...rest} value={now} onChange={event => setNow(+event.target.value)} onPointerUp={done} onKeyUp={done} />}</FieldRow>;
}

/** How long a query has been running. */
function Elapsed({ since }: { since: number }) {
    const [now, setNow] = useState(Date.now);
    useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 100); return () => clearInterval(timer); }, []);
    return <span className="elapsed">{(Math.max(0, now - since) / 1000).toFixed(1)} s</span>;
}

const SIZES = [20, 50, 100, 200, 500, 1000, 5000];
const short = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 6 });

function Pager({ tab, shown }: { tab: ResultTab; shown: number }) {
    const dispatch = useAppDispatch();
    const { id, page: { number, size, total }, running, result, cells } = tab, [ran, setRan] = useState(false);
    const summary = useMemo(() => {
        const chosen = cellsOf(chosenCells(tab));
        return chosen.length > 1 ? summarize(chosen.map(({ row, column }) => valueAt(tab, row, column))) : null;
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only what is selected matters
    }, [cells, tab.edits, result]);
    const place = tab.place && (serverOf(tab.dbType).tree == "tables" || !hasTables(tab.dbType) || result?.readonly ? <span><Icon name="database" /> {[tab.guard?.connection, tab.place].filter((name, i, all) => name && all.indexOf(name) == i).join(" › ")}</span>
        : <button type="button" className="link" title="Change the database" onClick={() => dispatch(toHost("database", undefined, id))}><Icon name="database" /> {[tab.guard?.connection, tab.place].filter((name, i, all) => name && all.indexOf(name) == i).join(" › ")}</button>);
    const label = labelOf(tab), marks = <>{label && <span className={cx("environment", tab.guard?.environment)}>{label}</span>}{place}</>;
    if (!result) return <footer className="pager">{marks}{running && <Elapsed since={tab.startedAt} />}</footer>;

    const { rows, readonly, table, costTime, keys } = result;
    const pages = total == null ? null : Math.max(1, Math.ceil(total / Math.max(size, 1)));
    const filters = Object.values(tab.filters).filter(Boolean).length;
    const sent = [result.sql, result.countSql && (isDocument(tab.dbType) ? "" : "-- to count the rows\n") + result.countSql].filter(Boolean).join("\n\n");
    const editable = isEditable(tab) && tab.view == "grid", filled = filledCells(tab);
    const go = (page: number) => dispatch(goToPage(id, page));
    return (
        <footer className="pager">
            {marks}
            <span>{shown == rows.length ? `${rows.length} ${rows.length == 1 ? "row" : "rows"}` : `${shown} of ${rows.length} rows`}{total != null && total > rows.length && ` · ${total.toLocaleString()} in total`}</span>
            {running ? <Elapsed since={tab.startedAt} /> : !readonly && <span>{costTime} ms</span>}
            {!running && <IconButton icon="code" label="What ran on the server" onClick={() => setRan(true)} />}
            {ran && <Dialog wide title="What ran on the server" submitLabel="Copy" onClose={() => setRan(false)} onSubmit={() => { dispatch(toHost("copy", sent, id)); setRan(false); }}><pre className="review">{sent}</pre></Dialog>}
            {table && !readonly && !keys.length && !result.byValues && !tab.guard?.readOnly && <span title="The query needs a single table with its primary key among the columns">read-only</span>}
            {tab.selected.length > 0 && <span>{tab.selected.length} selected{editable && !summary && filled.rows.length > 1 && ` · type to change ${filled.columns[0]} in all of them`}</span>}
            {summary && <span className="summary">{summary.count} cells{summary.numbers > 0 && ` · sum ${short(summary.sum)} · avg ${short(summary.average)} · min ${short(summary.min)} · max ${short(summary.max)}`}{editable && " · type to change them all"}</span>}
            {(filters > 0 || tab.sort) && <button type="button" className="link" onClick={() => dispatch(refine(id, { filters: {}, sort: null }))}>Clear {[filters && "filters", tab.sort && "sort"].filter(Boolean).join(" and ")}</button>}
            <span className="spacer" />
            {!readonly && <>
                <IconButton icon="chevron-left" label="Previous page" disabled={running || number <= 1} onClick={() => go(number - 1)} />
                <span>Page {number}{pages != null && ` of ${pages.toLocaleString()}`}</span>
                <IconButton icon="chevron-right" label="Next page" disabled={running || (pages != null ? number >= pages : rows.length < size)} onClick={() => go(number + 1)} />
                {pages != null && pages > 2 && <IconButton icon="debug-continue" label="Last page" disabled={running || number >= pages} onClick={() => go(pages)} />}
                <Select aria-label="Rows per page" value={String(size)} onChange={value => dispatch(goToPage(id, 1, Number(value)))}
                    options={[...new Set([...SIZES, size])].sort((a, b) => a - b).map(value => ({ value: String(value), label: `${value} / page` }))} />
            </>}
        </footer>
    );
}
