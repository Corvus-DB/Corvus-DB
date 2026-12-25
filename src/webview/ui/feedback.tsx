import { useEffect, type ReactNode } from "react";
import { useAppDispatch, useAppSelector } from "../app/store";
import { dismissed, type Toast } from "../app/toasts";
import { Icon, IconButton } from "./controls";
import { cx } from "./cx";

export type NoticeKind = Toast["kind"];
const ICONS: Record<NoticeKind, string> = { success: "pass", error: "error", info: "info" };

/** A message in the page. */
export function Notice({ kind, children, onClose }: { kind: NoticeKind; children: ReactNode; onClose?: () => void }) {
    return (
        <div className={cx("notice", kind)} role={kind == "error" ? "alert" : "status"}>
            <Icon name={ICONS[kind]} />
            <div>{children}</div>
            {onClose && <IconButton icon="close" label="Dismiss" onClick={onClose} />}
        </div>
    );
}

export const Progress = () => <div className="progress" role="progressbar" aria-label="Loading" />;

export function Empty({ icon, title, children }: { icon: string; title: string; children?: ReactNode }) {
    return <div className="empty"><Icon name={icon} /><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function Toasts() {
    const toasts = useAppSelector(state => state.toasts);
    return <div className="toasts">{toasts.map(toast => <ToastItem key={toast.id} {...toast} />)}</div>;
}

function ToastItem({ id, kind, text }: Toast) {
    const dispatch = useAppDispatch();
    useEffect(() => {
        const timer = setTimeout(() => dispatch(dismissed(id)), kind == "error" ? 10_000 : 2500);
        return () => clearTimeout(timer);
    }, [dispatch, id, kind]);
    return <Notice kind={kind} onClose={() => dispatch(dismissed(id))}>{text}</Notice>;
}
