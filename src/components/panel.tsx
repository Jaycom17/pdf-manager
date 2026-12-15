import type { ButtonHTMLAttributes, ReactNode } from "react";
import { AlertTriangle, Info, X } from "lucide-react";

export type LampTone = "idle" | "green" | "amber" | "red" | "blue";

const TONE_LABEL: Record<LampTone, string> = {
  idle: "inactivo",
  green: "listo",
  amber: "en curso",
  red: "fallo",
  blue: "información",
};

export function Lamp({
  tone = "idle",
  size = "md",
  blink,
  className,
  title,
}: {
  tone?: LampTone;
  size?: "sm" | "md" | "lg";
  blink?: boolean;
  className?: string;
  title?: string;
}) {
  const classes = [
    "lamp",
    size === "sm" ? "lamp-sm" : size === "lg" ? "lamp-lg" : "",
    tone !== "idle" ? `lamp--${tone}` : "",
    blink ? "lamp--blink" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return <span role="img" aria-label={TONE_LABEL[tone]} title={title ?? TONE_LABEL[tone]} className={classes} />;
}

export function Plate({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={["plate", className].filter(Boolean).join(" ")}>{children}</span>;
}

export function Readout({
  value,
  suffix,
  label,
  className,
}: {
  value: ReactNode;
  suffix?: string;
  label?: string;
  className?: string;
}) {
  return (
    <span className={["readout", className].filter(Boolean).join(" ")}>
      <span className="text-base font-bold leading-none">{value}</span>
      {suffix && <span className="text-[11px] opacity-80">{suffix}</span>}
      {label && <span className="plate ml-1 text-slate-400">{label}</span>}
    </span>
  );
}

type KeyProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "ghost" | "danger" | "selected";
  size?: "sm" | "md";
};

export function Key({ variant = "default", size = "md", className, ...props }: KeyProps) {
  const classes = [
    "key",
    size === "sm" ? "key--sm" : "",
    variant === "primary"
      ? "key--primary"
      : variant === "ghost"
        ? "key--ghost"
        : variant === "danger"
          ? "key--danger"
          : variant === "selected"
            ? "key--selected"
            : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return <button type="button" className={classes} {...props} />;
}

export function Slot({
  active,
  className,
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  return (
    <button
      type="button"
      className={["slot", active ? "slot--active" : "", className].filter(Boolean).join(" ")}
      {...props}
    >
      {children}
    </button>
  );
}

export function Meter({
  value,
  total,
  tone = "amber",
  segments = 24,
  className,
}: {
  value: number;
  total: number;
  tone?: "amber" | "green";
  segments?: number;
  className?: string;
}) {
  const ratio = total > 0 ? Math.min(1, Math.max(0, value / total)) : 0;
  const filled = Math.round(ratio * segments);
  const on = tone === "green" ? "#43c47a" : "#f5a623";
  return (
    <div
      className={["flex gap-[3px]", className].filter(Boolean).join(" ")}
      role="progressbar"
      aria-valuenow={value}
      aria-valuemin={0}
      aria-valuemax={total}
    >
      {Array.from({ length: segments }).map((_, index) => (
        <span
          key={index}
          className="h-2.5 flex-1 rounded-[1px] transition-colors duration-200"
          style={{
            background: index < filled ? on : "#2b323a",
            boxShadow: index < filled ? `0 0 6px ${on}55` : "inset 0 1px 0 rgba(0,0,0,0.4)",
          }}
        />
      ))}
    </div>
  );
}

export function StationTitle({
  icon,
  name,
  description,
  lamp,
  children,
}: {
  icon?: ReactNode;
  name: string;
  description?: string;
  lamp?: LampTone;
  children?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-800 bg-slate-900/60 px-4 py-3">
      {lamp && <Lamp tone={lamp} size="lg" />}
      {icon && <span className="text-sky-400">{icon}</span>}
      <div className="min-w-0">
        <h1 className="plate-lg text-base text-slate-100">{name}</h1>
        {description && <p className="truncate text-xs text-slate-400">{description}</p>}
      </div>
      {children && <div className="ml-auto flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

export function Toast({
  tone = "amber",
  message,
  onClose,
}: {
  tone?: "amber" | "red" | "green";
  message: string;
  onClose: () => void;
}) {
  const Icon = tone === "amber" ? AlertTriangle : tone === "red" ? AlertTriangle : Info;
  const color =
    tone === "red"
      ? "border-rose-700/60 bg-rose-950/95 text-rose-200"
      : tone === "green"
        ? "border-emerald-700/60 bg-emerald-950/95 text-emerald-200"
        : "border-amber-700/60 bg-amber-950/95 text-amber-200";
  return (
    <div
      role="status"
      aria-live="polite"
      className="relay fixed bottom-4 right-4 z-[70] w-[22rem] max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border shadow-2xl"
    >
      <div className="hazard h-1.5 w-full" aria-hidden="true" />
      <div className={["flex items-start gap-2 px-3 py-2.5 text-xs", color].join(" ")}>
        <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span className="flex-1 leading-relaxed">{message}</span>
        <button onClick={onClose} className="shrink-0 opacity-70 transition hover:opacity-100" title="Cerrar">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

export function FieldLabel({ children }: { children: ReactNode }) {
  return <span className="plate mb-1.5 block text-slate-400">{children}</span>;
}
