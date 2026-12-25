import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import "./diagram.css";
import { boundsOf, HEAD, layout, LINE, lineOf, shownColumns, sizeOf, type DiagramRelation, type DiagramTable, type Point, type Size } from "@/shared/diagram";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Button, Checkbox, Empty, IconButton, Input, Notice, Progress } from "../../ui";
import { cx } from "../../ui/cx";
import { arrangeAgain, boxMoved, changed, keepPlaces, narrowed } from "./slice";

/** In the image itself, so that it looks the same once it is saved. */
const LOOK = `
.box > rect { fill: var(--vscode-editorWidget-background, var(--vscode-editor-background)); stroke: var(--vscode-editorWidget-border, var(--vscode-panel-border, #8888)); }
.box > .head { fill: var(--vscode-sideBarSectionHeader-background, #8883); stroke: none; }
.box text { font-family: var(--vscode-editor-font-family, monospace); font-size: 12px; fill: var(--vscode-foreground); }
.box .name { font-weight: 600; font-size: 13px; }
.box .type { fill: var(--vscode-descriptionForeground); text-anchor: end; font-size: 11px; }
.box .mark { font-size: 9px; font-weight: 700; fill: var(--vscode-charts-yellow, #cca700); }
.box .mark.link { fill: var(--vscode-charts-blue, #3794ff); }
.box.foreign > rect { stroke-dasharray: 4 3; }
.box.chosen > rect { stroke: var(--vscode-focusBorder); stroke-width: 2; }
.line { fill: none; stroke: var(--vscode-descriptionForeground); stroke-width: 1.3; }
.line.chosen { stroke: var(--vscode-charts-blue, #3794ff); stroke-width: 2; }
.end { fill: none; stroke: var(--vscode-descriptionForeground); stroke-width: 1.3; }
.far { opacity: .22; }`;
const SMALLEST = 0.05, LARGEST = 2.5, EDGE = 30;
interface View extends Point { scale: number }

export default function DiagramPage() {
    const { diagram, error, loading } = useAppSelector(state => state.diagram);
    return (
        <main className="diagram">
            {loading && diagram && <Progress />}
            {error && <Notice kind="error">{error}</Notice>}
            {diagram ? diagram.tables.length ? <Canvas /> : <Empty icon="table" title="No tables here">Create one, then press refresh in the Connections view.</Empty> : !error && <Progress />}
        </main>
    );
}

