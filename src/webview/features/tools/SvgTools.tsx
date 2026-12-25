import { createElement, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { useAppDispatch } from "../../app/store";
import { toast } from "../../app/toasts";
import { Button, Checkbox, FieldRow, Icon, IconButton, Input } from "../../ui";
import { elementOf, svgUrl, toSvg, type Shape, type ShapeKind } from "./logic";
import { drag, draw, loadImage, NumberField, Tool } from "./shared";
import { copy, saveImage, saveText } from "./slice";

async function toPng(svg: string, width: number) {
    const image = await loadImage(svgUrl(svg)), ratio = image.naturalHeight / image.naturalWidth || .5;
    return draw(image, width, Math.max(1, Math.round(width * ratio))).toDataURL();
}

const EXAMPLE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" width="240" height="160">
  <rect x="10" y="10" width="100" height="60" rx="8" fill="#0078d4"/>
  <circle cx="60" cy="40" r="18" fill="#fff"/>
</svg>`;

export function Editor() {
    const dispatch = useAppDispatch();
    const [text, setText] = useState(EXAMPLE), [broken, setBroken] = useState(false), [width, setWidth] = useState(512);
    const png = () => toPng(text, Math.min(8192, Math.max(1, width))).then(url => dispatch(saveImage("image.png", url)), error => dispatch(toast(error.message, "error")));
    return (
        <Tool title="SVG editor">
            <div className="row">
                <label className="button secondary"><Icon name="folder-opened" />Open…<input type="file" className="hidden-input" accept=".svg,image/svg+xml" onChange={event => { void event.target.files?.[0]?.text().then(setText); event.target.value = ""; }} /></label>
                <Button icon="copy" onClick={() => dispatch(copy(text))}>Copy</Button>
                <Button icon="save" onClick={() => dispatch(saveText("image.svg", text))}>Save as SVG</Button>
            </div>
            <div className="split">
                <textarea className="input" aria-label="SVG source" value={text} spellCheck={false} onChange={event => { setText(event.target.value); setBroken(false); }} />
                <div className="stage">{broken ? <span className="muted">This is not a valid SVG.</span> : <img src={svgUrl(text)} alt="Preview" onError={() => setBroken(true)} />}</div>
            </div>
            <div className="row end"><NumberField label="PNG width" min={1} max={8192} value={width} onChange={setWidth} /><Button kind="primary" icon="file-media" disabled={broken} onClick={png}>Save as PNG</Button></div>
        </Tool>
    );
}

const KINDS: { kind: ShapeKind; label: string; icon: string; w: number; h: number }[] = [
    { kind: "rect", label: "Rectangle", icon: "primitive-square", w: 120, h: 80 }, { kind: "ellipse", label: "Ellipse", icon: "circle-large", w: 100, h: 100 },
    { kind: "line", label: "Line", icon: "dash", w: 120, h: 60 }, { kind: "text", label: "Text", icon: "symbol-string", w: 0, h: 28 },
];
/** How wide a text is, about: only for its frame. */
const widthOf = ({ kind, text, h, w }: Shape) => kind == "text" ? Math.max(10, text.length * h * .55) : w;

export function Designer() {
    const dispatch = useAppDispatch();
    const [shapes, setShapes] = useState<Shape[]>([]), [selected, setSelected] = useState<number | null>(null), [canvas, setCanvas] = useState({ w: 480, h: 300 });
    const last = useRef(0), svg = useRef<SVGSVGElement>(null);
    const shape = shapes.find(({ id }) => id == selected);
    const change = (id: number, changes: Partial<Shape>) => setShapes(all => all.map(other => other.id == id ? { ...other, ...changes } : other));
    const add = (values: Omit<Shape, "id">) => { const id = ++last.current; setShapes([...shapes, { ...values, id }]); setSelected(id); };
    const remove = () => { setShapes(shapes.filter(({ id }) => id != selected)); setSelected(null); };
    const layer = (by: number) => {
        const from = shapes.findIndex(({ id }) => id == selected), next = [...shapes], [moved] = next.splice(from, 1);
        next.splice(Math.max(0, from + by), 0, moved);
        setShapes(next);
    };
    /** Drawing units for a pixel on screen. */
    const scale = () => canvas.w / svg.current!.clientWidth;
    const onKeyDown = (event: KeyboardEvent) => {
        if (!shape || event.target != svg.current) return;
        const by = event.shiftKey ? 10 : 1, step = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[event.key];
        if (step) change(shape.id, { x: shape.x + step[0], y: shape.y + step[1] });
        else if (event.key == "Delete" || event.key == "Backspace") remove();
        else if (event.key == "Escape") setSelected(null);
        else return;
        event.preventDefault();
    };
    const source = () => toSvg(shapes, canvas.w, canvas.h);
    const frame = shape && { x: Math.min(shape.x, shape.x + widthOf(shape)), y: Math.min(shape.y, shape.y + shape.h), width: Math.abs(widthOf(shape)), height: Math.abs(shape.h) };
    const color = (label: string, value: string, set: (value: string) => void) => <FieldRow label={label}>{id => <input id={id} type="color" value={value} onChange={event => set(event.target.value)} />}</FieldRow>;
    return (
        <Tool title="SVG designer" hint="Click a shape to select it, drag to move it, and use the arrow keys for small steps.">
            <div className="row">
                {KINDS.map(({ kind, label, icon, w, h }) => <Button key={kind} icon={icon} onClick={() => add({ kind, x: 30 + shapes.length % 8 * 15, y: 30 + shapes.length % 8 * 15, w, h, fill: kind == "text" ? "#333333" : "#4daafc", stroke: "#1f4e79", strokeWidth: kind == "line" ? 3 : 0, text: "Text" })}>{label}</Button>)}
                <span className="spacer" />
                <IconButton icon="arrow-up" label="Bring forward" disabled={!shape} onClick={() => layer(1)} /><IconButton icon="arrow-down" label="Send backward" disabled={!shape} onClick={() => layer(-1)} />
                <IconButton icon="files" label="Duplicate" disabled={!shape} onClick={() => add({ ...shape!, x: shape!.x + 15, y: shape!.y + 15 })} /><IconButton icon="trash" danger label="Delete" disabled={!shape} onClick={remove} />
            </div>
            <div className="stage">
                <svg ref={svg} className="drawing" tabIndex={0} role="application" aria-label="Drawing" viewBox={`0 0 ${canvas.w} ${canvas.h}`} style={{ width: canvas.w, aspectRatio: `${canvas.w} / ${canvas.h}` }} onKeyDown={onKeyDown} onPointerDown={() => setSelected(null)}>
                    {shapes.map(item => {
                        const { tag, attributes, text } = elementOf(item);
                        return createElement(tag, {
                            ...attributes, key: item.id, onPointerDown: (event: PointerEvent<SVGElement>) => {
                                const by = scale();
                                setSelected(item.id);
                                svg.current!.focus();
                                drag(event, (dx, dy) => change(item.id, { x: Math.round(item.x + dx * by), y: Math.round(item.y + dy * by) }));
                            },
                        }, text);
                    })}
                    {shape && frame && <>
                        <rect className="frame" {...frame} />
                        <rect className="grip" x={shape.x + widthOf(shape) - 5} y={shape.y + shape.h - 5} width={10} height={10} onPointerDown={event => {
                            const by = scale(), least = shape.kind == "line" ? -Infinity : 1;
                            drag(event, (dx, dy) => change(shape.id, { w: Math.max(least, Math.round(shape.w + dx * by)), h: Math.max(least, Math.round(shape.h + dy * by)) }));
                        }} />
                    </>}
                </svg>
            </div>
            <div className="row end">
                {shape ? <>
                    {shape.kind == "text" && <FieldRow label="Text">{id => <Input id={id} value={shape.text} onChange={text => change(shape.id, { text })} />}</FieldRow>}
                    {shape.kind != "line" && <>
                        {shape.kind != "text" && <Checkbox label="Filled" checked={shape.fill != "none"} onChange={on => change(shape.id, { fill: on ? "#4daafc" : "none", ...!on && !shape.strokeWidth && { strokeWidth: 2 } })} />}
                        {shape.fill != "none" && color("Fill", shape.fill, fill => change(shape.id, { fill }))}
                    </>}
                    {shape.kind != "text" && <>{color("Line", shape.stroke, stroke => change(shape.id, { stroke }))}<NumberField label="Line width" min={0} max={100} value={shape.strokeWidth} onChange={value => change(shape.id, { strokeWidth: Math.max(0, value) })} /></>}
                    {shape.kind != "text" && <NumberField label="Width" value={shape.w} onChange={w => change(shape.id, { w: shape.kind == "line" ? w : Math.max(1, w) })} />}
                    <NumberField label={shape.kind == "text" ? "Text size" : "Height"} value={shape.h} onChange={h => change(shape.id, { h: shape.kind == "line" ? h : Math.max(1, h) })} />
                </> : <><NumberField label="Drawing width" min={10} max={4000} value={canvas.w} onChange={w => setCanvas({ ...canvas, w: Math.max(10, w) })} /><NumberField label="Drawing height" min={10} max={4000} value={canvas.h} onChange={h => setCanvas({ ...canvas, h: Math.max(10, h) })} /></>}
            </div>
            <div className="row">
                <Button kind="primary" icon="save" disabled={!shapes.length} onClick={() => dispatch(saveText("drawing.svg", source()))}>Save as SVG</Button>
                <Button icon="copy" disabled={!shapes.length} onClick={() => dispatch(copy(source()))}>Copy SVG</Button>
                <Button icon="file-media" disabled={!shapes.length} onClick={() => toPng(source(), canvas.w * 2).then(url => dispatch(saveImage("drawing.png", url)))}>Save as PNG</Button>
            </div>
        </Tool>
    );
}
