import { lazy, Suspense } from "react";
import { describeBytes, isMoment, nowAs, pickable, withPicked, yesOrNo, type ColumnInput } from "@/shared/cells";
import { Checkbox, IconButton, Input, Progress, Select } from "../../ui";

const JsonEditor = lazy(() => import("./JsonEditor").then(module => ({ default: module.JsonEditor })));

interface ValueInputProps {
    id?: string; input: ColumnInput; label: string;
    /** Null is NULL, undefined is nothing: the server fills it in. */
    value: string | null | undefined;
    /** Bytes are only typed for a new row. */
    isNew?: boolean; readOnly?: boolean; autoFocus?: boolean;
    onChange: (value: string | undefined) => void;
}

/** Asks for a value in the way that fits its type. */
export function ValueInput({ id, input: { kind, choices, zoned, filled, empty, required, example }, label, value, isNew, readOnly, autoFocus, onChange }: ValueInputProps) {
    const disabled = filled == "always" || readOnly, shared = { id, "aria-label": label, "aria-required": required, disabled, autoFocus };
    const placeholder = value === null ? "NULL" : value === "" ? "empty text" : empty || example, some = value ?? "";

    if (kind == "bool" && yesOrNo(some || null) !== undefined) {
        const on = yesOrNo(some || null);
        return <span className="value-check"><Checkbox id={id} label={on == null ? placeholder || "not set" : on ? "true" : "false"} checked={!!on} indeterminate={on == null} disabled={disabled} onChange={next => onChange(choices![next ? 0 : 1])} /></span>;
    }
    if (kind == "choice" && choices?.length) return <Select {...shared} value={some} options={[{ value: "", label: placeholder || "–" }, ...(some && !choices.includes(some) ? [some, ...choices] : choices).map(choice => ({ value: choice, label: choice || "(empty)" }))]} onChange={next => onChange(next || undefined)} />;
    if (kind == "choices" && choices?.length) {
        const chosen = some.split(",");
        return <span className="value-choices" role="group" aria-label={label}>{value == null && <small className="muted">{placeholder}</small>}{choices.map((choice, i) => <Checkbox key={choice} id={i ? undefined : id} label={choice} checked={chosen.includes(choice)} disabled={disabled} onChange={on => onChange(choices.filter(one => one == choice ? on : chosen.includes(one)).join(","))} />)}</span>;
    }
    if (kind == "bytes" && !isNew) return <span id={id} className="value-bytes muted">{value == null ? "NULL" : describeBytes(value, kind) ?? value}</span>;
    if (kind == "json" || kind == "array") return <Suspense fallback={<Progress />}><JsonEditor id={id} label={label} value={some} readOnly={disabled} autoFocus={autoFocus} onChange={text => onChange(text.trim() ? text : undefined)} /></Suspense>;
    if (isMoment(kind)) {
        const picked = some ? pickable(kind, some) : { main: "", rest: "" };
        return (
            <span className="value-moment">
                {picked ? <><input {...shared} className="input" type={kind == "datetime" ? "datetime-local" : kind} step={kind == "date" ? undefined : 1} value={picked.main} onChange={event => onChange(event.target.value ? withPicked(kind, some, event.target.value) : undefined)} />{picked.rest && <small className="muted">{picked.rest}</small>}</>
                    : <Input {...shared} value={some} onChange={text => onChange(text || undefined)} />}
                {!disabled && <IconButton icon="watch" label={kind == "date" ? "Today" : "Now"} onClick={() => onChange(nowAs(kind, zoned))} />}
            </span>
        );
    }
    if (kind == "uuid") return <span className="value-moment"><Input {...shared} value={some} placeholder={placeholder} onChange={text => onChange(text || undefined)} />{!disabled && <IconButton icon="refresh" label="Generate a UUID" onClick={() => onChange(crypto.randomUUID())} />}</span>;
    const lines = Math.min(6, some.split("\n").length + Math.floor(some.length / 60));
    return <textarea {...shared} className="input" rows={Math.max(1, lines)} inputMode={kind == "number" ? "decimal" : undefined} placeholder={kind == "bytes" ? example : placeholder} value={some} spellCheck={false} onChange={event => onChange(event.target.value || (kind == "text" ? "" : undefined))} />;
}
