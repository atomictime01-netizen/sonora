"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { useId } from "react";

export function cx(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

type BtnVariant = "primary" | "ghost" | "outline" | "danger";

export function Button({
  variant = "outline",
  size = "md",
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: "sm" | "md" }) {
  const base =
    "inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 select-none whitespace-nowrap";
  const sizes = size === "sm" ? "h-7 px-2.5 text-[12px]" : "h-9 px-3.5 text-[13px]";
  const variants: Record<BtnVariant, string> = {
    primary: "bg-violet text-white hover:bg-violet-2 active:bg-violet",
    ghost: "text-ink-2 hover:bg-panel-3 hover:text-ink",
    outline: "border border-line-2 text-ink-2 hover:border-line-3 hover:text-ink hover:bg-panel-2",
    danger: "border border-line-2 text-ink-2 hover:border-critical hover:text-[#ff8a8a]",
  };
  return (
    <button className={cx(base, sizes, variants[variant], className)} {...rest}>
      {children}
    </button>
  );
}

export function IconButton({
  label,
  className,
  children,
  active,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-panel-3 hover:text-ink disabled:opacity-40",
        active && "bg-violet-wash text-violet-2",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: { id: T; label: string; hint?: string; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div role="tablist" className={cx("flex items-end gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]", className)}>
      {tabs.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={active}
            disabled={t.disabled}
            title={t.hint}
            onClick={() => onChange(t.id)}
            className={cx(
              "relative -mb-px h-10 shrink-0 whitespace-nowrap px-3.5 text-[13px] font-medium transition-colors disabled:opacity-40",
              active ? "text-ink" : "text-ink-3 hover:text-ink-2",
            )}
          >
            {t.label}
            <span
              className={cx(
                "absolute inset-x-2 bottom-0 h-[2px] rounded-full transition-opacity",
                active ? "bg-cyan opacity-100" : "opacity-0",
              )}
            />
          </button>
        );
      })}
    </div>
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  size = "md",
}: {
  options: { id: T; label: ReactNode; title?: string }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "md";
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-md border border-line-2 bg-sunken p-0.5 [scrollbar-width:none]">
      {options.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={o.id === value}
          title={o.title}
          onClick={() => onChange(o.id)}
          className={cx(
            "shrink-0 whitespace-nowrap rounded-[5px] font-medium transition-colors",
            size === "sm" ? "h-6 px-2 text-[11px]" : "h-7 px-2.5 text-[12px]",
            o.id === value ? "bg-panel-3 text-ink shadow-[inset_0_0_0_1px_var(--line-2)]" : "text-ink-3 hover:text-ink-2",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  description?: ReactNode;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3">
      <button
        id={id}
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cx(
          "relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full border transition-colors",
          checked ? "border-violet bg-violet" : "border-line-3 bg-panel-3",
        )}
      >
        <span
          className={cx(
            "absolute left-0 top-[2px] h-3 w-3 rounded-full bg-white transition-transform",
            checked ? "translate-x-[15px]" : "translate-x-[2px]",
          )}
        />
      </button>
      <span>
        <span className="block text-[13px] text-ink">{label}</span>
        {description && <span className="block text-[12px] leading-snug text-ink-3">{description}</span>}
      </span>
    </label>
  );
}

export function Chip({ children, tone = "neutral", className, title }: { children: ReactNode; tone?: "neutral" | "violet" | "cyan" | "magenta" | "warn" | "good" | "critical"; className?: string; title?: string }) {
  const tones = {
    neutral: "border-line-2 text-ink-2",
    violet: "border-[rgba(139,108,255,0.35)] text-violet-2 bg-violet-wash",
    cyan: "border-[rgba(63,216,240,0.3)] text-cyan bg-cyan-wash",
    magenta: "border-[rgba(255,79,168,0.3)] text-[#ff8cc4] bg-magenta-wash",
    warn: "border-[rgba(250,178,25,0.35)] text-warn",
    good: "border-[rgba(12,163,12,0.4)] text-[#5fd35f]",
    critical: "border-[rgba(208,59,59,0.45)] text-[#ff8a8a]",
  } as const;
  return (
    <span title={title} className={cx("inline-flex h-5 items-center gap-1 rounded border px-1.5 text-[11px] font-medium leading-none", tones[tone], className)}>
      {children}
    </span>
  );
}

export function Panel({ children, className, title, actions, id }: { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode; id?: string }) {
  return (
    <section id={id} className={cx("min-w-0 rounded-lg border border-line bg-panel", className)}>
      {(title || actions) && (
        <header className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-4 py-2">
          {title && <h2 className="text-[13px] font-semibold text-ink">{title}</h2>}
          {actions && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Meter({ value, color = "var(--violet)", className }: { value: number; color?: string; className?: string }) {
  return (
    <div className={cx("h-1.5 overflow-hidden rounded-full bg-panel-3", className)}>
      <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: color }} />
    </div>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cx("h-4 w-4 animate-spin text-ink-3", className)} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.5" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </svg>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-2 rounded-lg border border-dashed border-line-2 px-5 py-6">
      <p className="text-[13px] font-medium text-ink">{title}</p>
      {children && <div className="max-w-prose text-[13px] text-ink-3">{children}</div>}
      {action}
    </div>
  );
}
