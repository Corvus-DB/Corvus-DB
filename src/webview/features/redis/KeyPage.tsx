import { useEffect, useMemo, useState } from "react";
import "./redis.css";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Button, DataTable, Dialog, Empty, FieldRow, IconButton, Input, Progress, Select, useConfirm, type TableColumn } from "../../ui";
import type { HashEntry, RedisKey } from "./slice";

const formatted = (text: string) => { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return null; } };

export default function KeyPage() {
    const key = useAppSelector(state => state.redis.key);
    return key ? <KeyView key={key.name} redisKey={key} /> : <Progress />;
}

function KeyView({ redisKey: key }: { redisKey: RedisKey }) {
    const dispatch = useAppDispatch();
    const [name, setName] = useState(key.name);
    const [ttl, setTtl] = useState(String(key.ttl));
    const [ask, question] = useConfirm();
    useEffect(() => setTtl(String(key.ttl)), [key]);
    return (
        <main className="page">
            <header>
                <span className="badge">{key.type}</span>
                <form className="with-button key-name" onSubmit={event => { event.preventDefault(); if (name != key.name) dispatch(toHost("rename", { key: { name: key.name, newName: name } })); }}>
                    <Input aria-label="Key" value={name} onChange={setName} />
                    <Button type="submit" disabled={!name || name == key.name}>Rename</Button>
                </form>
                <form className="with-button" onSubmit={event => { event.preventDefault(); dispatch(toHost("ttl", { key: { name: key.name, ttl: Number(ttl) } })); }}>
                    <label className="with-button ttl">TTL <Input type="number" value={ttl} onChange={setTtl} title="Seconds until the key expires, -1 for never" /></label>
                    <Button type="submit" disabled={!ttl || Number(ttl) == key.ttl}>Set</Button>
                </form>
                <span className="spacer" />
                <IconButton icon="refresh" label="Refresh" onClick={() => dispatch(toHost("refresh"))} />
                <IconButton icon="trash" danger label="Delete key" onClick={() => ask({ title: "Delete key", text: `Delete ${key.name}? This cannot be undone.`, submitLabel: "Delete", onConfirm: () => dispatch(toHost("del", { key: { name: key.name } })) })} />
            </header>
            {key.type == "string" ? <StringValue redisKey={key} /> : <Collection redisKey={key} />}
            {question}
        </main>
    );
}

function StringValue({ redisKey: key }: { redisKey: Extract<RedisKey, { type: "string" }> }) {
    const dispatch = useAppDispatch();
    const [format, setFormat] = useState<string>(() => /^\s*[[{]/.test(key.content ?? "") && formatted(key.content) ? "json" : "text");
    const [draft, setDraft] = useState<string | null>(null);
    useEffect(() => setDraft(null), [key]);
    const text = draft ?? (format == "json" ? formatted(key.content) ?? key.content : key.content) ?? "";
    return (
        <>
            <textarea className="input key-value" aria-label="Value" value={text} spellCheck={false} onChange={event => setDraft(event.target.value)} />
            <div className="toolbar">
                <Button kind="primary" icon="save" disabled={draft == null || draft == key.content} onClick={() => dispatch(toHost("update", { key: { name: key.name, type: key.type, content: draft } }))}>Save</Button>
                <span><Select aria-label="Format" value={format} disabled={draft != null} onChange={setFormat} options={[{ value: "text", label: "As stored" }, { value: "json", label: "Formatted JSON" }]} /></span>
                <span className="muted">{(key.content ?? "").length.toLocaleString()} characters</span>
            </div>
        </>
    );
}

type Item = { key?: string; value: string };

function Collection({ redisKey: key }: { redisKey: Exclude<RedisKey, { type: "string" }> }) {
    const dispatch = useAppDispatch();
    const [form, setForm] = useState<Item | null>(null);
    const hash = key.type == "hash";
    const rows = useMemo<Item[]>(() => hash ? key.content as HashEntry[] : (key.content as string[]).map(value => ({ value })), [hash, key.content]);
    const columns: TableColumn<Item>[] = [
        ...hash ? [{ id: "key", label: "Field", value: (row: Item) => row.key }] : [],
        { id: "value", label: "Value", value: row => row.value },
        {
            id: "actions", label: "", width: "64px", render: row => (
                <span className="actions">
                    {hash && <IconButton icon="edit" label="Edit" onClick={() => setForm(row)} />}
                    <IconButton icon="trash" danger label="Delete" onClick={() => dispatch(toHost("deleteLine", hash ? row : row.value))} />
                </span>
            ),
        },
    ];
    return (
        <>
            <div className="toolbar"><Button kind="primary" icon="add" onClick={() => setForm({ value: "" })}>Add</Button><span className="muted">{rows.length.toLocaleString()} entries</span></div>
            <DataTable columns={columns} rows={rows} rowKey={(row, index) => row.key ?? index} empty={<Empty icon="inbox" title="Empty" />} />
            {form && (
                <Dialog title={form.key ? "Edit field" : `Add to ${key.type}`} submitLabel="Save" onClose={() => setForm(null)} onSubmit={() => { dispatch(toHost("add", form)); setForm(null); }}>
                    {hash && <FieldRow label="Field" required>{id => <Input id={id} required value={form.key} onChange={field => setForm({ ...form, key: field })} />}</FieldRow>}
                    <FieldRow label="Value">{id => <textarea id={id} className="input" rows={4} value={form.value} onChange={event => setForm({ ...form, value: event.target.value })} />}</FieldRow>
                </Dialog>
            )}
        </>
    );
}
