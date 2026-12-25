import { useState } from "react";
import { canUpsert, foreignKeySwitch } from "@/shared/sql";
import { toHost } from "../../app/host";
import { useAppDispatch } from "../../app/store";
import { Checkbox, Dialog, FieldRow, Select } from "../../ui";
import { cellText } from "./rows";
import { tabChanged, type ImportFile, type ResultTab } from "./slice";

/** Which column of the file goes where, and what to do with rows that exist. */
export function ImportDialog({ tab, file, onClose }: { tab: ResultTab; file: ImportFile; onClose: () => void }) {
    const dispatch = useAppDispatch(), { columns, keys, table, tableRef } = tab.result!, { dbType } = tab;
    const [mapping, setMapping] = useState<Record<string, string>>(() => Object.fromEntries(columns.map(({ name }) => [name, file.columns.find(other => other.toLowerCase() == name.toLowerCase()) ?? ""])));
    const [upsert, setUpsert] = useState(false), [skipKey, setSkipKey] = useState(false), [skipChecks, setSkipChecks] = useState(false), [emptyIsNull, setEmptyIsNull] = useState(true), [encoding, setEncoding] = useState("utf8");
    const used = Object.values(mapping).filter(Boolean).length, isText = !/\.xlsx?$/i.test(file.name);
    const from = [{ value: "", label: "(leave out)" }, ...file.columns.map(name => ({ value: name, label: name }))];
    return (
        <Dialog wide title={`Import ${file.count.toLocaleString()} ${file.count == 1 ? "row" : "rows"} into ${table}`} submitLabel="Import…" busy={tab.saving} onClose={onClose} onSubmit={() => {
            dispatch(tabChanged({ id: tab.id, saving: true, notice: null }));
            dispatch(toHost("import", { preview: true, file: file.file, mapping, upsert, skipKey, skipChecks, emptyIsNull, encoding }, tab.id));
        }}>
            <p className="muted">{file.name}: {used} of {columns.length} columns are filled. The first values of each are shown below it.</p>
            <div className="fields">
                {columns.map(({ name, type }) => (
                    <FieldRow key={name} label={name} hint={mapping[name] ? file.sample.map(row => row[mapping[name]] == null ? "NULL" : cellText(row[mapping[name]]).slice(0, 20)).join(" · ") : type}>
                        {id => <Select id={id} value={mapping[name]} onChange={source => setMapping({ ...mapping, [name]: source })} options={from} />}
                    </FieldRow>
                ))}
            </div>
            {canUpsert({ dbType, primaryKeys: keys }) && <Checkbox checked={upsert && !skipKey} disabled={skipKey} onChange={setUpsert} label="Update the rows whose key exists" />}
            {keys.length > 0 && <Checkbox checked={skipKey} onChange={setSkipKey} label={`Leave the key (${keys.map(({ name }) => name).join(", ")}) to the database`} />}
            {foreignKeySwitch({ dbType, table: table!, tableRef }) && <Checkbox checked={skipChecks} onChange={setSkipChecks} label="Do not check foreign keys during the import" />}
            <Checkbox checked={emptyIsNull} onChange={setEmptyIsNull} label="Empty values are NULL" />
            {isText && <FieldRow label="Encoding">{id => <Select id={id} value={encoding} onChange={setEncoding} options={[{ value: "utf8", label: "UTF-8" }, { value: "gbk", label: "GBK" }]} />}</FieldRow>}
        </Dialog>
    );
}
