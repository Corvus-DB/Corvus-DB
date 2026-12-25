import "./design.css";
import { useEffect, useId, useState, type ReactNode } from "react";
import { asDefault, countChanges, withColumnName, withoutColumn, type ColumnDef, type Definition, type IndexColumn, type KeyDef } from "@/shared/definition";
import { serverOf } from "@/shared/servers";
import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Button, Checkbox, cx, Dialog, Empty, IconButton, Input, Notice, Progress, Select, Tabs, useConfirm } from "../../ui";
import { undoKey } from "../results/undo";
import { apply, changed, discarded, refresh, review, reviewClosed, stepped, targetOf, type DesignData } from "./slice";

type Section = "columns" | "indexes" | "keys" | "checks" | "ddl";
type Change = (draft: Definition, field?: string) => void;
interface Props { data: DesignData; draft: Definition; set: Change }

export default function DesignPage() {
    const dispatch = useAppDispatch(), { data, draft, busy, problem, review: statements, past, future, asleep } = useAppSelector(state => state.design);
    const [section, setSection] = useState<Section>("columns"), [ask, question] = useConfirm();
    useEffect(() => {
        const shortcut = (event: KeyboardEvent) => {
            const way = undoKey(event), save = (event.ctrlKey || event.metaKey) && event.key == "s";
            if (!way && !save) return;
            event.preventDefault();
            event.stopPropagation(); // VS Code would undo in a file
            if (document.querySelector("dialog[open]")) return;
            if (save) { (document.activeElement as HTMLElement | null)?.blur(); dispatch(review()); } else dispatch(stepped(way == "undo"));
        };
        addEventListener("keydown", shortcut, true);
        return () => removeEventListener("keydown", shortcut, true);
    }, [dispatch]);

    if (!data || !draft) return asleep && !busy && !problem ? <Empty icon="table" title={asleep}><Button kind="primary" onClick={() => dispatch(refresh())}>Open the connection and show this table</Button></Empty>
        : problem ? <main className="page"><Notice kind="error">{problem}</Notice><Button icon="refresh" onClick={() => dispatch(refresh())}>Try again</Button></main> : <Progress />;
    const { abilities, locked } = data, changes = countChanges(data.definition, draft), set: Change = (next, field) => dispatch(changed({ draft: next, field })), props = { data, draft, set };
    return (
        <main className="page design">
            <header>
                <div className="spacer title">
                    <Input className="name" aria-label="Name of the table" disabled={!!locked} value={draft.name} onChange={name => set({ ...draft, name }, "name")} />
                    {(abilities.comments || draft.comment) && <Input aria-label="Comment on the table" placeholder={locked ? "" : "Comment"} disabled={!!locked || !abilities.comments} value={draft.comment} onChange={comment => set({ ...draft, comment }, "comment")} />}
                </div>
                <span className={cx("environment", data.environment)}>{[data.label, data.place].filter(Boolean).join(" · ")}</span>
                <Button icon="table" title="Show the rows of this table" onClick={() => dispatch(toHost("rows"))}>Rows</Button>
                <IconButton icon="refresh" label="Read the table again" disabled={busy} onClick={() => changes ? ask({ title: "Read the table again", text: "The changes that are not saved go away.", submitLabel: "Discard them", onConfirm: () => dispatch(refresh()) }) : dispatch(refresh())} />
            </header>
            {busy && <Progress />}
            {locked && <Notice kind="info">{locked}</Notice>}
            {problem && !statements && <Notice kind="error" onClose={() => dispatch(reviewClosed())}>{problem}</Notice>}
            <div className="sections">
                <Tabs<Section> active={section} onChange={setSection} tabs={[
                    { id: "columns", label: "Columns", count: draft.columns.length },
                    ...abilities.indexes || draft.indexes.length ? [{ id: "indexes" as const, label: "Indexes", count: draft.indexes.length }] : [],
                    ...abilities.constraints ? [{ id: "keys" as const, label: "Foreign keys", count: draft.keys.length }, { id: "checks" as const, label: "Checks", count: draft.checks.length }] : [],
                    { id: "ddl", label: "SQL" },
                ]} />
                {!locked && <span className="toolbar">
                    <IconButton icon="discard" label="Undo (Ctrl+Z)" disabled={!past.length} onClick={() => dispatch(stepped(true))} />
                    <IconButton icon="redo" label="Redo (Ctrl+Shift+Z)" disabled={!future.length} onClick={() => dispatch(stepped(false))} />
                    {changes > 0 && <Button onClick={() => dispatch(discarded())}>Discard</Button>}
                    <Button kind="primary" icon="save" disabled={!changes} busy={busy} title="See the statements and save (Ctrl+S)" onClick={() => dispatch(review())}>{changes ? `Save ${changes} ${changes == 1 ? "change" : "changes"}…` : "Save…"}</Button>
                </span>}
            </div>
            {section == "columns" ? <Columns {...props} /> : section == "indexes" ? <Indexes {...props} /> : section == "keys" ? <Keys {...props} /> : section == "checks" ? <Checks {...props} /> : <Ddl {...props} changes={changes} />}
            {statements && <Review statements={statements} data={data} busy={busy} problem={problem} />}
            {question}
        </main>
    );
}

