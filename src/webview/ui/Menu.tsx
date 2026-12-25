import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon, IconButton } from "./controls";

export type MenuItem = { label: string; icon?: string; danger?: boolean; disabled?: boolean; run?: () => void; /** Opens another list in the same place. */ items?: () => MenuItem[] } | "separator";
export interface Point { x: number; y: number }

/** A context menu at the pointer, moved so that it stays inside the window. */
export function Menu({ at, items: first, onClose }: { at: Point; items: readonly MenuItem[]; onClose: () => void }) {
    const [inner, setInner] = useState<readonly MenuItem[] | null>(null);
    const items = inner ?? first;
    const ref = useRef<HTMLDivElement>(null);
    const [position, setPosition] = useState(at);
    useLayoutEffect(() => {
        const { offsetWidth, offsetHeight } = ref.current!;
        setPosition({ x: Math.max(0, Math.min(at.x, innerWidth - offsetWidth - 4)), y: Math.max(0, Math.min(at.y, innerHeight - offsetHeight - 4)) });
        ref.current!.querySelector<HTMLElement>("button:enabled")?.focus();
    }, [at, inner]);
    useClickOutside(ref, onClose);
    const move = (by: number) => {
        const buttons = [...ref.current!.querySelectorAll<HTMLElement>("button:enabled")];
        buttons.at((buttons.indexOf(document.activeElement as HTMLElement) + by) % buttons.length)?.focus();
    };
    return (
        <div ref={ref} className="menu" role="menu" style={{ left: position.x, top: position.y }} onContextMenu={event => event.preventDefault()}
            onKeyDown={event => {
                event.stopPropagation();
                if (event.key == "Escape") onClose();
                else if (event.key == "ArrowLeft") setInner(null);
                else if (event.key == "ArrowRight") { const at = [...ref.current!.children].indexOf(document.activeElement!), item = items[at]; if (typeof item == "object" && item.items) setInner(item.items()); }
                else if (event.key == "ArrowDown") move(1);
                else if (event.key == "ArrowUp") move(-1);
                else return;
                event.preventDefault();
            }}>
            {items.map((item, i) => item == "separator" ? <hr key={i} /> : (
                <button key={i} type="button" role="menuitem" className={cx(item.danger && "danger")} disabled={item.disabled} aria-haspopup={item.items && "menu"} onClick={() => { if (item.items) setInner(item.items()); else { onClose(); item.run?.(); } }}>
                    <Icon name={item.icon ?? "blank"} /><span>{item.label}</span>{item.items && <Icon name="chevron-right" />}
                </button>
            ))}
        </div>
    );
}

/** A button that opens a panel below it. */
export function Popover({ icon, label, on, children }: { icon: string; label: string; /** Something in it is switched on. */ on?: boolean; children: ReactNode }) {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLSpanElement>(null);
    useClickOutside(ref, () => setOpen(false));
    return (
        <span ref={ref} className="popover" onKeyDown={event => { if (event.key == "Escape") setOpen(false); }}>
            <IconButton icon={icon} label={label} active={open || !!on} onClick={() => setOpen(!open)} />
            {open && <div className="popover-body">{children}</div>}
        </span>
    );
}

function useClickOutside(ref: React.RefObject<HTMLElement | null>, close: () => void) {
    useEffect(() => {
        const outside = (event: Event) => { if (!ref.current?.contains(event.target as globalThis.Node)) close(); };
        const blur = () => close();
        addEventListener("pointerdown", outside, true);
        addEventListener("blur", blur);
        return () => { removeEventListener("pointerdown", outside, true); removeEventListener("blur", blur); };
    });
}
