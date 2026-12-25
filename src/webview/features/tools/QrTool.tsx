import { useEffect, useRef, useState } from "react";
import { useAppDispatch } from "../../app/store";
import { Button, FieldRow, Notice } from "../../ui";
import { draw, NumberField, PicturePicker, Result, Tool, type Picture } from "./shared";
import { saveImage } from "./slice";

export default function QrTool() {
    const dispatch = useAppDispatch();
    const [text, setText] = useState(""), [size, setSize] = useState(256), [error, setError] = useState("");
    const [read, setRead] = useState<{ name: string; text: string | null } | null>(null);
    const canvas = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        if (!text) return;
        let current = true;
        import("qrcode-generator").then(({ default: qrcode }) => {
            if (!current || !canvas.current) return;
            qrcode.stringToBytes = value => [...new TextEncoder().encode(value)];
            const code = qrcode(0, "M");
            code.addData(text, "Byte");
            code.make();
            const count = code.getModuleCount(), dot = Math.max(1, Math.floor(size / (count + 8))), edge = Math.floor((size - dot * count) / 2), context = canvas.current.getContext("2d")!;
            canvas.current.width = canvas.current.height = size;
            context.fillStyle = "#fff";
            context.fillRect(0, 0, size, size);
            context.fillStyle = "#000";
            for (let row = 0; row < count; row++) for (let column = 0; column < count; column++) if (code.isDark(row, column)) context.fillRect(edge + column * dot, edge + row * dot, dot, dot);
            setError("");
        }).catch(() => { if (current) setError("This is too long for a QR code."); });
        return () => { current = false; };
    }, [text, size]);

    const decode = async ({ name, image }: Picture) => {
        const { default: jsQR } = await import("jsqr"), scale = Math.min(1, 2000 / Math.max(image.naturalWidth, image.naturalHeight));
        const width = Math.max(1, Math.round(image.naturalWidth * scale)), height = Math.max(1, Math.round(image.naturalHeight * scale));
        const { data } = draw(image, width, height).getContext("2d")!.getImageData(0, 0, width, height);
        setRead({ name, text: jsQR(data, width, height)?.data ?? null });
    };
    return (
        <Tool title="QR code">
            <section className="card">
                <header><h2>Make one</h2></header>
                <FieldRow label="Text or link" error={error}>{id => <textarea id={id} className="input" rows={3} value={text} onChange={event => setText(event.target.value)} />}</FieldRow>
                {text && !error && <canvas ref={canvas} className="qr" role="img" aria-label={`QR code of ${text}`} />}
                <div className="row end">
                    <NumberField label="Size in pixels" min={64} max={2048} value={size} onChange={value => setSize(Math.min(2048, Math.max(1, value)))} />
                    <Button kind="primary" icon="save" disabled={!text || !!error} onClick={() => dispatch(saveImage("qrcode.png", canvas.current!.toDataURL()))}>Save as PNG</Button>
                </div>
            </section>
            <section className="card">
                <header><h2>Read one</h2></header>
                <PicturePicker current={read?.name} onPick={decode} />
                {read && (read.text == null ? <Notice kind="error">No QR code was found in this image.</Notice> : <Result label="Content" value={read.text} />)}
            </section>
        </Tool>
    );
}