/** The statements that are about to run, exactly as they are sent. */
function Review({ statements, data, busy, problem }: { statements: string[]; data: DesignData; busy: boolean; problem: string | null }) {
    const dispatch = useAppDispatch(), text = statements.map(sql => `${sql};`).join("\n"), production = data.environment == "production", submit = production ? "Execute on production" : "Execute";
    const loses = statements.some(sql => /\bDROP COLUMN\b/i.test(sql));
    return (
        <Dialog wide title={`Change ${data.definition.name}`} submitLabel={submit} danger={production || loses} focusSubmit={!production && !loses} busy={busy} disabled={!statements.length} onClose={() => dispatch(reviewClosed())} onSubmit={() => dispatch(apply())}
            actions={<>
                <Button icon="copy" onClick={() => dispatch(toHost("copy", text))}>Copy</Button>
                <Button icon="go-to-file" onClick={() => dispatch(toHost("openText", text))}>Open in an editor</Button>
            </>}>
            {production && <Notice kind="error"><strong>This is production</strong>: {data.place}</Notice>}
            {problem && <Notice kind="error">{problem}</Notice>}
            {loses && <Notice kind="info">What is in a dropped column is lost.</Notice>}
            <p className="muted">{statements.length ? `${statements.length == 1 ? "This statement runs" : `These ${statements.length} statements run`} on ${data.place} when you press ${submit}.` : "There is nothing to run."}</p>
            <pre className="review" tabIndex={0}>{text}</pre>
        </Dialog>
    );
}

const without = <T,>(list: readonly T[], at: number) => list.filter((_, i) => i != at);
const swapped = <T,>(list: readonly T[], at: number, by: number) => { const next = [...list]; [next[at], next[at + by]] = [next[at + by], next[at]]; return next; };
/** Which row is new or different, for the mark at its start. */
const markOf = <T extends { was?: string }>(item: T, before: readonly T[]) => item.was == null ? "new" : JSON.stringify(before.find(({ was }) => was == item.was)) == JSON.stringify(item) ? undefined : "edited";
const plain = (values: readonly string[], more?: string) => [...new Set([...values, ...more ? [more] : []])].map(value => ({ value, label: value || "–" }));

function List({ head, empty, icon, add, children }: { head: string[]; empty: string; icon: string; add?: { label: string; run: () => void }; children: ReactNode[] }) {
    return <>
        {children.length ? <div className="table-wrap"><table className="table edit"><thead><tr>{head.map((label, i) => <th key={i} scope="col">{label}</th>)}</tr></thead><tbody>{children}</tbody></table></div> : <Empty icon={icon} title={empty} />}
        {add && <div><Button icon="add" onClick={add.run}>{add.label}</Button></div>}
    </>;
}

