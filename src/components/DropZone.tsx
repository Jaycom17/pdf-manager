import { UploadCloud } from "lucide-react";

type DropZoneProps = {
  active: boolean;
  onClick: () => void;
  title: string;
  subtitle: string;
  compact?: boolean;
};

export function DropZone({ active, onClick, title, subtitle, compact }: DropZoneProps) {
  return (
    <button
      onClick={onClick}
      className={[
        "flex w-full flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed text-center transition",
        compact ? "px-6 py-8" : "h-full min-h-[320px] px-8 py-16",
        active
          ? "border-sky-400 bg-sky-500/10 text-sky-200"
          : "border-slate-700 bg-slate-900/40 text-slate-300 hover:border-slate-500 hover:bg-slate-900/70",
      ].join(" ")}
    >
      <UploadCloud className={compact ? "h-8 w-8" : "h-12 w-12"} />
      <span className="text-base font-semibold">{title}</span>
      <span className="max-w-md text-xs leading-relaxed text-slate-400">{subtitle}</span>
    </button>
  );
}
