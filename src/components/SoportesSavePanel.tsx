import {
  Archive,
  Check,
  FolderDown,
  Layers,
  Loader2,
  ScanText,
  Trash2,
} from "lucide-react";
import { FieldLabel, Key, Lamp, Plate } from "./panel";

export type SaveMode = "originales" | "unido" | "global" | "organizado";

const MODES: Array<{
  id: SaveMode;
  title: string;
  help: string;
  icon: typeof FolderDown;
}> = [
  {
    id: "originales",
    title: "Carpeta por factura",
    help: "Cada factura en su carpeta con los archivos originales.",
    icon: FolderDown,
  },
  {
    id: "unido",
    title: "Unido por factura",
    help: "Un PDF por factura con los archivos marcados.",
    icon: Archive,
  },
  {
    id: "global",
    title: "Un solo PDF global",
    help: "Todos los archivos marcados en un único PDF.",
    icon: Layers,
  },
  {
    id: "organizado",
    title: "Organizado con plantilla",
    help: "Aplica la plantilla OCR y guarda el resultado ordenado.",
    icon: ScanText,
  },
];

export function SoportesSavePanel({
  mode,
  onModeChange,
  keepOriginals,
  onKeepOriginalsChange,
  destination,
  onChooseDestination,
  onSave,
  canSave,
  busy,
  saving,
  selectedFiles,
  selectedInvoices,
  templateName,
  onOpenTemplates,
  onClearTemps,
  tempCount,
}: {
  mode: SaveMode;
  onModeChange: (mode: SaveMode) => void;
  keepOriginals: boolean;
  onKeepOriginalsChange: (value: boolean) => void;
  destination: string;
  onChooseDestination: () => void;
  onSave: () => void;
  canSave: boolean;
  busy: boolean;
  saving: string | null;
  selectedFiles: number;
  selectedInvoices: number;
  templateName: string;
  onOpenTemplates: () => void;
  onClearTemps: () => void;
  tempCount: number;
}) {
  return (
    <section className="panel p-4">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="plate text-slate-200">Guardar soportes</h2>
          <p className="mt-1 text-xs text-slate-400">
            Solo se guarda lo que marques. Los archivos temporales se borran al
            cerrar la app.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Lamp tone={canSave ? "green" : "idle"} size="sm" />
          <Plate>
            {selectedInvoices} factura(s) · {selectedFiles} archivo(s)
          </Plate>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {MODES.map((item) => {
          const Icon = item.icon;
          const active = mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onModeChange(item.id)}
              className={[
                "rounded-lg border p-3 text-left transition",
                active
                  ? "border-info-500/70 bg-info-950/30"
                  : "border-slate-800 bg-slate-900/40 hover:border-slate-700",
              ].join(" ")}
            >
              <span className="flex items-center gap-2">
                <Icon className={active ? "h-4 w-4 text-info-300" : "h-4 w-4 text-slate-400"} />
                <span className="text-xs font-semibold text-slate-200">{item.title}</span>
                {active && <Check className="ml-auto h-3.5 w-3.5 text-info-300" />}
              </span>
              <span className="mt-1.5 block text-[10px] leading-relaxed text-slate-500">
                {item.help}
              </span>
            </button>
          );
        })}
      </div>

      {mode === "organizado" && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-2">
          <ScanText className="h-4 w-4 text-sky-300" />
          <span className="text-xs text-slate-300">
            Plantilla activa: <strong className="text-slate-100">{templateName}</strong>
          </span>
          <Key variant="ghost" size="sm" onClick={onOpenTemplates} className="ml-auto">
            Cambiar plantilla
          </Key>
        </div>
      )}

      {(mode === "unido" || mode === "organizado") && (
        <label className="mt-3 flex items-center gap-2 text-xs text-slate-400">
          <input
            type="checkbox"
            checked={keepOriginals}
            onChange={(event) => onKeepOriginalsChange(event.target.checked)}
            className="h-3.5 w-3.5 accent-info-500"
          />
          Guardar también los archivos originales en la carpeta de cada factura.
        </label>
      )}

      <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-end">
        <label className="flex min-w-0 flex-col">
          <FieldLabel>Carpeta destino</FieldLabel>
          <div className="flex min-w-0 gap-2">
            <input
              value={destination}
              readOnly
              placeholder="Elige dónde guardar los soportes"
              className="field min-w-0 flex-1 truncate font-mono text-xs"
              title={destination}
            />
            <Key variant="ghost" size="sm" onClick={onChooseDestination}>
              <FolderDown className="h-3.5 w-3.5" /> Elegir
            </Key>
          </div>
        </label>

        <div className="flex flex-wrap items-center gap-2">
          <Key
            variant="ghost"
            size="sm"
            onClick={onClearTemps}
            disabled={busy || tempCount === 0}
            title="Borrar las copias temporales de esta sesión"
          >
            <Trash2 className="h-3.5 w-3.5" /> Vaciar temporales
          </Key>
          <button
            type="button"
            onClick={onSave}
            disabled={!canSave || busy}
            className="key key--primary min-w-[190px] justify-center"
          >
            {busy ? <Loader2 className="spinner h-3.5 w-3.5" /> : <FolderDown className="h-3.5 w-3.5" />}
            {busy ? saving || "Guardando…" : "Guardar seleccionados"}
          </button>
        </div>
      </div>

      <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
        Si no guardas, no queda copia: el original nunca se modifica y la zona
        temporal se elimina al cerrar la app. Los archivos existentes no se
        sobrescriben; se agrega « (2)» si hace falta.
      </p>
    </section>
  );
}