function Columns({ data: { definition, dbType, types, abilities, locked }, draft, set }: Props) {
    const list = useId(), { columns, primary } = draft, collates = columns.some(({ collation }) => collation);
    const change = (at: number, part: Partial<ColumnDef>, field?: string) => set({ ...draft, columns: columns.map((column, i) => i == at ? { ...column, ...part } : column) }, field && `${field} ${at}`);
    const setKey = (name: string, on: boolean) => set({ ...draft, primary: { ...primary, columns: on ? [...primary.columns, name] : primary.columns.filter(other => other != name) }, columns: on ? columns.map(column => column.name == name ? { ...column, nullable: false } : column) : columns });
    const add = () => {
        let name = "column", n = 1;
        while (columns.some(column => column.name == name)) name = `column_${++n}`;
        set({ ...draft, columns: [...columns, { name, type: types.find(type => /^(text|varchar\(255\)|nvarchar\(255\))$/i.test(type)) ?? types[0], nullable: true }] });
        requestAnimationFrame(() => { const box = [...document.querySelectorAll<HTMLInputElement>("input[data-name]")].at(-1); box?.focus(); box?.select(); });
    };
    return <>
        <datalist id={list}>{types.map(type => <option key={type} value={type} />)}</datalist>
        <List icon="list-flat" empty="No columns" add={locked ? undefined : { label: "Add column", run: add }} head={["Key", "Name", "Type", "Not null", "Default", ...abilities.constraints ? [serverOf(dbType).family == "postgres" || serverOf(dbType).family == "mssql" ? "Identity" : "Auto increment"] : [], ...collates ? ["Collation"] : [], ...abilities.comments ? ["Comment"] : [], ""]}>
            {columns.map((column, at) => {
                const { was, name, type, nullable, generated } = column, isKey = primary.columns.includes(name), fixed = !!locked || was != null && !abilities.alter, computed = generated != null;
                return (
                    <tr key={at} className={markOf(column, definition.columns)}>
                        <td className="tick"><Checkbox hideLabel label={`${name} is in the primary key`} checked={isKey} disabled={!!locked || !abilities.constraints} onChange={on => setKey(name, on)} /></td>
                        <td><Input data-name aria-label={`Name of column ${at + 1}`} disabled={!!locked} value={name} onChange={value => set(withColumnName(draft, at, value), `name ${at}`)} /></td>
                        <td><Input className="code" list={list} aria-label={`Type of ${name}`} disabled={fixed} value={type} onChange={value => change(at, { type: value }, "type")} /></td>
                        <td className="tick"><Checkbox hideLabel label={`${name} is not null`} checked={!nullable} disabled={fixed || isKey} onChange={on => change(at, { nullable: !on })} /></td>
                        <td>{computed ? <code className="computed" title={generated}>= {generated}</code> : <Default column={column} before={definition.columns.find(other => was != null && other.was == was)?.default} dbType={dbType} disabled={fixed} onChange={value => change(at, { default: value }, "default")} />}</td>
                        {abilities.constraints && <td className="tick"><Checkbox hideLabel label={`${name} counts by itself`} checked={!!column.auto} disabled={fixed || computed || was != null && !abilities.auto} onChange={auto => change(at, auto ? { auto, default: undefined, nullable: false } : { auto })} /></td>}
                        {collates && <td><Input aria-label={`Collation of ${name}`} disabled={fixed} value={column.collation} onChange={collation => change(at, { collation: collation || undefined }, "collation")} /></td>}
                        {abilities.comments && <td><Input aria-label={`Comment on ${name}`} disabled={fixed} value={column.comment} onChange={comment => change(at, { comment: comment || undefined }, "comment")} /></td>}
                        <td><span className="actions">{!locked && <>
                            {abilities.order && <><IconButton icon="arrow-up" label={`Move ${name} up`} disabled={!at} onClick={() => set({ ...draft, columns: swapped(columns, at, -1) })} />
                                <IconButton icon="arrow-down" label={`Move ${name} down`} disabled={at == columns.length - 1} onClick={() => set({ ...draft, columns: swapped(columns, at, 1) })} /></>}
                            <IconButton icon="trash" danger label={`Drop ${name}`} disabled={columns.length == 1} onClick={() => set(withoutColumn(draft, name))} />
                        </>}</span></td>
                    </tr>
                );
            })}
        </List>
    </>;
}

/** Plain text gets its quotes when the field is left. */
function Default({ column, before, dbType, disabled, onChange }: { column: ColumnDef; before?: string; dbType: string; disabled: boolean; onChange: (value?: string) => void }) {
    const { name, default: value, auto, nullable } = column;
    return <Input className="code" aria-label={`Default of ${name}`} disabled={disabled || auto} placeholder={auto || disabled ? "" : nullable ? "NULL" : "none"} value={value} onChange={text => onChange(text || undefined)}
        onBlur={event => { const text = event.target.value, next = text == before ? before : asDefault(text, dbType); if (next != value) onChange(next); }} />;
}

