import { useState } from "react";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Button, Checkbox, FieldRow, IconButton, Input, Notice, Select } from "../../ui";
import { byteSizes, fitBox, type Box } from "./logic";
import { Choice, drag, draw, encode, FORMATS, loadImage, NumberField, PicturePicker, Result, Tool, type Picture } from "./shared";
import { compress, compressCleared, saveImage } from "./slice";

const sizeOf = ({ image, bytes }: Picture) => `${image.naturalWidth} × ${image.naturalHeight}, ${byteSizes(bytes).decimal}`;
const RATIOS = ["Free", "1:1", "4:3", "16:9", "3:2"].map(label => ({ value: label, label }));
const ratioOf = (text: string) => { const [w, h] = text.split(":").map(Number); return h ? w / h : null; };
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

export function Crop() {
    const dispatch = useAppDispatch();
    const [picture, setPicture] = useState<Picture | null>(null), [ratio, setRatio] = useState("Free"), [format, setFormat] = useState("png");
    const [box, setBox] = useState<Box>({ x: 0, y: 0, w: 1, h: 1 });
    const width = picture?.image.naturalWidth ?? 1, height = picture?.image.naturalHeight ?? 1;
    const fit = (next: Box, by = ratio) => setBox(fitBox(next, ratioOf(by), width, height));
    /** The largest box in the middle. */
    const start = (image: HTMLImageElement, by: string) => {
        const { naturalWidth: w, naturalHeight: h } = image, { w: boxW, h: boxH } = fitBox({ x: 0, y: 0, w, h }, ratioOf(by), w, h);
        setBox({ x: Math.round((w - boxW) / 2), y: Math.round((h - boxH) / 2), w: boxW, h: boxH });
    };
    const rotate = async (quarter: 1 | -1) => {
        const canvas = draw(picture!.image, height, width, context => {
            context.translate(height / 2, width / 2);
            context.rotate(quarter * Math.PI / 2);
            context.drawImage(picture!.image, -width / 2, -height / 2);
        });
        const url = canvas.toDataURL(), image = await loadImage(url);
        setPicture({ ...picture!, url, image });
        start(image, ratio);
    };
    const resize = (from: Box, right: number, bottom: number, dx: number, dy: number) => {
        const [endX, endY] = [from.x + from.w, from.y + from.h];
        const { w, h } = fitBox({ x: 0, y: 0, w: from.w + right * dx, h: from.h + bottom * dy }, ratioOf(ratio), right > 0 ? width - from.x : endX, bottom > 0 ? height - from.y : endY);
        setBox({ x: right > 0 ? from.x : endX - w, y: bottom > 0 ? from.y : endY - h, w, h });
    };
    /** Image pixels for one on screen. */
    const scale = (element: Element) => width / element.closest(".crop")!.clientWidth;
    const save = () => dispatch(saveImage(`${picture!.name}-cropped.${format}`, encode(draw(picture!.image, box.w, box.h, context => context.drawImage(picture!.image, -box.x, -box.y)), format)));
    return (
        <Tool title="Crop and rotate">
            <PicturePicker current={picture ? `${picture.name}, ${width} × ${height}` : undefined} onPick={next => { setPicture(next); start(next.image, ratio); }} />
            {picture && <>
                <div className="row">
                    <Choice label="Shape" options={RATIOS} value={ratio} onChange={next => { setRatio(next); start(picture.image, next); }} />
                    <IconButton icon="discard" label="Rotate left" onClick={() => rotate(-1)} /><IconButton icon="redo" label="Rotate right" onClick={() => rotate(1)} />
                </div>
                <div className="stage"><div className="crop">
                    <img src={picture.url} alt={picture.name} draggable={false} />
                    <div className="crop-box" style={{ left: `${box.x / width * 100}%`, top: `${box.y / height * 100}%`, width: `${box.w / width * 100}%`, height: `${box.h / height * 100}%` }}
                        onPointerDown={event => { const by = scale(event.currentTarget); drag(event, (dx, dy) => fit({ ...box, x: box.x + dx * by, y: box.y + dy * by })); }}>
                        {CORNERS.map(([right, bottom]) => <span key={`${right}${bottom}`} className="handle" style={{ left: right > 0 ? "100%" : 0, top: bottom > 0 ? "100%" : 0, cursor: right == bottom ? "nwse-resize" : "nesw-resize" }}
                            onPointerDown={event => { const by = scale(event.currentTarget); drag(event, (dx, dy) => resize(box, right, bottom, dx * by, dy * by)); }} />)}
                    </div>
                </div></div>
                <div className="row end">
                    <NumberField label="Left" value={box.x} onChange={x => fit({ ...box, x })} /><NumberField label="Top" value={box.y} onChange={y => fit({ ...box, y })} />
                    <NumberField label="Width" value={box.w} onChange={w => fit({ ...box, w })} />
                    <NumberField label="Height" value={box.h} onChange={h => { const by = ratioOf(ratio); fit(by ? { ...box, w: h * by } : { ...box, h }); }} />
                    <Format value={format} onChange={setFormat} /><Button kind="primary" icon="save" onClick={save}>Save</Button>
                </div>
            </>}
        </Tool>
    );
}

