import type { ReactNode } from "react";

export type StatusTone = "green" | "amber" | "red" | "blue" | "idle";

const TONE: Record<StatusTone, { className: string; dot: string }> = {
  green: {
    className: "border-emerald-700/60 bg-emerald-950/40 text-emerald-200",
    dot: "#43c47a",
  },
  amber: {
    className: "border-amber-700/60 bg-amber-950/40 text-amber-200",
    dot: "#dcb13a",
  },
  red: {
    className: "border-rose-700/60 bg-rose-950/40 text-rose-200",
    dot: "#e5484d",
  },
  blue: {
    className: "border-info-600/60 bg-info-950/50 text-info-200",
    dot: "#4aa8e0",
  },
  idle: {
    className: "border-slate-700/70 bg-slate-900/50 text-slate-400",
    dot: "#5c656f",
  },
};

/** Estado con punto + texto. Nunca comunica sólo por color. */
export function StatusPill({
  tone = "idle",
  children,
  className = "",
  title,
}: {
  tone?: StatusTone;
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  const value = TONE[tone];
  return (
    <span
      title={title}
      className={[
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold",
        value.className,
        className,
      ].join(" ")}
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ background: value.dot, boxShadow: `0 0 5px ${value.dot}88` }}
      />
      {children}
    </span>
  );
}
