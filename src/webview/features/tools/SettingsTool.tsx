import { useEffect, useState } from "react";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Button, Checkbox, FieldRow, Select } from "../../ui";
import { labelOf } from "./logic";
import { Tool } from "./shared";
import type { Setting } from "./slice";

export default function SettingsTool() {
    const dispatch = useAppDispatch();
    const sections = useAppSelector(state => state.tools.settings);
    return (
        <Tool title="Settings" hint="Changes are saved at once, for every window.">
            {sections.map(({ title, settings }) => (
                <section key={title} className="card">
                    <header>
                        <h2>{title}</h2>
                        <Button icon="discard" disabled={settings.every(({ value, standard }) => value === standard)} onClick={() => dispatch(toHost("reset", settings.map(({ key }) => key)))}>Reset</Button>
                    </header>
                    <div className="settings">{settings.map(setting => <SettingRow key={setting.key} setting={setting} onChange={value => dispatch(toHost("set", { key: setting.key, value }))} />)}</div>
                </section>
            ))}
            <div><Button icon="settings" onClick={() => dispatch(toHost("moreSettings"))}>More in VS Code's settings</Button></div>
        </Tool>
    );
}

function SettingRow({ setting: { key, type, options, description, value, minimum, maximum }, onChange }: { setting: Setting; onChange: (value: Setting["value"]) => void }) {
    const label = labelOf(key);
    if (type == "boolean") return <div className="field"><Checkbox label={<strong>{label}</strong>} checked={!!value} onChange={onChange} /><small className="indent">{description}</small></div>;
    return (
        <FieldRow label={label} hint={description}>
            {id => options ? <Select id={id} value={String(value)} onChange={onChange} options={options.map(option => ({ value: option, label: option[0].toUpperCase() + option.slice(1) }))} />
                : type == "string" ? <input key={String(value)} id={id} className="input" defaultValue={String(value)} spellCheck={false} onBlur={event => { if (event.target.value != value) onChange(event.target.value); }} />
                : <NumberInput id={id} value={Number(value)} min={minimum} max={maximum} onChange={onChange} />}
        </FieldRow>
    );
}

/** Saves when it is left, not on every digit. */
function NumberInput({ id, value, min = 1, max, onChange }: { id: string; value: number; min?: number; max?: number; onChange: (value: number) => void }) {
    const [text, setText] = useState(String(value));
    useEffect(() => setText(String(value)), [value]);
    const commit = () => {
        const next = text ? Math.min(max ?? Infinity, Math.max(min, Math.round(Number(text)))) : value;
        setText(String(next));
        if (next != value) onChange(next);
    };
    return <input id={id} className="input number" type="number" min={min} max={max} value={text} onChange={event => setText(event.target.value)} onBlur={commit} onKeyDown={event => { if (event.key == "Enter") commit(); }} />;
}
