import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button, IconButton } from "./controls";
import { cx } from "./cx";

interface DialogProps {
    title: string;
    onClose: () => void;
    onSubmit: () => void;
    submitLabel: string;
    busy?: boolean;
    danger?: boolean;
    wide?: boolean;
    disabled?: boolean;
    /** Enter submits at once. */
    focusSubmit?: boolean;
    /** More buttons, before the main one. */
    actions?: ReactNode;
    children: ReactNode;
}

/** A modal form. The browser's own dialog keeps the focus inside and closes on Escape. */
export function Dialog({ title, onClose, onSubmit, submitLabel, busy, danger, wide, disabled, focusSubmit, actions, children }: DialogProps) {
    const ref = useRef<HTMLDialogElement>(null), [before] = useState(() => document.activeElement);
    useEffect(() => {
        const dialog = ref.current!;
        if (!dialog.open) dialog.showModal();
        if (focusSubmit) dialog.querySelector<HTMLElement>("[type=submit]")?.focus();
        return () => {
            dialog.close();
            if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true }); // the browser does not when the dialog is gone already
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- when it opens
    }, []);
    return (
        <dialog ref={ref} className={cx("dialog", wide && "wide")} aria-label={title} onCancel={event => { event.preventDefault(); onClose(); }}>
            <form onSubmit={event => { event.preventDefault(); onSubmit(); }}>
                <header><h2>{title}</h2><IconButton icon="close" label="Close" onClick={onClose} /></header>
                <div className="dialog-body">{children}</div>
                <footer>
                    <Button onClick={onClose}>Cancel</Button>
                    {actions}
                    <Button type="submit" kind={danger ? "danger" : "primary"} busy={busy} disabled={disabled}>{submitLabel}</Button>
                </footer>
            </form>
        </dialog>
    );
}

interface Question { title: string; text: string; submitLabel: string; onConfirm: () => void }

/** `ask(question)` shows the returned element until it is answered. */
export function useConfirm(): [(question: Question) => void, ReactNode] {
    const [question, setQuestion] = useState<Question | null>(null);
    const close = useCallback(() => setQuestion(null), []);
    return [setQuestion, question && (
        <Dialog title={question.title} submitLabel={question.submitLabel} danger onClose={close} onSubmit={() => { close(); question.onConfirm(); }}>
            <p>{question.text}</p>
        </Dialog>
    )];
}
