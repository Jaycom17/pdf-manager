import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ClipboardCheck,
  ClipboardCopy,
  FileSpreadsheet,
  Flag,
  FolderOpen,
  Loader2,
  Trash2,
} from "lucide-react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { listen } from "@tauri-apps/api/event";
import {
  EXCEL_FILTERS,
  configureClipboardWatch,
  listSheets,
  readSheet,
  writeClipboard,
  type PasteStatus,
  type SheetSummary,
} from "../lib/excel";
import { sortSheetRows, writeRecepcionMarks } from "../lib/backend";
import { writeXlsx, type SheetOut } from "../lib/nuevaeps";
import {
  buildRecepcion,
  clearRecepcionState,
  DIAS_HABILES,
  formatFecha,
  loadRecepcionState,
  saveRecepcionState,
  sortOrder,
  vencimiento,
  type RecepcionItem,
  type Vencimiento,
} from "../lib/recepcion";
import { Key, Lamp, Readout, StationTitle, Toast } from "../components/panel";

type LampTone = "green" | "amber" | "red" | "blue" | "idle";

type SaveState = "idle" | "saving" | "saved" | "error" | "unsupported";

/** Recuerda si el copiado en cadena (factura → descripción) está activo. */
const CHAIN_STORAGE_KEY = "recepcion.chain.v1";

const SAVE_META: Record<SaveState, { tone: LampTone; text: string }> = {
  idle: { tone: "idle", text: "" },
  saving: { tone: "amber", text: "Guardando en el Excel…" },
  saved: { tone: "green", text: "Progreso guardado en el Excel" },
  error: { tone: "red", text: "No se pudo guardar en el Excel" },
  unsupported: { tone: "amber", text: "Guardado en la app (el archivo no es .xlsx)" },
};

function marksSignature(received: Set<string>, checkpoints: Set<string>): string {
  return `${[...received].sort().join(",")}||${[...checkpoints].sort().join(",")}`;
}

function vencMeta(venc: Vencimiento | null): { tone: LampTone; text: string } {
  if (!venc) return { tone: "idle", text: "Sin fecha" };
  if (venc.status === "vencida") return { tone: "red", text: `Vencida · ${venc.days} d háb.` };
  if (venc.status === "hoy") return { tone: "amber", text: "Vence hoy" };
  if (venc.status === "urgente") return { tone: "amber", text: `Queda ${venc.days} d háb.` };
  return { tone: "green", text: `Quedan ${venc.days} d háb.` };
}

