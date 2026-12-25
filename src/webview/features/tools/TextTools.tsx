import { useState } from "react";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Button, Checkbox, FieldRow, Input, Select } from "../../ui";
import { byteSizes, CHARACTERS, encoders, localTime, parseColor, parseTime, password, rgbToHsl, shades, toHex, userName, type CharacterSet, type Encoding, type TimeUnit } from "./logic";
import { Choice, NumberField, Result, Tool } from "./shared";
import { copy } from "./slice";

export function Hash() {
    const dispatch = useAppDispatch();
    const result = useAppSelector(state => state.tools.hashes);
    const [text, setText] = useState("");
    return (
        <Tool title="Hash">
            <FieldRow label="Text">{id => <textarea id={id} className="input" rows={5} value={text} spellCheck={false} onChange={event => { setText(event.target.value); dispatch(toHost("hash", event.target.value)); }} />}</FieldRow>
            <div className="row"><Button icon="file" onClick={() => { setText(""); dispatch(toHost("hashFile")); }}>Hash a file…</Button>{result?.source && <span>{result.source}</span>}</div>
            {result && <div className="results-list">{Object.entries(result.hashes).map(([name, value]) => <Result key={name} label={name} value={value} />)}</div>}
        </Tool>
    );
}

const ENCODINGS: { value: Encoding; label: string }[] = [{ value: "base64", label: "Base64" }, { value: "url", label: "URL" }, { value: "unicode", label: "Unicode" }];

/** Two boxes: typing in one fills the other. */
export function Encode() {
    const dispatch = useAppDispatch();
    const [kind, setKind] = useState<Encoding>("base64");
    const [plain, setPlain] = useState(""), [encoded, setEncoded] = useState(""), [error, setError] = useState(false);
    const fromPlain = (text: string, by = kind) => {
        setPlain(text);
        setError(false);
        try { setEncoded(encoders[by].encode(text)); } catch { setEncoded(""); } // half of a surrogate pair
    };
    const fromEncoded = (text: string) => {
        setEncoded(text);
        try { setPlain(encoders[kind].decode(text)); setError(false); } catch { setError(true); }
    };
    return (
        <Tool title="Encode and decode">
            <Choice label="Encoding" options={ENCODINGS} value={kind} onChange={next => { setKind(next); fromPlain(plain, next); }} />
            <FieldRow label="Plain text">{id => <textarea id={id} className="input" rows={6} value={plain} spellCheck={false} onChange={event => fromPlain(event.target.value)} />}</FieldRow>
            <FieldRow label="Encoded" error={error ? "This cannot be decoded." : undefined}>{id => <textarea id={id} className="input" rows={6} value={encoded} spellCheck={false} onChange={event => fromEncoded(event.target.value)} />}</FieldRow>
            <div className="row"><Button icon="copy" disabled={!plain} onClick={() => dispatch(copy(plain))}>Copy plain text</Button><Button icon="copy" disabled={!encoded} onClick={() => dispatch(copy(encoded))}>Copy encoded</Button></div>
        </Tool>
    );
}

const SETS: { id: CharacterSet; label: string }[] = [{ id: "lower", label: "a–z" }, { id: "upper", label: "A–Z" }, { id: "digits", label: "Digits" }, { id: "symbols", label: "Symbols" }];

export function Random() {
    const [length, setLength] = useState(20), [sets, setSets] = useState(SETS.map(({ id }) => id));
    const [name, setName] = useState(userName), [secret, setSecret] = useState(() => password(length, sets)), [uuid, setUuid] = useState(() => crypto.randomUUID() as string);
    const change = (nextLength: number, nextSets: CharacterSet[]) => { setLength(nextLength); setSets(nextSets); setSecret(password(Math.min(256, nextLength), nextSets)); };
    return (
        <Tool title="Random values" hint="From the random numbers meant for secrets. Letters and digits that look alike are left out of passwords.">
            <div className="results-list"><Result label="User name" value={name} /><Result label="Password" value={secret} /><Result label="UUID" value={uuid} /></div>
            <div className="row end">
                <NumberField label="Password length" min={1} max={256} value={length} onChange={value => change(value, sets)} />
                {SETS.map(({ id, label }) => <Checkbox key={id} label={<span title={CHARACTERS[id]}>{label}</span>} checked={sets.includes(id)} onChange={on => change(length, SETS.map(set => set.id).filter(set => set == id ? on : sets.includes(set)))} />)}
            </div>
            <div><Button kind="primary" icon="refresh" onClick={() => { setName(userName()); change(length, sets); setUuid(crypto.randomUUID()); }}>New values</Button></div>
        </Tool>
    );
}

