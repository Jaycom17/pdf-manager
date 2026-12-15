import { useEffect } from "react";
import { Key, Lamp } from "./panel";

export type ConfirmChoice = {
  value: string;
  label: string;
  variant?: "default" | "primary" | "ghost" | "danger" | "selected";
  className?: string;
  autoFocus?: boolean;
};

export type ConfirmOptions = {
  title: string;
  message: string;
  tone?: "amber" | "red";
  choices: ConfirmChoice[];
};

export function ConfirmDialog({
  title,
  message,
  tone = "amber",
  choices,
  onPick,
  onDismiss,
}: ConfirmOptions & {
  onPick: (value: string) => void;
  onDismiss: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onDismiss();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onDismiss]);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" role="alertdialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onDismiss} />
      <div className="panel relative w-full max-w-md overflow-hidden">
        <div className="hazard h-1.5 w-full" aria-hidden="true" />
        <div className="px-5 pb-4 pt-5">
          <div className="mb-2 flex items-center gap-2.5">
            <Lamp tone={tone === "red" ? "red" : "amber"} size="md" />
            <h2 className="plate-lg text-sm text-slate-100">{title}</h2>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">{message}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-white/5 px-5 py-3">
          {choices.map((choice) => (
            <Key
              key={choice.value}
              size="sm"
              variant={choice.variant ?? "default"}
              className={choice.className}
              autoFocus={choice.autoFocus}
              onClick={() => onPick(choice.value)}
            >
              {choice.label}
            </Key>
          ))}
        </div>
      </div>
    </div>
  );
}
