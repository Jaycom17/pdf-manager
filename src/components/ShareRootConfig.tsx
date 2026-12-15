import { useState } from "react";
import { FolderOpen, HardDrive, RefreshCw } from "lucide-react";
import { listPdfs } from "../lib/nuevaeps";
import { DEFAULT_SUPPORT_SHARE_ROOT } from "../lib/facturacion";
import { FieldLabel, Key, Lamp, Plate } from "./panel";

export function ShareRootConfig({
  value,
  onChange,
  title = "Carpeta compartida",
  description,
  defaultRoot = DEFAULT_SUPPORT_SHARE_ROOT,
}: {
  value: string;
  onChange: (value: string) => void;
  title?: string;
  description?: string;
  defaultRoot?: string;
}) {
  const [status, setStatus] = useState<
    { kind: "idle" } | { kind: "checking" } | { kind: "ok"; count: number } | { kind: "error"; message: string }
  >({ kind: "idle" });

  async function test() {
    const root = value.trim();
    if (!root) {
      setStatus({ kind: "error", message: "Escribe la ruta de la carpeta compartida." });
      return;
    }
    setStatus({ kind: "checking" });
    try {
      const files = await listPdfs(root);
      setStatus({ kind: "ok", count: files.length });
    } catch (error) {
      setStatus({ kind: "error", message: String(error) });
    }
  }

  const tone =
    status.kind === "ok"
      ? "green"
      : status.kind === "error"
        ? "red"
        : status.kind === "checking"
          ? "amber"
          : "idle";

  return (
    <section className="panel-flat p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="plate flex items-center gap-1.5 text-slate-200">
            <HardDrive className="h-3.5 w-3.5 text-sky-400" /> {title}
          </h2>
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">
            {description ??
              "De aquí se copian los archivos a una zona temporal para no bloquear los originales."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Lamp tone={tone} size="sm" />
          <Key variant="ghost" size="sm" onClick={() => onChange(defaultRoot)} title="Usar la ruta habitual">
            <RefreshCw className="h-3.5 w-3.5" /> Predeterminada
          </Key>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <label className="flex min-w-0 flex-1 flex-col">
          <FieldLabel>Ruta UNC o carpeta local</FieldLabel>
          <input
            value={value}
            onChange={(event) => {
              onChange(event.target.value);
              setStatus({ kind: "idle" });
            }}
            placeholder={defaultRoot}
            spellCheck={false}
            className="field font-mono text-xs"
          />
        </label>
        <Key variant="ghost" size="sm" onClick={test} disabled={status.kind === "checking"}>
          <FolderOpen className="h-3.5 w-3.5" />
          {status.kind === "checking" ? "Probando…" : "Probar acceso"}
        </Key>
      </div>

      {status.kind === "ok" && (
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-emerald-300">
          <Lamp tone="green" size="sm" /> Carpeta accesible. PDFs en la raíz:{" "}
          <Plate>{status.count}</Plate>
        </p>
      )}
      {status.kind === "error" && (
        <p className="mt-2 break-all text-[11px] text-rose-300">{status.message}</p>
      )}
    </section>
  );
}