export function Time() {
    const [text, setText] = useState(() => String(Math.floor(Date.now() / 1000))), [unit, setUnit] = useState<TimeUnit>("auto"), [zone, setZone] = useState("local");
    const date = parseTime(text, unit, zone == "utc");
    return (
        <Tool title="Timestamp">
            <div className="row end">
                <FieldRow label="A timestamp or a date" error={text && !date ? "This is neither a number nor a date." : undefined}>{id => <Input id={id} value={text} placeholder="1700000000 or 2026-01-31 12:00:00" onChange={setText} />}</FieldRow>
                <FieldRow label="A number is in">{id => <Select id={id} value={unit} onChange={value => setUnit(value as TimeUnit)} options={[{ value: "auto", label: "Either (by its length)" }, { value: "s", label: "Seconds" }, { value: "ms", label: "Milliseconds" }]} />}</FieldRow>
                <FieldRow label="A date is in">{id => <Select id={id} value={zone} onChange={setZone} options={[{ value: "local", label: "Local time" }, { value: "utc", label: "UTC" }]} />}</FieldRow>
                <Button icon="watch" onClick={() => setText(String(unit == "ms" ? Date.now() : Math.floor(Date.now() / 1000)))}>Now</Button>
            </div>
            {date && <div className="results-list">
                <Result label="Local time" value={localTime(date)} />
                <Result label="UTC" value={date.toISOString().replace("T", " ").replace(/\.\d+Z$/, "")} />
                <Result label="ISO 8601" value={date.toISOString()} />
                <Result label="Seconds" value={String(Math.floor(date.getTime() / 1000))} />
                <Result label="Milliseconds" value={String(date.getTime())} />
            </div>}
        </Tool>
    );
}

export function Size() {
    const [text, setText] = useState("1048576");
    const bytes = Number(text), known = text.trim() != "" && Number.isFinite(bytes) && bytes >= 0, sizes = byteSizes(known ? bytes : 0);
    return (
        <Tool title="Byte size">
            <FieldRow label="Bytes" error={text && !known ? "Enter a number of bytes." : undefined}>{id => <Input id={id} inputMode="numeric" value={text} onChange={setText} />}</FieldRow>
            {known && <div className="results-list"><Result label="Decimal (1000)" value={sizes.decimal} /><Result label="Binary (1024)" value={sizes.binary} /></div>}
        </Tool>
    );
}

export function Color() {
    const dispatch = useAppDispatch();
    const [text, setText] = useState("#0078d4");
    const [last, setLast] = useState(() => parseColor(text)!), hex = toHex(last), [h, s, l] = rgbToHsl(last);
    const change = (next: string) => { setText(next); setLast(parseColor(next) ?? last); };
    return (
        <Tool title="Colors">
            <div className="row end">
                <input type="color" aria-label="Pick a color" value={hex} onChange={event => change(event.target.value)} />
                <FieldRow label="Color" error={parseColor(text) ? undefined : "Write it as #0af, #00aaff, rgb(0, 170, 255) or hsl(200, 100%, 50%)."}>{id => <Input id={id} value={text} onChange={change} />}</FieldRow>
            </div>
            <div className="results-list"><Result label="Hex" value={hex} /><Result label="RGB" value={`rgb(${last.join(", ")})`} /><Result label="HSL" value={`hsl(${h}, ${s}%, ${l}%)`} /></div>
            <h2>Tints and shades</h2>
            <div className="swatches">
                {shades(last).map((color, index) => <button key={index} type="button" title={`Copy ${toHex(color)}`} onClick={() => dispatch(copy(toHex(color)))}><span style={{ background: toHex(color) }} />{toHex(color)}</button>)}
            </div>
        </Tool>
    );
}
