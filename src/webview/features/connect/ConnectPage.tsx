import { useEffect, useRef, type ReactNode } from "react";
import "./connect.css";
import { serverOf, DatabaseType, type Field } from "@/shared/servers";
import { canBeReadOnly, ENVIRONMENTS } from "@/shared/policy";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Button, Checkbox, FieldRow, IconButton, Input, Notice, Select } from "../../ui";
import { serverIcon } from "./icons";
import { ServerPicker } from "./ServerPicker";
import { fieldChanged, missingFields, sectionsOf, serverPicked, submit, valueAt } from "./slice";

export default function ConnectPage() {
    const dispatch = useAppDispatch();
    const { option, editing, busy, outcome, checked, sqliteInstalled, groups } = useAppSelector(state => state.connect);
    const server = serverOf(option.dbType), sections = sectionsOf(option);
    const missing = checked ? missingFields(option) : [];
    const form = useRef<HTMLFormElement>(null);
    useEffect(() => { form.current?.querySelector<HTMLElement>(".invalid .input")?.focus(); }, [checked]);

    const fields = (list: readonly Field[]) => <div className="fields">{list.map(field => <FormField key={field.key} field={field} missing={missing.includes(field.key)} />)}</div>;
    return (
        <main className="connect">
            {!editing && <ServerPicker active={option.dbType} onPick={type => dispatch(serverPicked(type))} />}
            <form ref={form} noValidate onSubmit={event => { event.preventDefault(); dispatch(submit("save")); }}>
                <div className="connect-body">
                    <header>
                        <img src={serverIcon(server.type)} alt="" />
                        <div><h1>{editing ? option.name || server.label : `Connect to ${server.label}`}</h1><p className="muted">{editing ? server.label : server.category}</p></div>
                    </header>
                    <div className="fields">
                        <FieldRow label="Name" hint="Shown in the tree, instead of the address">
                            {id => <Input id={id} value={option.name} placeholder={server.label} onChange={value => dispatch(fieldChanged({ key: "name", value }))} />}
                        </FieldRow>
                        <FieldRow label="Group" hint="A folder in the tree">
                            {id => <><Input id={id} value={option.group ?? ""} placeholder="None" list="groups" onChange={value => dispatch(fieldChanged({ key: "group", value }))} /><datalist id="groups">{groups.map(group => <option key={group} value={group} />)}</datalist></>}
                        </FieldRow>
                        <FieldRow label="Available in">
                            {id => <Select id={id} value={String(option.global)} onChange={value => dispatch(fieldChanged({ key: "global", value: value == "true" }))}
                                options={[{ value: "true", label: "Every workspace" }, { value: "false", label: "This workspace only" }]} />}
                        </FieldRow>
                        <FieldRow label="Environment" hint={option.environment == "production" ? "Every change is confirmed first" : "Marks it in the tree, the results and the status bar"}>
                            {id => <Select id={id} value={option.environment ?? ""} onChange={value => dispatch(fieldChanged({ key: "environment", value: value || null }))}
                                options={[{ value: "", label: "Not set" }, ...ENVIRONMENTS]} />}
                        </FieldRow>
                        {canBeReadOnly(option.dbType) && (
                            <div className="field switch">
                                <Checkbox label="Read-only" checked={!!option.readOnly} onChange={value => dispatch(fieldChanged({ key: "readOnly", value }))} />
                                <small>Refuses everything that changes something</small>
                            </div>
                        )}
                    </div>
                    {option.dbType == DatabaseType.SQLITE && !sqliteInstalled && (
                        <Notice kind="info">SQLite needs its command line tool, which was not found. <Button onClick={() => dispatch(toHost("installSqlite"))}>Install it</Button></Notice>
                    )}
                    <Section title="Server">{fields(sections.fields)}</Section>
                    {server.ssh && <Section title="SSH tunnel" switch="usingSSH" on={option.usingSSH}>{fields(sections.ssh)}</Section>}
                    {server.ssl && <Section title="TLS / SSL" switch="useSSL" on={option.useSSL}>{fields(sections.ssl)}</Section>}
                </div>
                <footer>
                    {missing.length > 0 && !outcome && <Notice kind="error">Fill in the marked fields.</Notice>}
                    {outcome && <Notice kind={outcome.kind}>{outcome.text}</Notice>}
                    <div className="toolbar">
                        <Button type="submit" kind="primary" icon="plug" busy={busy == "save"} disabled={!!busy}>{editing ? "Save and connect" : "Connect"}</Button>
                        <Button icon="beaker" busy={busy == "test"} disabled={!!busy} onClick={() => dispatch(submit("test"))}>Test</Button>
                        <span className="spacer" />
                        <Button onClick={() => dispatch(toHost("close"))}>Close</Button>
                    </div>
                </footer>
            </form>
        </main>
    );
}

/** `switch` is the option that turns the section on. */
function Section({ title, switch: key, on = true, children }: { title: string; switch?: string; on?: boolean; children: ReactNode }) {
    const dispatch = useAppDispatch();
    return (
        <section className="section">
            {key ? <Checkbox checked={on} onChange={value => dispatch(fieldChanged({ key, value }))} label={<h2>{title}</h2>} /> : <h2>{title}</h2>}
            {on && children}
        </section>
    );
}

function FormField({ field: { key, label, type = "text", placeholder, hint, required, wide, options = [] }, missing }: { field: Field; missing: boolean }) {
    const dispatch = useAppDispatch();
    const value = useAppSelector(state => valueAt(state.connect.option, key));
    const change = (next: string | number | boolean | null) => dispatch(fieldChanged({ key, value: next }));
    if (type == "switch") return <div className="field switch"><Checkbox label={label} checked={!!value} onChange={change} />{hint && <small>{hint}</small>}</div>;
    const text = value == null ? "" : String(value);
    return (
        <FieldRow label={label} required={required} hint={hint} wide={wide} error={missing ? "Required" : undefined}>
            {id => type == "select" ? <Select id={id} value={text} options={options} onChange={change} />
                : type == "number" ? <Input id={id} type="number" value={text} placeholder={placeholder} onChange={next => change(next == "" ? null : Number(next))} />
                    : type == "file" ? (
                        <span className="with-button">
                            <Input id={id} value={text} placeholder={placeholder ?? "Path"} onChange={change} />
                            <IconButton icon="folder-opened" label={`Choose ${label.toLowerCase()}`} onClick={() => dispatch(toHost("choose", { event: key }))} />
                        </span>
                    ) : <Input id={id} type={type} value={text} placeholder={placeholder} onChange={change} />}
        </FieldRow>
    );
}
