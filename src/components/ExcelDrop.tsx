import type { ReactNode } from "react";
import { Upload } from "lucide-react";
import { Key, Lamp } from "./panel";

type DropAreaProps = {
  id: string;
  active: boolean;
  dragging: boolean;
  children: ReactNode;
};

export function DropArea({ id, active, dragging, children }: DropAreaProps) {
  const highlight = active && dragging;
  return (
    <div
      data-drop-zone={id}
      className={[
        "rounded-xl transition",
        highlight ? "bg-sky-900/20 ring-2 ring-inset ring-sky-400" : "",
      ].join(" ")}
    >
      {children}
    </div>
  );
}

type DropHintProps = {
  title: string;
  hint: string;
  actionLabel: string;
  onAction: () => void;
  icon?: ReactNode;
};

export function DropHint({ title, hint, actionLabel, onAction, icon }: DropHintProps) {
  return (
    <div className="slot flex flex-col items-center gap-2 px-6 py-10">
      <div className="mb-1 flex h-12 w-12 items-center justify-center rounded-full border border-sky-700/60 bg-sky-900/30 text-sky-300">
        {icon ?? <Upload className="h-6 w-6" />}
      </div>
      <div className="plate-lg text-base text-slate-100">{title}</div>
      <div className="text-xs text-slate-400">{hint}</div>
      <Key size="sm" className="mt-2" onClick={onAction}>
        {actionLabel}
      </Key>
      <div className="mt-1 flex items-center gap-2">
        <Lamp tone="idle" size="sm" />
        <span className="plate text-[10px] text-slate-500">o arrastra los archivos hasta aquí</span>
      </div>
    </div>
  );
}

export function DragOverlay({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center border-[3px] border-dashed border-sky-400 bg-sky-900/20">
      <div className="flex items-center gap-2.5 rounded-lg border border-slate-700 bg-slate-900 px-6 py-3.5 text-sm font-semibold text-slate-100 shadow-2xl">
        <Upload className="h-5 w-5 text-sky-400" />
        Suelta los archivos aquí
      </div>
    </div>
  );
}