function Canvas() {
    const dispatch = useAppDispatch(), { diagram, moved, keysOnly, only, chosen } = useAppSelector(state => state.diagram);
    const { tables: all, relations: allLinks, place } = diagram!;
    const [search, setSearch] = useState(""), [view, setView] = useState<View>({ x: 0, y: 0, scale: 1 });
    const svg = useRef<SVGSVGElement>(null), drag = useRef<{ from: Point; name?: string; start: Point; moved?: boolean } | null>(null);

    const { tables, relations } = useMemo(() => {
        if (!only) return { tables: all, relations: allLinks };
        const near = new Set([only, ...allLinks.flatMap(({ from, to }) => from == only ? [to] : to == only ? [from] : [])]);
        return { tables: all.filter(({ name }) => near.has(name)), relations: allLinks.filter(({ from, to }) => near.has(from) && near.has(to)) };
    }, [all, allLinks, only]);
    const sizes = useMemo(() => Object.fromEntries(tables.map(table => [table.name, sizeOf(table, keysOnly)])), [tables, keysOnly]);
    const arranged = useMemo(() => layout(sizes, relations), [sizes, relations]);
    const places = useMemo(() => Object.fromEntries(Object.entries(arranged).map(([name, at]) => [name, moved[name] ?? at])), [arranged, moved]);
    const near = useMemo(() => chosen ? new Set([chosen, ...relations.flatMap(({ from, to }) => from == chosen ? [to] : to == chosen ? [from] : [])]) : null, [relations, chosen]);
    const byName = useMemo(() => new Map(tables.map(table => [table.name, table])), [tables]);

    const fit = useCallback((names?: string[]) => {
        const { width, height } = svg.current!.getBoundingClientRect(), box = boundsOf(names ? Object.fromEntries(names.map(name => [name, places[name]])) : places, sizes);
        const scale = Math.max(SMALLEST, Math.min(names ? 1.1 : 1, (width - 2 * EDGE) / box.width, (height - 2 * EDGE) / box.height));
        setView({ scale, x: (width - box.width * scale) / 2 - box.x * scale, y: (height - box.height * scale) / 2 - box.y * scale });
    }, [places, sizes]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a box that is dragged must not move the rest
    useLayoutEffect(() => fit(), [arranged]);

    const zoom = useCallback((by: number, at?: Point) => setView(({ x, y, scale }) => {
        const { width, height } = svg.current!.getBoundingClientRect(), { x: cx, y: cy } = at ?? { x: width / 2, y: height / 2 }, next = Math.max(SMALLEST, Math.min(LARGEST, scale * by));
        return { scale: next, x: cx - (cx - x) * next / scale, y: cy - (cy - y) * next / scale };
    }), []);
    useEffect(() => {
        const element = svg.current!, onWheel = (event: WheelEvent) => {
            event.preventDefault(); // react listens passively
            const { left, top } = element.getBoundingClientRect(), pixels = event.deltaMode ? 20 : 1;
            if (event.ctrlKey || event.metaKey) zoom(Math.exp(-event.deltaY * pixels * (event.ctrlKey && !event.deltaMode ? 0.01 : 0.002)), { x: event.clientX - left, y: event.clientY - top });
            else setView(({ x, y, scale }) => ({ scale, x: x - (event.shiftKey ? event.deltaY : event.deltaX) * pixels, y: y - (event.shiftKey ? 0 : event.deltaY) * pixels }));
        };
        element.addEventListener("wheel", onWheel, { passive: false });
        return () => element.removeEventListener("wheel", onWheel);
    }, [zoom]);

    const onDown = (event: PointerEvent<SVGSVGElement>) => {
        if (event.button > 1) return;
        const name = event.button ? undefined : (event.target as Element).closest<SVGGElement>("[data-table]")?.dataset.table;
        drag.current = { from: { x: event.clientX, y: event.clientY }, name, start: name ? places[name] : view };
    };
    const onMove = (event: PointerEvent<SVGSVGElement>) => {
        const held = drag.current;
        if (!held) return;
        const x = event.clientX - held.from.x, y = event.clientY - held.from.y;
        if (!held.moved && Math.hypot(x, y) < 4) return;
        if (!held.moved) event.currentTarget.setPointerCapture(event.pointerId); // not before: the target of a double click would be the whole drawing
        held.moved = true;
        if (held.name) dispatch(boxMoved({ name: held.name, to: { x: Math.round(held.start.x + x / view.scale), y: Math.round(held.start.y + y / view.scale) } }));
        else setView({ scale: view.scale, x: held.start.x + x, y: held.start.y + y });
    };
    const onUp = () => {
        const held = drag.current;
        drag.current = null;
        if (held?.moved) { if (held.name) dispatch(keepPlaces()); }
        else if (held) dispatch(changed({ chosen: held.name ?? null }));
    };
    const open = useCallback((name: string) => { dispatch(toHost("open", name)); }, [dispatch]);

    const text = search.trim().toLowerCase(), found = text ? tables.filter(({ name }) => name.toLowerCase().includes(text)).sort((a, b) => a.name.length - b.name.length) : [];
    const go = (name: string) => { dispatch(changed({ chosen: name })); fit([name]); };
    const next = () => { if (found.length) go(found[(found.findIndex(({ name }) => name == chosen) + 1) % found.length].name); };
    return (
        <>
            <header>
                <strong>{only ? `${only} and what it is linked to` : place}</strong>
                <span className="muted">{tables.length} {tables.length == 1 ? "table" : "tables"} · {relations.length} {relations.length == 1 ? "relation" : "relations"}</span>
                <span className="spacer" />
                <form className="find" onSubmit={event => { event.preventDefault(); next(); }}><Input icon="search" type="search" placeholder="Find a table" aria-label="Find a table. Enter goes to the next one" value={search} onChange={setSearch} /></form>
                {text && <span className="muted">{found.length || "None"} found</span>}
                {only ? <Button onClick={() => dispatch(narrowed(null))}>All tables</Button> : chosen && <Button onClick={() => dispatch(narrowed(chosen))}>Only {chosen} and its links</Button>}
                <Checkbox label="Keys only" checked={keysOnly} onChange={on => dispatch(changed({ keysOnly: on }))} />
                <IconButton icon="zoom-out" label="Smaller" onClick={() => zoom(1 / 1.25)} />
                <IconButton icon="zoom-in" label="Larger" onClick={() => zoom(1.25)} />
                <IconButton icon="screen-full" label="Show all of it" onClick={() => fit()} />
                <IconButton icon="layout" label="Arrange again: boxes that were moved go back" onClick={() => { dispatch(arrangeAgain()); fit(); }} />
                <IconButton icon="refresh" label="Read the tables again" onClick={() => { dispatch(changed({ loading: true })); dispatch(toHost("refresh")); }} />
                <IconButton icon="cloud-download" label="Save as an image (SVG)" onClick={() => dispatch(toHost("save", imageOf(svg.current!, boundsOf(places, sizes))))} />
            </header>
            <svg ref={svg} role="group" aria-label={`Tables of ${place}`} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
                <style>{LOOK}</style>
                <defs>
                    <marker id="many" viewBox="0 0 10 12" refX="0" refY="6" markerWidth="10" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path className="end" d="M0 0L10 6L0 12" /></marker>
                    <marker id="one" viewBox="0 0 10 12" refX="10" refY="6" markerWidth="10" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path className="end" d="M3 1V11" /></marker>
                </defs>
                <g className="all" transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
                    {relations.map((relation, i) => {
                        const { from, to } = relation, own = from == chosen || to == chosen;
                        return <Line key={i} relation={relation} table={byName.get(from)!} target={byName.get(to)!} keysOnly={keysOnly} from={places[from]} to={places[to]} size={sizes[from]} toSize={sizes[to]} state={own ? "chosen" : near ? "far" : ""} />;
                    })}
                    {tables.map(table => <Box key={table.name} table={table} keysOnly={keysOnly} at={places[table.name]} size={sizes[table.name]} onOpen={open}
                        state={table.name == chosen ? "chosen" : near && !near.has(table.name) || text && !table.name.toLowerCase().includes(text) ? "far" : ""} />)}
                </g>
            </svg>
        </>
    );
}

const rowOf = (table: DiagramTable, name: string, keysOnly: boolean) => shownColumns(table, keysOnly).findIndex(column => column.name == name);

const Line = memo(function Line({ relation: { from: name, columns, to: target, toColumns }, table, target: other, keysOnly, from, to, size, toSize, state }: { relation: DiagramRelation; table: DiagramTable; target: DiagramTable; keysOnly: boolean; from: Point; to: Point; size: Size; toSize: Size; state: string }) {
    return (
        <path className={cx("line", state)} markerStart="url(#many)" markerEnd="url(#one)" d={lineOf({ ...from, ...size }, { ...to, ...toSize }, rowOf(table, columns[0], keysOnly), rowOf(other, toColumns[0], keysOnly))}>
            <title>{`${name} (${columns.join(", ")}) → ${target} (${toColumns.join(", ")})`}</title>
        </path>
    );
});

/** What fits, and dots for the rest. */
const cut = (text: string, letters: number) => text.length > letters ? text.slice(0, Math.max(1, letters - 1)) + "…" : text;

const Box = memo(function Box({ table, keysOnly, at, size: { width, height }, state, onOpen }: { table: DiagramTable; keysOnly: boolean; at: Point; size: Size; state: string; onOpen: (name: string) => void }) {
    const { name, foreign } = table, open = () => { if (!foreign) onOpen(name); };
    return (
        <g className={cx("box", foreign && "foreign", state)} data-table={name} transform={`translate(${at.x} ${at.y})`} tabIndex={0} role="button" aria-label={`Table ${name}. Enter opens it`} onDoubleClick={open} onKeyDown={event => { if (event.key == "Enter") open(); }}>
            <rect width={width} height={height} rx="4" />
            <path className="head" d={`M1 ${HEAD}V5a4 4 0 0 1 4-4H${width - 5}a4 4 0 0 1 4 4V${HEAD}z`} />
            <text className="name" x="10" y="20">{cut(name, (width - 20) / 7.8)}</text>
            <title>{foreign ? `${name}, in another schema` : `${name}: double-click to see its rows`}</title>
            {shownColumns(table, keysOnly).map(({ name: column, type, key, link }, i) => {
                const y = HEAD + i * LINE + 16, room = Math.floor((width - 44) / 7.1), short = cut(type, Math.max(6, room - column.length - 1));
                return (
                    <g key={column}>
                        {(key || link) && <text className={cx("mark", !key && "link")} x="10" y={y - 1}>{key ? "PK" : "FK"}</text>}
                        <text x="30" y={y}>{cut(column, room)}</text>
                        {(column.length + type.length < room || column.length + 6 < room) && <text className="type" x={width - 10} y={y}>{short}<title>{type}</title></text>}
                    </g>
                );
            })}
        </g>
    );
});

/** The whole drawing in one file, in the colors of the theme. */
function imageOf(svg: SVGSVGElement, { x, y, width, height }: Point & Size): string {
    const copy = svg.cloneNode(true) as SVGSVGElement, style = getComputedStyle(document.documentElement);
    copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    copy.setAttribute("viewBox", [x - EDGE, y - EDGE, width + 2 * EDGE, height + 2 * EDGE].join(" "));
    copy.setAttribute("width", String(width + 2 * EDGE));
    copy.setAttribute("height", String(height + 2 * EDGE));
    copy.setAttribute("style", `background: ${getComputedStyle(document.body).backgroundColor}`);
    copy.querySelector(".all")!.removeAttribute("transform");
    copy.querySelectorAll("[tabindex]").forEach(box => { box.removeAttribute("tabindex"); box.removeAttribute("role"); });
    const valueOf = (text: string): string => text.replace(/var\((--[\w-]+)(?:,\s*((?:[^()]|\([^()]*\))*))?\)/g, (_, name: string, other = "") => style.getPropertyValue(name).trim() || valueOf(other) || "gray");
    copy.querySelector("style")!.textContent = valueOf(LOOK);
    return new XMLSerializer().serializeToString(copy);
}
