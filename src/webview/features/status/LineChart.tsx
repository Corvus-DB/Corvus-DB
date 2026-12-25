import { useState } from "react";
import type { Sample } from "@/shared/status";

export interface Series { id: string; label: string }

const number = (value: number) => value >= 1000 ? value.toLocaleString(undefined, { maximumFractionDigits: 0 }) : value.toLocaleString(undefined, { maximumFractionDigits: 1 });
/** The next of 1, 2, 5, 10, 20, ... */
const ceiling = (value: number) => {
    const power = 10 ** Math.floor(Math.log10(Math.max(value, 1)));
    return [1, 2, 5, 10].map(step => step * power).find(step => step >= value)!;
};

/** Lines over time. The legend carries the current values, the pointer reads older ones. */
export function LineChart({ title, unit, series, samples, length }: { title: string; unit: string; series: readonly Series[]; samples: readonly Sample[]; length: number }) {
    const [hovered, setHovered] = useState<number | null>(null);
    const top = ceiling(Math.max(...samples.flatMap(({ values }) => series.map(({ id }) => values[id] ?? 0)), 0));
    const x = (index: number) => 100 - (samples.length - 1 - index) * 100 / (length - 1); // new samples enter at the right
    const y = (value: number) => 100 - value / top * 100;
    const at = hovered != null && samples[hovered] ? hovered : null;
    const shown = samples[at ?? samples.length - 1];
    return (
        <figure className="chart">
            <figcaption><h3>{title}</h3><span className="muted">{at != null ? shown.time : unit}</span></figcaption>
            <ul className="legend">
                {series.map(({ id, label }, i) => <li key={id}><i style={{ background: `var(--series-${i + 1})` }} />{label} <strong>{shown ? number(shown.values[id] ?? 0) : "–"}</strong></li>)}
            </ul>
            <div className="plot" onPointerLeave={() => setHovered(null)} onPointerMove={event => {
                const { left, width } = event.currentTarget.getBoundingClientRect();
                const index = Math.round(samples.length - 1 - (100 - (event.clientX - left) / width * 100) * (length - 1) / 100);
                setHovered(Math.max(0, Math.min(samples.length - 1, index)));
            }}>
                <span className="scale" style={{ top: 0 }}>{number(top)}</span><span className="scale" style={{ top: "50%" }}>{number(top / 2)}</span>
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`${title}: ${series.map(({ id, label }) => `${label} ${shown ? number(shown.values[id] ?? 0) : "unknown"}`).join(", ")}`}>
                    {[0, 50, 100].map(line => <line key={line} className="grid-line" x1="0" x2="100" y1={line} y2={line} />)}
                    {series.map(({ id }, i) => <polyline key={id} style={{ stroke: `var(--series-${i + 1})` }} points={samples.map((sample, index) => `${x(index)},${y(sample.values[id] ?? 0)}`).join(" ")} />)}
                    {at != null && <line className="crosshair" x1={x(at)} x2={x(at)} y1="0" y2="100" />}
                </svg>
            </div>
        </figure>
    );
}
