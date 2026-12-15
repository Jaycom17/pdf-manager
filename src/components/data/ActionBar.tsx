import type { ReactNode } from "react";
import { Lamp, Meter } from "../panel";

/** Barra de acción fija al pie de la estación: estado, progreso y teclas. */
export function ActionBar({
  tone = "idle",
  message,
  detail,
  progress,
  blink,
  children,
}: {
  tone?: "idle" | "green" | "amber" | "red" | "blue";
  message: ReactNode;
  detail?: ReactNode;
  progress?: { value: number; total: number; tone?: "amber" | "green" };
  blink?: boolean;
  children?: ReactNode;
}) {
  return (
    <footer className="panel-flat mt-3 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <Lamp tone={tone} size="sm" blink={blink} />
      <div className="min-w-0 flex-1" role="status" aria-live="polite">
        <div className="truncate text-xs text-slate-300">{message}</div>
        {detail && <div className="mt-0.5 truncate text-[10px] text-slate-500">{detail}</div>}
      </div>
      {progress && (
        <Meter
          value={progress.value}
          total={progress.total || 1}
          tone={progress.tone ?? "amber"}
          segments={18}
        />
      )}
      {children && <div className="flex flex-wrap items-center justify-end gap-2">{children}</div>}
    </footer>
  );
}