export function RecepcionDevolucionesView() {
  const [filePath, setFilePath] = useState("");
  const [sheets, setSheets] = useState<SheetSummary[]>([]);
  const [sheetName, setSheetName] = useState("");
  const [items, setItems] = useState<RecepcionItem[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [received, setReceived] = useState<Set<string>>(() => new Set());
  const [checkpoints, setCheckpoints] = useState<Set<string>>(() => new Set());
  const [hideReceived, setHideReceived] = useState(false);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [exportPath, setExportPath] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [copied, setCopied] = useState<string | null>(null);
  const [paste, setPaste] = useState<PasteStatus | null>(null);
  const [chainEnabled, setChainEnabled] = useState(() => {
    try {
      return localStorage.getItem(CHAIN_STORAGE_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [toast, setToast] = useState<{ tone: "green" | "amber"; message: string } | null>(null);
  const lastSaved = useRef<string>("");
  const saveTimer = useRef<number | null>(null);
  const persistRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (copied === null) return;
    const timer = setTimeout(() => setCopied(null), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    try {
      localStorage.setItem(CHAIN_STORAGE_KEY, chainEnabled ? "1" : "0");
    } catch {
      // Sin persistencia disponible; no es crítico.
    }
    if (!chainEnabled) {
      void configureClipboardWatch(false, []).catch(() => {});
    }
  }, [chainEnabled]);

  useEffect(() => {
    let disposed = false;
    let unlistenStatus: (() => void) | undefined;

    // La estación no usa el reemplazo automático del portapapeles: solo
    // aprovecha el "segundo valor armado" para Ctrl+Shift+V.
    void configureClipboardWatch(false, []).catch(() => {});

    void listen<PasteStatus>("clipboard-armed", (event) => {
      if (!disposed) setPaste(event.payload);
    }).then((unlisten) => {
      if (disposed) unlisten();
      else unlistenStatus = unlisten;
    });

    return () => {
      disposed = true;
      unlistenStatus?.();
      // Al salir de la estación no debe quedar ningún atajo global registrado.
      void configureClipboardWatch(false, []).catch(() => {});
    };
  }, []);

  async function loadFile(path: string, sheet?: string) {
    // Guarda de inmediato cualquier cambio pendiente del archivo anterior.
    persistRef.current();
    setLoading(true);
    setError("");
    setExportPath(null);
    try {
      const list = await listSheets(path);
      setSheets(list);
      const chosen = sheet ?? list[0]?.name ?? "";
      let data = await readSheet(path, chosen);

      // Si el archivo viene desordenado, se ordena por fecha en el propio Excel.
      if (/\.xlsx$/i.test(path)) {
        const { order, sorted } = sortOrder(data);
        if (!sorted && order.length > 0) {
          try {
            await sortSheetRows(path, chosen, order);
            data = await readSheet(path, chosen);
          } catch (e) {
            setError(`No se pudo ordenar el Excel (¿está abierto?): ${e}`);
          }
        }
      }

      const built = buildRecepcion(data);
      let nextReceived: Set<string>;
      let nextCheckpoints: Set<string>;
      if (built.hasMarks) {
        // El propio Excel ya trae el progreso guardado.
        nextReceived = new Set(built.items.filter((item) => item.hecho).map((item) => item.id));
        nextCheckpoints = new Set(
          built.items.filter((item) => item.checkpoint).map((item) => item.id),
        );
      } else {
        const state = loadRecepcionState(`${path}::${chosen}`);
        const ids = new Set(built.items.map((item) => item.id));
        nextReceived = new Set(state.received.filter((id) => ids.has(id)));
        nextCheckpoints = new Set(state.checkpoints.filter((id) => ids.has(id)));
      }
      lastSaved.current = marksSignature(nextReceived, nextCheckpoints);
      setItems(built.items);
      setMissing(built.missing);
      setReceived(nextReceived);
      setCheckpoints(nextCheckpoints);
      setSaveState("idle");
      setFilePath(path);
      setSheetName(chosen);
    } catch (e) {
      setError(String(e));
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  async function browse() {
    const selected = await open({ multiple: false, filters: EXCEL_FILTERS });
    if (!selected || Array.isArray(selected)) return;
    await loadFile(selected);
  }

  const canWriteFile = /\.xlsx$/i.test(filePath);

  async function persist() {
    if (!filePath || !sheetName) return;
    const signature = marksSignature(received, checkpoints);
    if (signature === lastSaved.current) {
      setSaveState((prev) => (prev === "saving" ? "idle" : prev));
      return;
    }
    if (!canWriteFile) {
      lastSaved.current = signature;
      setSaveState("unsupported");
      return;
    }
    setSaveState("saving");
    try {
      const marks = items.map((item) => ({
        row: item.rowIndex,
        hecho: received.has(item.id),
        checkpoint: checkpoints.has(item.id),
      }));
      await writeRecepcionMarks(filePath, sheetName, marks);
      lastSaved.current = signature;
      setSaveState("saved");
      setError("");
    } catch (e) {
      setSaveState("error");
      setError(`No se pudo guardar el progreso en el Excel (¿está abierto?): ${e}`);
    }
  }

  persistRef.current = () => {
    if (saveTimer.current) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    void persist();
  };

  useEffect(() => () => persistRef.current(), []);

  useEffect(() => {
    if (!filePath || !sheetName) return;
    // Respaldo en la app (por si el archivo no es .xlsx o no se puede escribir).
    saveRecepcionState(`${filePath}::${sheetName}`, {
      received: [...received],
      checkpoints: [...checkpoints],
    });
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void persist();
    }, 800);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, sheetName, received, checkpoints]);

  const checkpointIndex = useMemo(() => {
    let max = -1;
    items.forEach((item, index) => {
      if (checkpoints.has(item.id)) max = index;
    });
    return max;
  }, [items, checkpoints]);

  const enriched = useMemo(
    () => items.map((item) => ({ item, venc: vencimiento(item.fecha) })),
    [items],
  );

  const receivedCount = items.filter((item) => received.has(item.id)).length;
  const vencidas = enriched.filter((entry) => entry.venc?.status === "vencida").length;
  const exportables = items.filter(
    (item, index) => index > checkpointIndex && received.has(item.id),
  );
  const visible = hideReceived ? items.filter((item) => !received.has(item.id)) : items;

  const chainStatus = useMemo<{ tone: LampTone; text: string }>(() => {
    if (!chainEnabled) {
      return { tone: "idle", text: "Copiado con descripción desactivado" };
    }
    if (paste?.armed) {
      const factura = paste.mapped ? ` para ${paste.mapped}` : "";
      return paste.hotkey
        ? { tone: "green", text: `Descripción lista${factura} · ${paste.shortcut}` }
        : { tone: "amber", text: `Descripción lista${factura} · atajo no disponible` };
    }
    return { tone: "idle", text: "Copia una factura para dejar la descripción lista" };
  }, [chainEnabled, paste]);

  async function copy(value: string, key: string): Promise<boolean> {
    if (!value) return false;
    try {
      const status = await writeClipboard(value);
      setPaste(status);
      setCopied(key);
      setError("");
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    }
  }

  /**
   * Copia la factura y deja su descripción armada para Ctrl+Shift+V.
   * El portapapeles sigue teniendo la factura: Ctrl+V pega la factura y
   * Ctrl+Shift+V pega la descripción.
   */
  async function copyFactura(item: RecepcionItem) {
    const descripcion = item.descripcion.trim();
    try {
      const status = await writeClipboard(
        item.factura,
        chainEnabled && descripcion ? item.descripcion : undefined,
      );
      setPaste(status);
      setCopied(`fac-${item.id}`);
      setError("");
      if (!chainEnabled) return;
      if (!descripcion) {
        setToast({
          tone: "amber",
          message: `Factura ${item.factura} copiada. Esta fila no tiene descripción para dejar lista.`,
        });
        return;
      }
      if (status.armed && status.hotkey) {
        setToast({
          tone: "green",
          message: `Factura ${item.factura} copiada. Ctrl+V pega la factura; ${status.shortcut} pega la descripción.`,
        });
      } else {
        setToast({
          tone: "amber",
          message: `Factura ${item.factura} copiada, pero la descripción no quedó lista. Revisa el aviso del atajo.`,
        });
      }
    } catch (e) {
      setError(String(e));
    }
  }

  async function copyArmedDescription() {
    const value = paste?.original;
    if (!value) return;
    if (await copy(value, "desc-armed")) {
      setToast({
        tone: "green",
        message: "Descripción copiada al portapapeles. Pégala con Ctrl+V.",
      });
    }
  }

  function toggleReceived(id: string) {
    setReceived((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleCheckpoint(id: string) {
    setCheckpoints((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function resetMarks() {
    setReceived(new Set());
    setCheckpoints(new Set());
    if (filePath && sheetName) clearRecepcionState(`${filePath}::${sheetName}`);
  }

  async function exportTramite() {
    if (exportables.length === 0) {
      setError("No hay devoluciones recibidas después del último checkpoint.");
      return;
    }
    const chosen = await save({
      defaultPath: "recepcion-tramite.xlsx",
      filters: EXCEL_FILTERS,
    });
    if (!chosen) return;
    setExporting(true);
    try {
      const sheet: SheetOut = {
        name: "Tramite",
        headers: ["Numero Factura", "Codigo Devolucion/Glosa", "Descripcion"],
        rows: exportables.map((item) => [item.factura, item.codigo, item.descripcion]),
      };
      await writeXlsx(chosen, [sheet]);
      setExportPath(chosen);
      setError("");
    } catch (e) {
      setError(String(e));
    } finally {
      setExporting(false);
    }
  }

  const lamp: LampTone = loading || exporting ? "amber" : error ? "red" : items.length > 0 ? "green" : "idle";
  const checkpointItem = checkpointIndex >= 0 ? items[checkpointIndex] : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<ClipboardCheck className="h-5 w-5" />}
        name="Recepción devoluciones"
        description={`Ordena por fecha, controla los ${DIAS_HABILES} días hábiles y exporta a trámite`}
        lamp={lamp}
      >
        {loading && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section className="panel-flat p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <FileSpreadsheet className="h-3.5 w-3.5 text-sky-400" /> Archivo de devoluciones
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Se ordena de la más vieja a la más nueva por <span className="font-mono">Fecha_Hora_Glosa</span>.
                Cada una vence a los {DIAS_HABILES} días hábiles.
              </p>
            </div>
            <Key onClick={browse} disabled={loading}>
              <FolderOpen className="h-3.5 w-3.5" /> Cargar Excel
            </Key>
          </div>
          {filePath && (
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <span
                className="well min-w-0 max-w-full flex-1 truncate px-2 py-1 font-mono text-[11px] text-slate-300"
                title={filePath}
              >
                {filePath}
              </span>
              {sheets.length > 1 && (
                <select
                  value={sheetName}
                  onChange={(event) => loadFile(filePath, event.target.value)}
                  className="field text-xs"
                >
                  {sheets.map((sheet) => (
                    <option key={sheet.name} value={sheet.name}>
                      {sheet.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          {missing.length > 0 && (
            <p className="mt-2 flex items-center gap-2 text-xs text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" /> No se encontraron columnas: {missing.join(", ")}
            </p>
          )}
        </section>

        {error && (
          <div className="relay flex items-start gap-2 rounded-xl border border-rose-700/60 bg-rose-950/60 px-3.5 py-2.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {paste?.hotkeyError && (
          <div className="relay flex items-start gap-2 rounded-xl border border-amber-700/60 bg-amber-950/60 px-3.5 py-2.5 text-sm text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{paste.hotkeyError}</span>
          </div>
        )}

        {paste?.pasteError && (
          <div className="relay flex items-start gap-2 rounded-xl border border-rose-700/60 bg-rose-950/60 px-3.5 py-2.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{paste.pasteError}</span>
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

        {items.length > 0 && (
          <>
            <section className="panel-flat p-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Readout value={items.length} label="devoluciones" />
                <span className="flex items-center gap-1.5 text-xs text-emerald-300">
                  <Lamp tone="green" size="sm" /> {receivedCount} recibidas
                </span>
                <span className="flex items-center gap-1.5 text-xs text-slate-400">
                  <Lamp tone="idle" size="sm" /> {items.length - receivedCount} pendientes
                </span>
                {vencidas > 0 && (
                  <span className="flex items-center gap-1.5 text-xs text-rose-300">
                    <Lamp tone="red" size="sm" /> {vencidas} vencidas
                  </span>
                )}
                <span className="flex items-center gap-1.5 text-xs text-sky-300">
                  <Lamp tone="blue" size="sm" /> {exportables.length} por exportar
                </span>
                <div className="ml-auto flex flex-wrap items-center gap-3">
                  <label
                    className="flex items-center gap-2 text-xs text-slate-300"
                    title="Al copiar una factura, deja su descripción lista para Ctrl+Shift+V"
                  >
                    <input
                      type="checkbox"
                      checked={chainEnabled}
                      onChange={(event) => setChainEnabled(event.target.checked)}
                      className="h-4 w-4 accent-sky-500"
                    />
                    Copiar con descripción
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={hideReceived}
                      onChange={(event) => setHideReceived(event.target.checked)}
                      className="h-4 w-4 accent-sky-500"
                    />
                    Ocultar recibidas
                  </label>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
                <span className="flex items-center gap-2">
                  <Flag className="h-3 w-3 text-amber-400" />
                  {checkpointItem
                    ? `Checkpoint actual en ${checkpointItem.factura}: se exportan las recibidas posteriores.`
                    : "Sin checkpoint: se exportan todas las recibidas."}
                </span>
                <span className="flex items-center gap-1.5">
                  <Lamp
                    tone={chainStatus.tone}
                    size="sm"
                    blink={chainEnabled && (paste?.armed ?? false)}
                  />
                  <span className={chainStatus.tone === "amber" ? "text-amber-300" : "text-slate-400"}>
                    {chainStatus.text}
                  </span>
                </span>
                {paste?.armed && !paste.hotkey && paste.original && (
                  <Key variant="ghost" size="sm" onClick={() => void copyArmedDescription()}>
                    <ClipboardCopy className="h-3.5 w-3.5" /> Copiar descripción
                  </Key>
                )}
                {saveState !== "idle" && (
                  <span className="flex items-center gap-1.5">
                    <Lamp tone={SAVE_META[saveState].tone} size="sm" />
                    <span className={saveState === "error" ? "text-rose-300" : "text-slate-400"}>
                      {SAVE_META[saveState].text}
                    </span>
                  </span>
                )}
              </div>
            </section>

            <section className="panel fadein p-4">
              <div className="well max-h-[560px] overflow-auto">
                <table className="w-full border-collapse text-[13px]">
                  <thead>
                    <tr>
                      {["Recibí", "Checkpoint", "Vence", "Fecha", "Factura", "Código", "Descripción"].map(
                        (header) => (
                          <th
                            key={header}
                            className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[10px] text-slate-400"
                          >
                            {header}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((item) => {
                      const venc = vencimiento(item.fecha);
                      const meta = vencMeta(venc);
                      const isReceived = received.has(item.id);
                      const isCheckpoint = checkpoints.has(item.id);
                      return (
                        <tr
                          key={item.id}
                          className={[
                            "border-b border-slate-800/60 transition",
                            isCheckpoint
                              ? "border-t-2 border-t-amber-500/70 bg-amber-500/5"
                              : "",
                            isReceived ? "bg-emerald-500/10 hover:bg-emerald-500/15" : "hover:bg-slate-800/40",
                          ].join(" ")}
                        >
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={isReceived}
                              onChange={() => toggleReceived(item.id)}
                              className="h-4 w-4 accent-emerald-500"
                              aria-label="Recibida"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <button
                              onClick={() => toggleCheckpoint(item.id)}
                              title={isCheckpoint ? "Quitar checkpoint" : "Poner checkpoint aquí"}
                              className={[
                                "flex h-6 w-6 items-center justify-center rounded border transition",
                                isCheckpoint
                                  ? "border-amber-500 bg-amber-500/20 text-amber-300"
                                  : "border-slate-700 text-slate-500 hover:border-amber-500 hover:text-amber-300",
                              ].join(" ")}
                            >
                              <Flag className="h-3.5 w-3.5" />
                            </button>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2">
                            <span className="flex items-center gap-1.5 text-xs">
                              <Lamp tone={meta.tone} size="sm" />
                              <span className="text-slate-300">{meta.text}</span>
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-400">
                            {formatFecha(item.fecha)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-200">
                            <span className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => copyFactura(item)}
                                className="cursor-pointer transition hover:text-sky-300"
                                title={
                                  chainEnabled
                                    ? "Copiar la factura y dejar la descripción lista (Ctrl+Shift+V)"
                                    : "Copiar el número de factura"
                                }
                              >
                                {item.factura}
                              </button>
                              <Key
                                variant="ghost"
                                size="sm"
                                onClick={() => copyFactura(item)}
                                title={
                                  chainEnabled
                                    ? "Copiar la factura y dejar la descripción lista (Ctrl+Shift+V)"
                                    : "Copiar el número de factura"
                                }
                              >
                                {copied === `fac-${item.id}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-300" />
                                ) : (
                                  <ClipboardCopy className="h-3.5 w-3.5" />
                                )}
                              </Key>
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-sky-300">
                            {item.codigo || "—"}
                          </td>
                          <td className="px-3 py-2 text-slate-400">
                            <span className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => copy(item.descripcion, `desc-${item.id}`)}
                                className="block max-w-[420px] cursor-pointer truncate text-left transition hover:text-slate-200"
                                title={item.descripcion || "Copiar la descripción"}
                              >
                                {item.descripcion || "—"}
                              </button>
                              {item.descripcion && (
                                <Key
                                  variant="ghost"
                                  size="sm"
                                  className="shrink-0"
                                  onClick={() => copy(item.descripcion, `desc-${item.id}`)}
                                  title="Copiar la descripción"
                                >
                                  {copied === `desc-${item.id}` ? (
                                    <Check className="h-3.5 w-3.5 text-emerald-300" />
                                  ) : (
                                    <ClipboardCopy className="h-3.5 w-3.5" />
                                  )}
                                </Key>
                              )}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>

      <footer className="panel-flat mt-3 shrink-0 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <Lamp tone={lamp} size="sm" blink={loading || exporting} />
          <span className="min-w-0 flex-1 text-xs text-slate-500">
            {items.length === 0
              ? "Carga el Excel de devoluciones para empezar."
              : `${receivedCount} recibidas de ${items.length} · ${exportables.length} listas para trámite.`}
          </span>
          {items.length > 0 && (
            <>
              <Key variant="ghost" onClick={resetMarks} title="Borrar recibidas y checkpoints">
                <Trash2 className="h-3.5 w-3.5" /> Limpiar marcas
              </Key>
              <Key
                onClick={() => void persist()}
                disabled={saveState === "saving" || !canWriteFile}
                title={
                  canWriteFile
                    ? "Guardar el progreso en el Excel ahora"
                    : "Solo se puede guardar en archivos .xlsx"
                }
              >
                {saveState === "saving" ? (
                  <Loader2 className="spinner h-3.5 w-3.5" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                Guardar progreso
              </Key>
            </>
          )}
          <Key
            variant="primary"
            onClick={exportTramite}
            disabled={exporting || exportables.length === 0}
            className="px-5 py-2.5 text-sm"
          >
            {exporting ? (
              <Loader2 className="spinner h-3.5 w-3.5" />
            ) : (
              <FileSpreadsheet className="h-3.5 w-3.5" />
            )}
            {exporting ? "Exportando…" : `Exportar a trámite (${exportables.length})`}
          </Key>
        </div>
      </footer>

      {toast && (
        <Toast tone={toast.tone} message={toast.message} onClose={() => setToast(null)} />
      )}
    </div>
  );
}
