import { useId, useState, type PointerEvent, type ReactNode } from "react";
import { useAppDispatch } from "../../app/store";
import { toast } from "../../app/toasts";
import { Button, FieldRow, Icon, IconButton } from "../../ui";
import { cx } from "../../ui/cx";
import { copy } from "./slice";

/** A result with its copy button. Long ones are cut on screen only. */
export function Result({ label, value }: { label: string; value: string }) {
    const dispatch = useAppDispatch();
    return (
        <div className="result-line">
            <span>{label}</span><code>{value.length > 600 ? value.slice(0, 600) + "…" : value}</code>
            <IconButton icon="copy" label={`Copy ${label}`} disabled={!value} onClick={() => dispatch(copy(value))} />
        </div>
    );
}

export interface Picture { name: string; type: string; bytes: number; url: string; image: HTMLImageElement }

export const loadImage = (url: string) => new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("This is not an image that can be shown."));
    image.src = url;
});
const asDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
});

/** Drop a file on it, or click to choose one. */
export function PicturePicker({ accept = "image/*", current, onPick }: { accept?: string; current?: string; onPick: (picture: Picture) => void }) {
    const dispatch = useAppDispatch();
    const id = useId();
    const [over, setOver] = useState(false);
    const read = async (file?: File) => {
        if (!file) return;
        try {
            const url = await asDataUrl(file);
            onPick({ name: file.name.replace(/\.\w+$/, ""), type: file.type, bytes: file.size, url, image: await loadImage(url) });
        } catch (error) { dispatch(toast((error as Error).message, "error")); }
    };
    return (
        <label htmlFor={id} className={cx("drop", over && "over")} onDragOver={event => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={event => { event.preventDefault(); setOver(false); void read(event.dataTransfer.files[0]); }}>
            <Icon name="file-media" /><span>{current ?? "Drop an image here, or click to choose one"}</span>
            <input id={id} type="file" accept={accept} onChange={event => { void read(event.target.files?.[0]); event.target.value = ""; }} />
        </label>
    );
}

export function draw(image: CanvasImageSource, width: number, height: number, paint: (context: CanvasRenderingContext2D) => void = context => context.drawImage(image, 0, 0, width, height)) {
    const canvas = Object.assign(document.createElement("canvas"), { width, height });
    const context = canvas.getContext("2d")!;
    context.imageSmoothingQuality = "high";
    paint(context);
    return canvas;
}
/** Jpeg has no transparency: white behind it. */
export function encode(canvas: HTMLCanvasElement, format: string): string {
    if (format != "jpeg") return canvas.toDataURL(`image/${format}`, .92);
    return draw(canvas, canvas.width, canvas.height, context => {
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(canvas, 0, 0);
    }).toDataURL("image/jpeg", .92);
}
export const FORMATS = ["png", "jpeg", "webp"].map(value => ({ value, label: value.toUpperCase() }));

/** Follows the pointer from here until it is released. */
export function drag(down: PointerEvent<HTMLElement | SVGElement>, move: (dx: number, dy: number) => void) {
    if (down.button) return;
    const element = down.currentTarget as HTMLElement, { clientX, clientY } = down;
    down.stopPropagation();
    element.setPointerCapture(down.pointerId);
    element.onpointermove = event => move(event.clientX - clientX, event.clientY - clientY);
    element.onpointerup = element.onpointercancel = () => { element.onpointermove = null; };
}

export function NumberField({ label, value, onChange, min, max }: { label: string; value: number; onChange: (value: number) => void; min?: number; max?: number }) {
    return <FieldRow label={label}>{id => <input id={id} className="input number" type="number" min={min} max={max} value={Math.round(value)} onChange={event => { if (event.target.value) onChange(Number(event.target.value)); }} />}</FieldRow>;
}

/** Buttons of which one is on. */
export function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: readonly { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
    return (
        <div className="choice" role="group" aria-label={label}>
            {options.map(option => <Button key={option.value} aria-pressed={option.value == value} onClick={() => onChange(option.value)}>{option.label}</Button>)}
        </div>
    );
}

export const Tool = ({ title, children, hint }: { title: string; hint?: ReactNode; children: ReactNode }) => <><header><h1>{title}</h1>{hint && <p>{hint}</p>}</header>{children}</>;