const Format = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => <FieldRow label="Format">{id => <Select id={id} value={value} onChange={onChange} options={FORMATS} />}</FieldRow>;

export function Resize() {
    const dispatch = useAppDispatch();
    const [picture, setPicture] = useState<Picture | null>(null), [size, setSize] = useState({ w: 1, h: 1 }), [keep, setKeep] = useState(true), [format, setFormat] = useState("png");
    const change = (w: number | null, h: number | null) => {
        const { naturalWidth, naturalHeight } = picture!.image, limit = (value: number) => Math.min(16384, Math.max(1, Math.round(value))); // as large as a canvas gets
        setSize({ w: limit(w ?? (keep ? h! * naturalWidth / naturalHeight : size.w)), h: limit(h ?? (keep ? w! * naturalHeight / naturalWidth : size.h)) });
    };
    return (
        <Tool title="Resize">
            <PicturePicker current={picture ? `${picture.name}, ${sizeOf(picture)}` : undefined} onPick={next => { setPicture(next); setSize({ w: next.image.naturalWidth || 300, h: next.image.naturalHeight || 150 }); }} />
            {picture && <>
                <div className="stage"><img src={picture.url} alt={picture.name} style={{ width: size.w, aspectRatio: `${size.w} / ${size.h}` }} /></div>
                <div className="row end">
                    <NumberField label="Width" min={1} value={size.w} onChange={w => change(w, null)} /><NumberField label="Height" min={1} value={size.h} onChange={h => change(null, h)} />
                    <Checkbox label="Keep the proportions" checked={keep} onChange={on => { setKeep(on); if (on) setSize({ w: size.w, h: Math.max(1, Math.round(size.w * picture.image.naturalHeight / picture.image.naturalWidth)) }); }} />
                    <Format value={format} onChange={setFormat} />
                    <Button kind="primary" icon="save" onClick={() => dispatch(saveImage(`${picture.name}-${size.w}x${size.h}.${format}`, encode(draw(picture.image, size.w, size.h), format)))}>Save</Button>
                </div>
            </>}
        </Tool>
    );
}

export function Convert() {
    const [picture, setPicture] = useState<Picture | null>(null);
    return (
        <Tool title="Image as text" hint="Put a small image straight into a page or style sheet.">
            <PicturePicker current={picture ? `${picture.name}, ${sizeOf(picture)}` : undefined} onPick={setPicture} />
            {picture && <>
                <div className="stage"><img src={picture.url} alt={picture.name} /></div>
                <div className="results-list">
                    <Result label="Base64" value={picture.url.slice(picture.url.indexOf(",") + 1)} /><Result label="Data URL" value={picture.url} />
                    <Result label="CSS" value={`background-image: url("${picture.url}");`} />
                    <Result label="HTML" value={`<img src="${picture.url}" width="${picture.image.naturalWidth}" height="${picture.image.naturalHeight}" alt="">`} />
                </div>
            </>}
        </Tool>
    );
}

export function Compress() {
    const dispatch = useAppDispatch();
    const { hasTinyKey, compressing, compressed } = useAppSelector(state => state.tools);
    const [picture, setPicture] = useState<Picture | null>(null), [key, setKey] = useState("");
    const smaller = compressed ? Math.floor(compressed.length * 3 / 4) : 0;
    const saveKey = (value: string) => { dispatch(toHost("tinyKey", value)); setKey(""); };
    return (
        <Tool title="Compress" hint="By TinyPNG, with your own key. The image is sent to tinify.com when you press Compress.">
            <section className="card">
                {hasTinyKey ? <div className="row"><span>Your key is kept in VS Code's secret storage.</span><span className="spacer" /><Button icon="trash" onClick={() => saveKey("")}>Forget it</Button></div> : (
                    <form className="row end" onSubmit={event => { event.preventDefault(); if (key.trim()) saveKey(key.trim()); }}>
                        <FieldRow label="TinyPNG key" hint="A free one is at tinify.com/developers.">{id => <Input id={id} type="password" value={key} onChange={setKey} />}</FieldRow>
                        <Button type="submit" kind="primary" disabled={!key.trim()}>Save key</Button>
                    </form>
                )}
            </section>
            <PicturePicker accept="image/png,image/jpeg,image/webp" current={picture ? `${picture.name}, ${sizeOf(picture)}` : undefined} onPick={next => { setPicture(next); dispatch(compressCleared()); }} />
            {picture && <>
                <div className="stage"><img src={compressed ? `data:${picture.type};base64,${compressed}` : picture.url} alt={picture.name} /></div>
                {compressed && <Notice kind="success">{byteSizes(picture.bytes).decimal} became {byteSizes(smaller).decimal}, {Math.round((1 - smaller / picture.bytes) * 100)}% less.</Notice>}
                <div className="row">
                    <Button kind={compressed ? "secondary" : "primary"} icon="file-zip" busy={compressing} disabled={!hasTinyKey} onClick={() => dispatch(compress(picture.url))}>Compress</Button>
                    {compressed && <Button kind="primary" icon="save" onClick={() => dispatch(saveImage(`${picture.name}-small.${picture.type.split("/")[1]}`, `,${compressed}`))}>Save</Button>}
                </div>
            </>}
        </Tool>
    );
}
