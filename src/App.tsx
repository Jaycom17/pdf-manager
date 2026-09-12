import { useEffect, useState } from "react";
import { CheckCircle2, AlertTriangle, FileOutput, Layers, Scissors } from "lucide-react";
import { checkDependencies, type Deps } from "./lib/backend";
import { BuilderView } from "./views/BuilderView";
import { ConvertView } from "./views/ConvertView";

type Tab = "merge" | "split" | "convert";

const TABS: {
  id: Tab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "merge", label: "Unir", icon: Layers },
  { id: "split", label: "Separar", icon: Scissors },
  { id: "convert", label: "Convertir", icon: FileOutput },
];

export default function App() {
  const [tab, setTab] = useState<Tab>("merge");
  const [deps, setDeps] = useState<Deps | null>(null);

  useEffect(() => {
    checkDependencies()
      .then(setDeps)
      .catch(() => setDeps(null));
  }, []);

  const libreoffice = deps?.libreoffice;

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-4 border-b border-slate-800 bg-slate-900/80 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-600 text-sm font-black text-white">
            P
          </div>
          <span className="text-sm font-semibold text-slate-100">PDF Manager</span>
        </div>

        <nav className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950/60 p-1">
          {TABS.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={[
                  "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition",
                  active
                    ? "bg-sky-600 text-white shadow"
                    : "text-slate-400 hover:text-slate-100",
                ].join(" ")}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div
          className="flex items-center gap-1.5 text-[11px]"
          title={libreoffice ?? "No se detectó LibreOffice"}
        >
          {deps === null ? (
            <span className="text-slate-500">Detectando dependencias…</span>
          ) : libreoffice ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              <span className="text-emerald-300">LibreOffice listo</span>
            </>
          ) : (
            <>
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              <span className="text-amber-300">Sin LibreOffice (Office no disponible)</span>
            </>
          )}
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-hidden p-3">
        {tab === "merge" && <BuilderView key="merge" mode="merge" />}
        {tab === "split" && <BuilderView key="split" mode="split" />}
        {tab === "convert" && <ConvertView deps={deps} />}
      </main>
    </div>
  );
}
