import { toHost } from "../../app/host";
import { useAppDispatch, useAppSelector } from "../../app/store";
import { Button, Dialog, Notice } from "../../ui";
import { executeReview, isDocument, scriptOf, selectTransaction, tabChanged, type ResultTab } from "./slice";

// ponytail: more text than this makes the dialog slow, an editor shows all of it
const SHOWN = 100_000;

/** The statements that are about to change data, exactly as they are sent. Nothing runs before this is confirmed. */
export function ReviewDialog({ tab }: { tab: ResultTab }) {
    const dispatch = useAppDispatch(), { id, saving, place, dbType, guard } = tab, { title, statements, count, danger, warning, error } = tab.review!;
    const text = scriptOf(statements, dbType), one = count == 1;
    const transaction = useAppSelector(selectTransaction(tab)), production = guard?.environment == "production" && !transaction, submit = production ? "Execute on production" : "Execute";
    return (
        <Dialog wide title={title} submitLabel={submit} danger={danger || production} focusSubmit={!danger && !production} busy={saving} disabled={!count} onClose={() => dispatch(tabChanged({ id, review: null }))} onSubmit={() => dispatch(executeReview(id))}
            actions={<>
                <Button icon="copy" disabled={!count} onClick={() => dispatch(toHost("copy", text, id))}>Copy</Button>
                <Button icon="go-to-file" disabled={!count} onClick={() => dispatch(toHost("openText", { text, language: isDocument(dbType) ? "plaintext" : "sql" }, id))}>Open in an editor</Button>
            </>}>
            {production && <Notice kind="error"><strong>This is production</strong>: {[guard.connection, place].filter(Boolean).join(" › ")}</Notice>}
            {error && <Notice kind="error">{error}</Notice>}
            {warning && <Notice kind="info">{warning}</Notice>}
            {count > 0 && <>
                <p className="muted">
                    {one ? "This statement runs" : `These ${count.toLocaleString()} statements run`}{place && ` on ${place}`} when you press {submit}.{transaction && " It becomes a part of the open transaction."}
                    {!one && !isDocument(dbType) && " All or none of them, where the server has transactions."}
                    {statements.length < count && ` The first ${statements.length} are shown.`}
                    {text.length > SHOWN && " The text is cut here, open it in an editor to see all of it."}
                </p>
                <pre className="review" tabIndex={0}>{text.slice(0, SHOWN)}</pre>
            </>}
        </Dialog>
    );
}