/** Columns in an order, each with what `more` says about it. */
function Names({ what, chosen, options, locked, descending, onChange }: { what: string; chosen: readonly IndexColumn[]; options: readonly string[]; locked: boolean; descending?: boolean; onChange: (columns: IndexColumn[]) => void }) {
    const left = options.filter(name => !chosen.some(column => column.name == name));
    return (
        <span className="chips">
            {chosen.map((column, at) => (
                <span key={at} className="chip">
                    {descending && !locked && !/\(/.test(column.more ?? "") ? <button type="button" title="Ascending or descending" onClick={() => onChange(chosen.map((other, i) => i == at ? { ...other, more: /desc/i.test(other.more ?? "") ? undefined : "DESC" } : other))}>{column.name}{/desc/i.test(column.more ?? "") ? " ↓" : ""}</button>
                        : <span>{column.name}{column.more && ` ${column.more}`}</span>}
                    {!locked && <IconButton icon="close" label={`Remove ${column.name} from ${what}`} onClick={() => onChange(without(chosen, at))} />}
                </span>
            ))}
            {!locked && left.length > 0 && <Select aria-label={`Add a column to ${what}`} value="" placeholder="+ column" options={left.map(name => ({ value: name, label: name }))} onChange={name => onChange([...chosen, { name }])} />}
        </span>
    );
}

const KINDS: Record<string, string[]> = { mysql: ["", "UNIQUE", "FULLTEXT", "SPATIAL"], mssql: ["", "UNIQUE", "CLUSTERED", "UNIQUE CLUSTERED"] };
/** A name for something new, until it is given one. */
const nameFor = (kind: string, table: string, columns: readonly { name: string }[]) => [kind, table, ...columns.map(({ name }) => name.replace(/\W+/g, "_"))].join("_").slice(0, 60);

function Indexes({ data: { definition, dbType, abilities, locked: why }, draft, set }: Props) {
    const { indexes } = draft, locked = !!why || !abilities.indexes, names = draft.columns.map(({ name }) => name);
    const change = (at: number, part: Partial<Definition["indexes"][number]>, field?: string) => set({ ...draft, indexes: indexes.map((index, i) => i == at ? { ...index, ...part } : index) }, field && `${field} ${at}`);
    return (
        <List icon="key" empty="No indexes, other than the primary key" add={locked ? undefined : { label: "Add index", run: () => set({ ...draft, indexes: [...indexes, { name: "", kind: "", columns: [] }] }) }} head={["Name", "Kind", "Columns", ""]}>
            {indexes.map((index, at) => (
                <tr key={at} className={markOf(index, definition.indexes)}>
                    <td><Input aria-label={`Name of index ${at + 1}`} placeholder="Name" disabled={locked} value={index.name} onChange={name => change(at, { name }, "index")} /></td>
                    <td><Select aria-label={`Kind of ${index.name}`} disabled={locked} value={index.kind} options={plain(KINDS[serverOf(dbType).family] ?? ["", "UNIQUE"], index.kind)} onChange={kind => change(at, { kind })} /></td>
                    <td><Names what={index.name || "the index"} descending chosen={index.columns} options={names} locked={locked} onChange={columns => change(at, { columns, ...index.was == null && (!index.name || index.name == nameFor("idx", draft.name, index.columns)) && { name: columns.length ? nameFor("idx", draft.name, columns) : "" } })} />{index.rest && <code className="muted"> {index.rest}</code>}</td>
                    <td><span className="actions">{!locked && <IconButton icon="trash" danger label={`Drop ${index.name || "this index"}`} onClick={() => set({ ...draft, indexes: without(indexes, at) })} />}</span></td>
                </tr>
            ))}
        </List>
    );
}

const ACTIONS = ["", "CASCADE", "SET NULL", "SET DEFAULT", "NO ACTION"];

function Keys({ data: { definition, dbType, tables, locked: why }, draft, set }: Props) {
    const dispatch = useAppDispatch(), known = useAppSelector(state => state.design.columns), { keys } = draft, locked = !!why, actions = serverOf(dbType).family == "mssql" ? ACTIONS : [...ACTIONS, "RESTRICT"];
    const targets = keys.filter(({ table }) => table).map(key => JSON.stringify({ table: key.table, schema: key.schema })).filter(target => !known[targetOf(JSON.parse(target))]).join("\n");
    useEffect(() => { for (const target of new Set(targets.split("\n").filter(Boolean))) dispatch(toHost("columnsOf", JSON.parse(target))); }, [dispatch, targets]);
    const change = (at: number, part: Partial<KeyDef>, field?: string) => set({ ...draft, keys: keys.map((key, i) => i == at ? { ...key, ...part } : key) }, field && `${field} ${at}`);
    return (
        <List icon="link" empty="No foreign keys" add={locked ? undefined : { label: "Add foreign key", run: () => set({ ...draft, keys: [...keys, { name: "", columns: [], table: "", toColumns: [] }] }) }} head={["Name", "Columns", "Refers to", "Its columns", "On delete", "On update", ""]}>
            {keys.map((key, at) => {
                const target = targetOf(key), what = key.name || "the foreign key";
                return (
                    <tr key={at} className={markOf(key, definition.keys)}>
                        <td><Input aria-label={`Name of foreign key ${at + 1}`} placeholder="Name" disabled={locked} value={key.name} onChange={name => change(at, { name }, "key")} /></td>
                        <td><Names what={what} chosen={key.columns.map(name => ({ name }))} options={draft.columns.map(({ name }) => name)} locked={locked} onChange={columns => change(at, { columns: columns.map(({ name }) => name), ...key.was == null && (!key.name || key.name == nameFor("fk", draft.name, key.columns.map(name => ({ name })))) && { name: columns.length ? nameFor("fk", draft.name, columns) : "" } })} /></td>
                        <td><Select aria-label={`Table of ${what}`} disabled={locked} value={target} placeholder="Table" options={plain(tables, target)} onChange={table => change(at, { table, schema: undefined, toColumns: known[table]?.keys ?? [] })} /></td>
                        <td>{key.table && <Names what={`the columns of ${target}`} chosen={key.toColumns.map(name => ({ name }))} options={known[target]?.names ?? []} locked={locked} onChange={columns => change(at, { toColumns: columns.map(({ name }) => name) })} />}</td>
                        <td><Select aria-label={`On delete of ${what}`} disabled={locked} value={key.onDelete} options={plain(actions, key.onDelete)} onChange={onDelete => change(at, { onDelete: onDelete || undefined })} /></td>
                        <td><Select aria-label={`On update of ${what}`} disabled={locked} value={key.onUpdate} options={plain(actions, key.onUpdate)} onChange={onUpdate => change(at, { onUpdate: onUpdate || undefined })} /></td>
                        <td><span className="actions">{!locked && <IconButton icon="trash" danger label={`Drop ${what}`} onClick={() => set({ ...draft, keys: without(keys, at) })} />}</span></td>
                    </tr>
                );
            })}
        </List>
    );
}

function Checks({ data: { definition, locked: why }, draft, set }: Props) {
    const { checks } = draft, locked = !!why;
    const change = (at: number, part: Partial<Definition["checks"][number]>, field: string) => set({ ...draft, checks: checks.map((check, i) => i == at ? { ...check, ...part } : check) }, `${field} ${at}`);
    return (
        <List icon="checklist" empty="No checks" add={locked ? undefined : { label: "Add check", run: () => set({ ...draft, checks: [...checks, { name: nameFor("chk", draft.name, [{ name: String(checks.length + 1) }]), expression: "" }] }) }} head={["Name", "What has to be true", ""]}>
            {checks.map((check, at) => (
                <tr key={at} className={markOf(check, definition.checks)}>
                    <td><Input aria-label={`Name of check ${at + 1}`} placeholder="Name" disabled={locked} value={check.name} onChange={name => change(at, { name }, "check")} /></td>
                    <td className="most"><Input className="code" aria-label={`Expression of ${check.name || "the check"}`} placeholder="price > 0" disabled={locked} value={check.expression} onChange={expression => change(at, { expression }, "expression")} /></td>
                    <td><span className="actions">{!locked && <IconButton icon="trash" danger label={`Drop ${check.name || "this check"}`} onClick={() => set({ ...draft, checks: without(checks, at) })} />}</span></td>
                </tr>
            ))}
        </List>
    );
}

function Ddl({ data: { ddl }, changes }: Props & { changes: number }) {
    const dispatch = useAppDispatch();
    return <>
        {changes > 0 && <p className="muted">This is the table as it is on the server. Press Save to see what your changes run.</p>}
        <div className="toolbar"><Button icon="copy" onClick={() => dispatch(toHost("copy", ddl))}>Copy</Button><Button icon="go-to-file" onClick={() => dispatch(toHost("openText", ddl))}>Open in an editor</Button></div>
        <pre className="review ddl" tabIndex={0}>{ddl}</pre>
    </>;
}
