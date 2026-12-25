import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { toast } from "../../app/toasts";
import { Button, DataTable, Dialog, Empty, FieldRow, IconButton, Input, Notice, Progress, useConfirm, type TableColumn } from "../../ui";
import { act, formChanged, type Forward } from "./slice";

export default function ForwardPage() {
    const dispatch = useAppDispatch();
    const { server, forwards, form, busy, error } = useAppSelector(state => state.forward);
    const [ask, question] = useConfirm();
    const create = () => dispatch(formChanged({ localHost: "127.0.0.1", localPort: null, remoteHost: "127.0.0.1", remotePort: null }));
    const copyCommand = ({ localHost, localPort, remoteHost, remotePort }: Forward) => {
        dispatch(toHost("copy", `ssh -qTnN -L ${localHost}:${localPort}:${remoteHost}:${remotePort} ${server?.port && server.port != 22 ? `-p ${server.port} ` : ""}${server?.username}@${server?.host}`));
        dispatch(toast("Copied the ssh command"));
    };
    const columns: TableColumn<Forward>[] = [
        { id: "name", label: "Name", value: row => row.name },
        { id: "local", label: "Local", value: row => `${row.localHost}:${row.localPort}` },
        { id: "remote", label: "Remote", value: row => `${row.remoteHost}:${row.remotePort}` },
        { id: "state", label: "State", value: row => row.state ? "Running" : "Stopped" },
        {
            id: "actions", label: "", width: "116px", render: row => (
                <span className="actions">
                    <IconButton icon={row.state ? "debug-stop" : "play"} label={row.state ? "Stop" : "Start"} disabled={busy} onClick={() => dispatch(act(row.state ? "stop" : "start", row.id))} />
                    <IconButton icon="edit" label="Edit" onClick={() => dispatch(formChanged(row))} />
                    <IconButton icon="terminal" label="Copy as ssh command" onClick={() => copyCommand(row)} />
                    <IconButton icon="trash" danger label="Delete" onClick={() => ask({ title: "Delete forward", text: `Delete the forward ${row.name || row.localPort}?`, submitLabel: "Delete", onConfirm: () => dispatch(act("remove", row.id)) })} />
                </span>
            ),
        },
    ];
    const set = (change: Partial<Forward>) => dispatch(formChanged({ ...form!, ...change }));
    const port = (text: string) => text ? Number(text) : null;
    return (
        <main className="page">
            <header>
                <div><h1>Port forwarding</h1>{server && <p>{server.username}@{server.host}</p>}</div>
                <span className="spacer" />
                <IconButton icon="refresh" label="Refresh" onClick={() => dispatch(toHost("load"))} />
                <Button kind="primary" icon="add" onClick={create}>Add forward</Button>
            </header>
            {busy && <Progress />}
            {error && !form && <Notice kind="error">{error}</Notice>}
            <DataTable columns={columns} rows={forwards} rowKey={row => row.id!} empty={<Empty icon="arrow-swap" title="Nothing is forwarded">Reach a port of the server as if it was on this computer.</Empty>} />
            {form && (
                <Dialog title={form.id ? "Change forward" : "Add forward"} submitLabel={form.id ? "Save" : "Add"} busy={busy} onClose={() => dispatch(formChanged(null))} onSubmit={() => dispatch(act("update", form))}>
                    {error && <Notice kind="error">{error}</Notice>}
                    <FieldRow label="Name">{id => <Input id={id} value={form.name} onChange={name => set({ name })} />}</FieldRow>
                    <div className="fields">
                        <FieldRow label="Local host" required>{id => <Input id={id} required value={form.localHost} onChange={localHost => set({ localHost })} />}</FieldRow>
                        <FieldRow label="Local port" required>{id => <Input id={id} required type="number" min={1} max={65535} value={form.localPort} onChange={text => set({ localPort: port(text) })} />}</FieldRow>
                        <FieldRow label="Remote host" required>{id => <Input id={id} required value={form.remoteHost} onChange={remoteHost => set({ remoteHost })} />}</FieldRow>
                        <FieldRow label="Remote port" required>{id => <Input id={id} required type="number" min={1} max={65535} value={form.remotePort} onChange={text => set({ remotePort: port(text) })} />}</FieldRow>
                    </div>
                </Dialog>
            )}
            {question}
        </main>
    );
}
