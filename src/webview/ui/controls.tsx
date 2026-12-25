import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";
import { cx } from "./cx";

/** A codicon: https://microsoft.github.io/vscode-codicons/dist/codicon.html */
export const Icon = ({ name, spin }: { name: string; spin?: boolean }) => <i className={cx("codicon", `codicon-${name}`, spin && "codicon-modifier-spin")} aria-hidden />;

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    icon?: string;
    busy?: boolean;
    kind?: "primary" | "secondary" | "danger";
}

export function Button({ icon, busy, kind = "secondary", className, children, disabled, ...rest }: ButtonProps) {
    return (
        <button type="button" className={cx("button", kind, className)} disabled={disabled || busy} aria-busy={busy} {...rest}>
            {(busy || icon) && <Icon name={busy ? "loading" : icon!} spin={busy} />}
            {children}
        </button>
    );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    icon: string;
    /** Says what it does: shown as tooltip and read by screen readers. */
    label: string;
    active?: boolean;
    danger?: boolean;
}

export function IconButton({ icon, label, active, danger, className, ...rest }: IconButtonProps) {
    return (
        <button type="button" className={cx("icon-button", active && "active", danger && "danger", className)} title={label} aria-label={label} aria-pressed={active} {...rest}>
            <Icon name={icon} />
        </button>
    );
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & { value: string | number | null | undefined; onChange: (value: string) => void; icon?: string };

export function Input({ value, onChange, icon, className, ...rest }: InputProps) {
    const input = <input className={cx("input", className)} value={value ?? ""} onChange={event => onChange(event.target.value)} spellCheck={false} autoComplete="off" {...rest} />;
    return icon ? <span className="input-icon"><Icon name={icon} />{input}</span> : input;
}

export interface Option { value: string; label: string }
type SelectProps = Omit<SelectHTMLAttributes<HTMLSelectElement>, "onChange" | "value"> & { value: string | null | undefined; onChange: (value: string) => void; options: readonly Option[]; placeholder?: string };

export function Select({ value, onChange, options, placeholder, className, ...rest }: SelectProps) {
    return (
        <select className={cx("input", "select", className)} value={value ?? ""} onChange={event => onChange(event.target.value)} {...rest}>
            {placeholder != null && <option value="" disabled>{placeholder}</option>}
            {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
    );
}

interface CheckboxProps { id?: string; checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; hideLabel?: boolean; indeterminate?: boolean; disabled?: boolean }

export function Checkbox({ id, checked, onChange, label, hideLabel, indeterminate, disabled }: CheckboxProps) {
    return (
        <label className="checkbox">
            <input type="checkbox" id={id} checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)}
                aria-label={hideLabel ? String(label) : undefined} ref={input => { if (input) input.indeterminate = !!indeterminate; }} />
            {!hideLabel && <span>{label}</span>}
        </label>
    );
}

interface FieldProps { label: string; required?: boolean; hint?: string; error?: string; wide?: boolean; children: (id: string) => ReactNode }

/** Label, control and hint. The control gets the id that ties it to its label. */
export function FieldRow({ label, required, hint, error, wide, children }: FieldProps) {
    const id = useId();
    return (
        <div className={cx("field", wide && "wide", error && "invalid")}>
            <label htmlFor={id}>{label}{required && <span className="required" title="Required"> *</span>}</label>
            {children(id)}
            {(error || hint) && <small>{error || hint}</small>}
        </div>
    );
}

export interface Tab<T extends string> { id: T; label: string; count?: number }

export function Tabs<T extends string>({ tabs, active, onChange }: { tabs: readonly Tab<T>[]; active: T; onChange: (id: T) => void }) {
    return (
        <div className="tabs" role="tablist">
            {tabs.map(({ id, label, count }) => (
                <button key={id} type="button" role="tab" aria-selected={id == active} onClick={() => onChange(id)}>
                    {label}{count != null && <span className="badge">{count}</span>}
                </button>
            ))}
        </div>
    );
}
