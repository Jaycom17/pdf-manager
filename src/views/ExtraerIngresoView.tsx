import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  Play,
  Trash2,
} from "lucide-react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { ApiConfig } from "../components/ApiConfig";
import { Key, Lamp, Meter, Plate, Readout, StationTitle } from "../components/panel";
import { EXCEL_FILTERS, writeClipboard } from "../lib/excel";
import { fileName } from "../lib/pdf";
import { facturaDigits, listPdfs, padFactura, writeXlsx, type SheetOut } from "../lib/nuevaeps";
import {
  contratoDe,
  fetchFactura,
  incomeDe,
  loadApiConfig,
  parseFacturas,
  saveApiConfig,
  type ApiConfig as ApiConfigValue,
} from "../lib/facturacion";

type IngresoRow = {
  numero: string;
  income: string;
  contrato: string;
  error: string | null;
  loading: boolean;
};

const CONCURRENCY = 5;
const POLL_MS = 2000;

export function ExtraerIngresoView() {
  const [config, setConfig] = useState<ApiConfigValue>(() => loadApiConfig());
  const [input, setInput] = useState("");
  const [results, setResults] = useState<IngresoRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [copied, setCopied] = useState<string | null>(null);
  const [doneKeys, setDoneKeys] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState("");
  const [includeContrato, setIncludeContrato] = useState(true);
  const [soportesDir, setSoportesDir] = useState("");
  const [supportKeys, setSupportKeys] = useState<Set<string>>(() => new Set());
  const [exporting, setExporting] = useState(false);
  const [exportPath, setExportPath] = useState<string | null>(null);

  useEffect(() => {
    saveApiConfig(config);
  }, [config]);

  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  // Vigila la carpeta de soportes: marca en vivo las facturas cuyo PDF ya llegó.
  useEffect(() => {
    if (!soportesDir) {
      setSupportKeys(new Set());
      return;
    }
    let cancelled = false;
    let running = false;
    const tick = async () => {
      if (running || cancelled) return;
      running = true;
      try {
        const files = await listPdfs(soportesDir);
        const keys = new Set<string>();
        for (const path of files) {
          const key = facturaDigits(fileName(path));
          if (key) keys.add(key);
        }
        if (!cancelled) setSupportKeys(keys);
      } catch {
        if (!cancelled) setSupportKeys(new Set());
      } finally {
        running = false;
      }
    };
    tick();
    const timer = setInterval(tick, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [soportesDir]);

  const total = useMemo(() => parseFacturas(input).length, [input]);
  const okCount = results.filter((row) => !row.loading && !row.error).length;
  const failCount = results.filter((row) => !row.loading && row.error).length;
  const hasIncome = results.some((row) => row.income);
  const hasContrato = includeContrato && results.some((row) => row.contrato);
  const supportCount = results.filter((row) => supportKeys.has(row.numero)).length;
  const doneCount = results.filter(
    (row, index) => supportKeys.has(row.numero) || doneKeys.has(`${row.numero}-${index}`),
  ).length;
  const percentage = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  const lamp = busy
    ? "amber"
    : error
      ? "red"
      : results.length > 0 && okCount > 0 && failCount === 0
        ? "green"
        : "idle";

  async function run() {
    const numeros = parseFacturas(input);
    if (numeros.length === 0) {
      setError("Pega al menos un número de factura.");
      return;
    }
    setError("");
    setBusy(true);
    setCopied(null);
    setDoneKeys(new Set());
    setExportPath(null);
    setResults(
      numeros.map((numero) => ({ numero, income: "", contrato: "", error: null, loading: true })),
    );
    setProgress({ done: 0, total: numeros.length });

    let index = 0;
    let done = 0;
    const worker = async () => {
      while (index < numeros.length) {
        const current = index;
        index += 1;
        const numero = numeros[current];
        try {
          const response = await fetchFactura(config, numero);
          const income = incomeDe(response);
          const contrato = includeContrato ? contratoDe(response) : "";
          setResults((prev) => {
            const next = [...prev];
            next[current] = {
              numero,
              income,
              contrato,
              error: income ? null : "La API no devolvió el ingreso",
              loading: false,
            };
            return next;
          });
        } catch (e) {
          setResults((prev) => {
            const next = [...prev];
            next[current] = { numero, income: "", contrato: "", error: String(e), loading: false };
            return next;
          });
        } finally {
          done += 1;
          setProgress({ done, total: numeros.length });
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, numeros.length) }, () => worker()),
    );
    setBusy(false);
  }

  async function copy(value: string, key: string) {
    if (!value) return;
    try {
      await writeClipboard(value);
      setCopied(key);
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }

  async function copyColumn(column: "income" | "contrato" | "numero") {
    const key = `col-${column}`;
    // Una línea por factura (vacía si falta) para que pegue alineado en Excel.
    const values = results.map((row) =>
      column === "numero" ? padFactura(row.numero) : row[column],
    );
    if (!values.some((value) => value)) return;
    await copy(values.join("\n"), key);
  }

  function toggleDone(key: string) {
    setDoneKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }

  async function browseSoportes() {
    const selected = await open({
      directory: true,
      multiple: false,
      title: "Elegir carpeta donde descargas los soportes",
    });
    if (typeof selected === "string") setSoportesDir(selected);
  }

  async function exportDone() {
    const rows: string[][] = [];
    results.forEach((row, index) => {
      const hasSupport = supportKeys.has(row.numero);
      const manual = doneKeys.has(`${row.numero}-${index}`);
      if (!hasSupport && !manual) return;
      rows.push([padFactura(row.numero)]);
    });
    if (rows.length === 0) {
      setError("Aún no hay facturas hechas para exportar.");
      return;
    }
    const chosen = await save({
      defaultPath: "facturas-con-soporte.xlsx",
      filters: EXCEL_FILTERS,
    });
    if (!chosen) return;
    setExporting(true);
    try {
      const sheet: SheetOut = { name: "Soportes", headers: ["Numero Factura"], rows };
      await writeXlsx(chosen, [sheet]);
      setExportPath(chosen);
      setError("");
    } catch (e) {
      setError(String(e));
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<Download className="h-5 w-5" />}
        name="Extraer ingreso"
        description="Consulta el ingreso y marca en vivo las facturas con soporte"
        lamp={lamp}
      >
        {busy && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <ApiConfig value={config} onChange={setConfig} />

        <section className="panel-flat p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <Download className="h-3.5 w-3.5 text-sky-400" /> Facturas
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Pega desde Excel una factura por línea (SJP0000782504, JSP782504, 782504…). Se
                quita el prefijo y los ceros para consultar la API.
              </p>
            </div>
            {input.trim() !== "" && (
              <Key
                variant="ghost"
                size="sm"
                className="shrink-0 hover:!border-rose-500 hover:!text-rose-300"
                onClick={() => {
                  setInput("");
                  setResults([]);
                  setDoneKeys(new Set());
                  setError("");
                  setExportPath(null);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Vaciar
              </Key>
            )}
          </div>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            rows={5}
            spellCheck={false}
            placeholder={"SJP0000782504\nSJP0000782505\nJSP782506"}
            className="field min-h-[110px] font-mono text-xs leading-relaxed"
          />
          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-slate-400">
            <Readout
              value={total}
              label={total === 1 ? "factura detectada" : "facturas detectadas"}
            />
            {results.length > 0 && (
              <>
                <span className="flex items-center gap-1.5">
                  <Lamp tone="green" size="sm" /> {okCount} con ingreso
                </span>
                {failCount > 0 && (
                  <span className="flex items-center gap-1.5">
                    <Lamp tone="amber" size="sm" /> {failCount} con fallas
                  </span>
                )}
              </>
            )}
            <label className="ml-auto flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={includeContrato}
                onChange={(event) => setIncludeContrato(event.target.checked)}
                className="h-4 w-4 accent-sky-500"
              />
              Extraer contrato
            </label>
          </div>
        </section>

        <section className="panel-flat p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <FolderOpen className="h-3.5 w-3.5 text-sky-400" /> Soportes descargados
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Elige la carpeta donde descargas los PDFs (nombrados como la factura). Se marcan
                solas, en tiempo real, cuando el archivo aparece.
              </p>
            </div>
            <Key onClick={browseSoportes} className="shrink-0">
              <FolderOpen className="h-3.5 w-3.5" /> Elegir carpeta
            </Key>
          </div>
          {soportesDir ? (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
              <span className="flex items-center gap-1.5 text-xs text-emerald-300">
                <Lamp tone="green" size="sm" blink /> Vigilando
              </span>
              <Readout value={supportCount} label="con soporte" />
              {doneCount > supportCount && (
                <Readout value={doneCount - supportCount} label="manuales" />
              )}
              <span
                className="well min-w-0 max-w-full flex-1 truncate px-2 py-1 font-mono text-[11px] text-slate-300"
                title={soportesDir}
              >
                {soportesDir}
              </span>
              <Key
                variant="ghost"
                size="sm"
                className="shrink-0 hover:!border-rose-500 hover:!text-rose-300"
                onClick={() => setSoportesDir("")}
                title="Dejar de vigilar la carpeta"
              >
                <Trash2 className="h-3.5 w-3.5" /> Quitar
              </Key>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              Sin carpeta: las facturas solo se marcarán a mano.
            </p>
          )}
        </section>

        {busy && (
          <section className="panel fadein px-4 py-3">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-2">
                <Lamp tone="amber" size="sm" blink />
                <Plate>
                  Consultando {progress.done}/{progress.total}
                </Plate>
              </span>
              <Readout value={`${percentage}%`} label="avance" />
            </div>
            <Meter value={progress.done} total={progress.total} tone="amber" />
          </section>
        )}

        {error && (
          <div className="relay flex items-start gap-2 rounded-xl border border-rose-700/60 bg-rose-950/60 px-3.5 py-2.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {exportPath && (
          <div className="relay flex items-center gap-2 rounded-xl border border-emerald-700/60 bg-emerald-950/50 px-3.5 py-2.5 text-sm text-emerald-200">
            <Check className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1 truncate">Excel exportado: {exportPath}</span>
            <Key variant="ghost" size="sm" onClick={() => revealItemInDir(exportPath)}>
              Abrir carpeta
            </Key>
          </div>
        )}

        {results.length > 0 && (
          <section className="well fadein p-4">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h2 className="plate flex items-center gap-1.5 text-slate-200">
                  <ClipboardCopy className="h-3.5 w-3.5 text-sky-400" /> Ingresos
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Copia con un clic el número de factura o el ingreso de cada fila; usa los botones
                  de los encabezados para copiar la columna completa.
                </p>
              </div>
              <Key
                variant="primary"
                size="sm"
                className="shrink-0"
                onClick={exportDone}
                disabled={exporting || doneCount === 0}
                title="Exportar a Excel las facturas hechas"
              >
                {exporting ? (
                  <Loader2 className="spinner h-3.5 w-3.5" />
                ) : (
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                )}
                Exportar hechos
              </Key>
            </div>

            <div className="well max-h-[520px] overflow-auto">
              <table className="w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    {["#"].map((header) => (
                      <th
                        key={header}
                        className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[10px] text-slate-400"
                      >
                        {header}
                      </th>
                    ))}
                    <th className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[10px] text-slate-400">
                      <span className="flex items-center gap-2">
                        Factura
                        <Key
                          variant="ghost"
                          size="sm"
                          onClick={() => copyColumn("numero")}
                          disabled={busy || results.length === 0}
                          title="Copiar toda la columna de facturas (una por línea)"
                        >
                          {copied === "col-numero" ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-300" /> Copiada
                            </>
                          ) : (
                            <>
                              <ClipboardCopy className="h-3 w-3" /> Columna
                            </>
                          )}
                        </Key>
                      </span>
                    </th>
                    <th className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[10px] text-slate-400">
                      <span className="flex items-center gap-2">
                        Ingreso
                        <Key
                          variant="ghost"
                          size="sm"
                          onClick={() => copyColumn("income")}
                          disabled={busy || !hasIncome}
                          title="Copiar toda la columna de ingreso (una línea por factura)"
                        >
                          {copied === "col-income" ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-300" /> Copiada
                            </>
                          ) : (
                            <>
                              <ClipboardCopy className="h-3 w-3" /> Columna
                            </>
                          )}
                        </Key>
                      </span>
                    </th>
                    {includeContrato && (
                      <th className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[10px] text-slate-400">
                        <span className="flex items-center gap-2">
                          Contrato
                          <Key
                            variant="ghost"
                            size="sm"
                            onClick={() => copyColumn("contrato")}
                            disabled={busy || !hasContrato}
                            title="Copiar toda la columna de contrato (una línea por factura)"
                          >
                            {copied === "col-contrato" ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-300" /> Copiada
                              </>
                            ) : (
                              <>
                                <ClipboardCopy className="h-3 w-3" /> Columna
                              </>
                            )}
                          </Key>
                        </span>
                      </th>
                    )}
                    {["Soporte", "Estado", "Acciones"].map((header) => (
                      <th
                        key={header}
                        className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[10px] text-slate-400"
                      >
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {results.map((row, index) => {
                    const rowKey = `${row.numero}-${index}`;
                    const hasSupport = supportKeys.has(row.numero);
                    const isDone = hasSupport || doneKeys.has(rowKey);
                    return (
                      <tr
                        key={rowKey}
                        className={[
                          "border-b border-slate-800/60 transition",
                          isDone
                            ? "bg-emerald-500/10 hover:bg-emerald-500/15"
                            : "hover:bg-slate-800/40",
                        ].join(" ")}
                      >
                        <td className="px-3 py-2 text-slate-500">{index + 1}</td>
                        <td
                          className={[
                            "px-3 py-2 font-mono",
                            isDone ? "text-emerald-300/80 line-through" : "text-slate-200",
                          ].join(" ")}
                        >
                          <span className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => copy(padFactura(row.numero), `fac-${rowKey}`)}
                              className="cursor-pointer transition hover:text-sky-300"
                              title="Copiar el número de factura"
                            >
                              {padFactura(row.numero)}
                            </button>
                            <Key
                              variant="ghost"
                              size="sm"
                              onClick={() => copy(padFactura(row.numero), `fac-${rowKey}`)}
                              title="Copiar el número de factura"
                            >
                              {copied === `fac-${rowKey}` ? (
                                <Check className="h-3.5 w-3.5 text-emerald-300" />
                              ) : (
                                <ClipboardCopy className="h-3.5 w-3.5" />
                              )}
                            </Key>
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold text-sky-300">
                          {row.loading ? (
                            <span className="flex items-center gap-1.5 text-slate-400">
                              <Loader2 className="spinner h-3.5 w-3.5" /> …
                            </span>
                          ) : (
                            <span className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => copy(row.income, rowKey)}
                                className="cursor-pointer transition hover:text-sky-200"
                                title="Copiar el número de ingreso"
                              >
                                {row.income || "—"}
                              </button>
                              {row.income && (
                                <Key
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => copy(row.income, rowKey)}
                                  title="Copiar el número de ingreso"
                                >
                                  {copied === rowKey ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-300" />
                                  ) : (
                                    <ClipboardCopy className="h-3.5 w-3.5" />
                                  )}
                                </Key>
                              )}
                            </span>
                          )}
                        </td>
                        {includeContrato && (
                          <td className="px-3 py-2 font-mono text-slate-400">
                            {row.contrato || "—"}
                          </td>
                        )}
                        <td className="px-3 py-2">
                          {hasSupport ? (
                            <span className="flex items-center gap-1.5 text-emerald-300">
                              <Lamp tone="green" size="sm" /> Sí
                            </span>
                          ) : (
                            <span className="flex items-center gap-1.5 text-slate-500">
                              <Lamp tone="idle" size="sm" /> —
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {row.loading ? (
                            <span className="flex items-center gap-1.5 text-slate-400">
                              <Lamp tone="amber" size="sm" blink /> Consultando…
                            </span>
                          ) : row.error ? (
                            <span
                              className="flex items-center gap-1.5 text-amber-300"
                              title={row.error}
                            >
                              <Lamp tone="amber" size="sm" /> {row.error}
                            </span>
                          ) : (
                            <span className="flex items-center gap-1.5 text-emerald-300">
                              <Lamp tone="green" size="sm" /> OK
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex items-center justify-end gap-2">
                            {hasSupport ? (
                              <span
                                className="flex items-center gap-1.5 text-xs text-emerald-300"
                                title="El PDF ya está en la carpeta de soportes"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" /> Con soporte
                              </span>
                            ) : (
                              <Key
                                variant={doneKeys.has(rowKey) ? "primary" : "ghost"}
                                size="sm"
                                onClick={() => toggleDone(rowKey)}
                                title={
                                  doneKeys.has(rowKey)
                                    ? "Marcar como pendiente"
                                    : "Marcar como hecha a mano"
                                }
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {doneKeys.has(rowKey) ? "Hecho" : "Marcar"}
                              </Key>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      <footer className="panel-flat mt-3 shrink-0 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <Lamp tone={lamp} size="sm" blink={busy} />
          <span className="min-w-0 flex-1 text-xs text-slate-500">
            {busy
              ? `Consultando ${progress.done}/${progress.total}…`
              : total === 0
                ? "Pega una factura por línea y consulta."
                : `${okCount} de ${total} con ingreso${soportesDir ? ` · ${supportCount} con soporte` : ""}.`}
          </span>
          <Key
            variant="primary"
            onClick={run}
            disabled={busy || total === 0}
            className="px-5 py-2.5 text-sm"
          >
            {busy ? <Loader2 className="spinner h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {busy ? "Consultando…" : "Consultar ingresos"}
          </Key>
        </div>
      </footer>
    </div>
  );
}
