import { UploadCloud } from "lucide-react";
import { Lamp } from "./panel";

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
        "slot flex flex-col items-center justify-center gap-2.5 px-8 text-center",
        compact ? "py-8" : "h-full min-h-[320px] py-16",
      ].join(" ")}
    >
      <span
        className={[
          "flex items-center justify-center rounded-full border transition",
          compact ? "h-11 w-11" : "h-14 w-14",
          active ? "border-sky-500 bg-sky-900/40 text-sky-300" : "border-slate-700 bg-slate-900/60 text-slate-400",
        ].join(" ")}
      >
        <UploadCloud className={compact ? "h-6 w-6" : "h-7 w-7"} />
      </span>
      <span className="plate-lg text-base text-slate-100">{title}</span>
      <span className="max-w-md text-xs leading-relaxed text-slate-400">{subtitle}</span>
      <span className="mt-1 flex items-center gap-2">
        <Lamp tone={active ? "amber" : "idle"} size="sm" blink={active} />
        <span className="plate text-[10px] text-slate-500">
          {active ? "Suelta para cargar" : "Arrastra o haz clic"}
        </span>
      </span>
    </button>
  );
}
