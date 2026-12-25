import { useEffect, useState } from "react";
import { kindOf, problemOf } from "@/shared/cells";
import { Dialog, FieldRow, IconButton } from "../../ui";
import { useAppDispatch } from "../../app/store";
import { toast } from "../../app/toasts";
import { OpenLink } from "./Grid";
import { cellText } from "./rows";
import { insertRow, saveRow, selectInputs, type ColumnInfo, type ResultTab } from "./slice";
import { ValueInput } from "./ValueInput";

/** `row` is the row to edit, or to start from when copying. */
export interface RowForm { mode: "insert" | "edit" | "copy"; row?: number }

type Values = Record<string, string | null>;

export function RowDialog({ tab, form: { mode, row }, onClose }: { tab: ResultTab; form: RowForm; onClose: () => void }) {
    const dispatch = useAppDispatch();
    const { columns, rows, keys, table } = tab.result!, original = row == null ? {} : rows[row];
    const inputs = columns.map(column => { const input = selectInputs(tab).get(column.name)!; return { column, ...input, kind: kindOf(input, original[column.name]) }; });
    // a checkbox has no third state for "not filled in yet"
    const [initial] = useState<Values>(() => Object.fromEntries(row == null ? inputs.filter(({ kind, required }) => kind == "bool" && required).map(({ column, choices }) => [column.name, choices![1]]) : columns
        .filter(({ name }) => name in original && !(mode == "copy" && keys.some(key => key.name == name)))
        .map(({ name }) => [name, original[name] == null ? null : cellText(original[name])])));
    const [values, setValues] = useState(initial), [tried, setTried] = useState(false);
    /** Without a value the server would refuse the row. */
    const isMissing = ({ column: { name }, required, kind }: (typeof inputs)[number]) => required && (values[name] == null || values[name] === "" && kind != "text") && !(mode == "edit" && values[name] === initial[name]);
    const problem = ({ column: { name }, kind }: (typeof inputs)[number]) => values[name] === initial[name] ? undefined : problemOf(kind, values[name]);
    const missing = inputs.filter(input => isMissing(input) || problem(input)), focus = (column?: ColumnInfo) => document.getElementById(`value-${columns.indexOf(column!)}`)?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when it opens
    useEffect(() => focus((missing[0] ?? inputs.find(({ filled }) => !filled))?.column), []);

    const submit = () => {
        setTried(true);
        if (missing.length) { focus(missing[0].column); return; }
        const changed = Object.fromEntries(Object.entries(values).filter(([name, value]) => mode != "edit" || value !== initial[name]));
        if (!Object.keys(changed).length) { dispatch(toast(mode == "edit" ? "Nothing was changed" : "Fill in at least one column", "info")); return; }
        dispatch(mode == "edit" ? saveRow(tab.id, row!, changed) : insertRow(tab.id, changed, row)); // the form stays until that is confirmed and saved
    };
    return (
        <Dialog wide title={mode == "edit" ? `Edit row of ${table}` : `Insert a row into ${table}`} submitLabel={mode == "edit" ? "Save…" : "Insert…"} onClose={onClose} onSubmit={submit}>
            {mode != "edit" && inputs.some(({ required }) => required) && <p className="muted"><span className="required">*</span> has to be filled in. What you leave empty gets its default.</p>}
            <div className="fields">
                {inputs.map(input => {
                    const { column, required, filled, empty } = input, { name, type, nullable, comment } = column, value = values[name], isSame = value === undefined || mode == "edit" && value === initial[name];
                    const set = (next: string | null | undefined) => {
                        if (next === undefined && mode == "edit") next = nullable == "NO" ? initial[name] : null; // there is no default any more
                        const all = { ...values, [name]: next! };
                        if (next === undefined) delete all[name];
                        setValues(all);
                    };
                    return (
                        <FieldRow key={name} label={name} required={required} error={tried ? isMissing(input) ? `${name} is required` : problem(input) : undefined} hint={[type, nullable == "NO" ? "not null" : "", empty, comment].filter(Boolean).join(" · ")}>
                            {() => (
                                <span className="with-button">
                                    <ValueInput id={`value-${columns.indexOf(column)}`} input={input} label={name} value={value} isNew={mode != "edit"} onChange={set} />
                                    <OpenLink value={value} />
                                    {filled == "always" ? null : isSame ? nullable != "NO" && <IconButton icon="circle-slash" label={`Set ${name} to NULL`} onClick={() => set(null)} /> : <IconButton icon="discard" label={`Undo ${name}`} onClick={() => set(initial[name])} />}
                                </span>
                            )}
                        </FieldRow>
                    );
                })}
            </div>
        </Dialog>
    );
}
