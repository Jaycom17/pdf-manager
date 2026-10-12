import { useCallback, useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  FilePlus,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Save,
  Timer,
  X,
} from "lucide-react";
import { writeFile, uniqueOutputPath } from "../lib/backend";
import { extension, fileDir, fileName, fileStem, uid } from "../lib/pdf";
import { blankXlsx, snapshotToXlsx } from "../lib/univer/xlsx-snapshot";
import { Key, Lamp, Plate } from "../components/panel";
import { ConfirmDialog, type ConfirmOptions } from "../components/ConfirmDialog";
import { SheetSurface, type SheetController } from "./SheetSurface";
import { PdfViewer } from "./PdfViewer";

export type ViewerRequest = { paths: string[]; nonce: number };

type ViewerTab = {
  id: string;
  kind: "sheet" | "pdf";
  path: string;
  title: string;
  dirty: boolean;
};

const SHEET_EXT = new Set(["xlsx", "xlsm"]);
const PDF_EXT = new Set(["pdf"]);

const AUTOSAVE_KEY = "workspace.autosave.v1";
const AUTOSAVE_DELAY = 1500;

type SaveOptions = { silent?: boolean; commit?: boolean };

function kindOf(path: string): "sheet" | "pdf" | null {
  const ext = extension(path);
  if (SHEET_EXT.has(ext)) return "sheet";
  if (PDF_EXT.has(ext)) return "pdf";
  return null;
}

type DocumentWorkspaceProps = {
  request: ViewerRequest | null;
  visible: boolean;
  onClose: () => void;
  onNotice: (message: string) => void;
};

export function DocumentWorkspace({ request, visible, onClose, onNotice }: DocumentWorkspaceProps) {
  const [tabs, setTabs] = useState<ViewerTab[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef(0);
  const [confirmState, setConfirmState] = useState<
    (ConfirmOptions & { resolve: (value: string | null) => void }) | null
  >(null);
  const tabsRef = useRef<ViewerTab[]>([]);
  const controllers = useRef(new Map<string, SheetController>());
  tabsRef.current = tabs;

  const [autoSave, setAutoSave] = useState(() => {
    try {
      return localStorage.getItem(AUTOSAVE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [autoStatus, setAutoStatus] = useState<"idle" | "saving" | "saved">("idle");
  const autoSaveRef = useRef(autoSave);
  const autoTimer = useRef<number | null>(null);
  const autoStatusTimer = useRef<number | null>(null);
  const autoRunning = useRef(false);
  const scheduleAutoSaveRef = useRef<() => void>(() => {});
  autoSaveRef.current = autoSave;

  const activate = useCallback((id: string | null) => setActiveId(id), []);

  const showFlash = useCallback((message: string) => {
    setFlash(message);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(null), 1800);
  }, []);

  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
      if (autoTimer.current) window.clearTimeout(autoTimer.current);
      if (autoStatusTimer.current) window.clearTimeout(autoStatusTimer.current);
    },
    [],
  );

  useEffect(() => {
    try {
      localStorage.setItem(AUTOSAVE_KEY, autoSave ? "1" : "0");
    } catch {
      // Sin persistencia disponible; no es crítico.
    }
  }, [autoSave]);

  const confirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<string | null>((resolve) => setConfirmState({ ...options, resolve })),
    [],
  );

  const resolveConfirm = useCallback((value: string | null) => {
    setConfirmState((current) => {
      current?.resolve(value);
      return null;
    });
  }, []);

  const openPaths = useCallback(
    (paths: string[]) => {
      const current = tabsRef.current;
      const known = new Map(current.map((tab) => [tab.path, tab]));
      const additions: ViewerTab[] = [];
      let focus: string | null = null;
      for (const path of paths) {
        const kind = kindOf(path);
        if (!kind) {
          onNotice(`«${fileName(path)}» no se abre aquí. Solo .xlsx, .xlsm y .pdf.`);
          continue;
        }
        const found = known.get(path);
        if (found) {
          focus = found.id;
          continue;
        }
        const tab: ViewerTab = { id: uid(), kind, path, title: fileName(path), dirty: false };
        known.set(path, tab);
        additions.push(tab);
        focus = tab.id;
      }
      if (additions.length > 0) setTabs((prev) => [...prev, ...additions]);
      if (focus) setActiveId(focus);
    },
    [onNotice],
  );

  useEffect(() => {
    if (request && request.paths.length > 0) openPaths(request.paths);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request?.nonce]);

  const pickFiles = async () => {
    const selected = await open({
      multiple: true,
      title: "Abrir documentos",
      filters: [{ name: "Excel y PDF", extensions: ["xlsx", "xlsm", "pdf"] }],
    });
    if (!selected) return;
    openPaths(Array.isArray(selected) ? selected : [selected]);
  };

  const createNewFile = async () => {
    const chosen = await save({
      title: "Crear nuevo Excel",
      defaultPath: "Libro1.xlsx",
      filters: [{ name: "Excel", extensions: ["xlsx"] }],
    });
    if (!chosen) return;
    const target = /\.xlsx$/i.test(chosen) ? chosen : `${chosen}.xlsx`;
    setBusy(true);
    try {
      const bytes = await blankXlsx();
      await writeFile(target, bytes);
      openPaths([target]);
      showFlash(`Creado «${fileName(target)}»`);
    } catch (error) {
      onNotice(`No se pudo crear el archivo: ${String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const markDirty = useCallback((id: string) => {
    setTabs((prev) => prev.map((tab) => (tab.id === id ? { ...tab, dirty: true } : tab)));
    if (autoSaveRef.current) scheduleAutoSaveRef.current();
  }, []);

  const cycle = useCallback(
    (delta: number) => {
      const list = tabsRef.current;
      if (list.length < 2) return;
      const index = list.findIndex((tab) => tab.id === activeId);
      const next = (index + delta + list.length) % list.length;
      setActiveId(list[next].id);
    },
    [activeId],
  );

  const saveTab = useCallback(
    async (tab: ViewerTab, overwrite: boolean, options: SaveOptions = {}) => {
      const { silent = false, commit = true } = options;
      if (tab.kind !== "sheet") return false;
      const controller = controllers.current.get(tab.id);
      if (!controller) {
        if (!silent) onNotice("El documento todavía se está cargando.");
        return false;
      }
      if (!silent) setBusy(true);
      try {
        if (commit) await controller.commitEdits();
        const snapshot = controller.saveSnapshot();
        const bytes = await snapshotToXlsx(snapshot);
        const dir = fileDir(tab.path);
        const target = overwrite
          ? tab.path
          : await uniqueOutputPath(dir, `${fileStem(tab.path)} (editado).xlsx`);
        await writeFile(target, bytes);
        setTabs((prev) => prev.map((item) => (item.id === tab.id ? { ...item, dirty: false } : item)));
        if (!silent) showFlash(`Guardado «${fileName(target)}»`);
        return true;
      } catch (error) {
        onNotice(`No se pudo guardar: ${String(error)}`);
        return false;
      } finally {
        if (!silent) setBusy(false);
      }
    },
    [onNotice, showFlash],
  );

  const saveActive = useCallback(
    (overwrite: boolean) => {
      const tab = tabsRef.current.find((item) => item.id === activeId);
      if (!tab || tab.kind !== "sheet") return;
      void saveTab(tab, overwrite);
    },
    [activeId, saveTab],
  );

  const saveAllDirty = useCallback(
    async (options: SaveOptions = {}) => {
      const dirty = tabsRef.current.filter((tab) => tab.kind === "sheet" && tab.dirty);
      let allOk = true;
      for (const tab of dirty) {
        const ok = await saveTab(tab, true, options);
        if (!ok) allOk = false;
      }
      return allOk;
    },
    [saveTab],
  );

  const runAutoSave = useCallback(async () => {
    if (autoRunning.current) return;
    const dirty = tabsRef.current.filter((tab) => tab.kind === "sheet" && tab.dirty);
    if (dirty.length === 0) return;
    autoRunning.current = true;
    setAutoStatus("saving");
    if (autoStatusTimer.current) window.clearTimeout(autoStatusTimer.current);
    try {
      // Sin `commit`: no interrumpe una celda que se esté editando.
      await saveAllDirty({ silent: true, commit: false });
      setAutoStatus("saved");
      autoStatusTimer.current = window.setTimeout(() => setAutoStatus("idle"), 1500);
    } finally {
      autoRunning.current = false;
    }
  }, [saveAllDirty]);

  const scheduleAutoSave = useCallback(() => {
    if (autoTimer.current) window.clearTimeout(autoTimer.current);
    autoTimer.current = window.setTimeout(() => {
      autoTimer.current = null;
      void runAutoSave();
    }, AUTOSAVE_DELAY);
  }, [runAutoSave]);

  scheduleAutoSaveRef.current = scheduleAutoSave;

  const toggleAutoSave = useCallback(() => {
    const next = !autoSaveRef.current;
    setAutoSave(next);
    if (next) {
      scheduleAutoSave();
    } else if (autoTimer.current) {
      window.clearTimeout(autoTimer.current);
      autoTimer.current = null;
      setAutoStatus("idle");
    }
  }, [scheduleAutoSave]);

  const closeTab = useCallback(
    async (id: string) => {
      const tab = tabsRef.current.find((item) => item.id === id);
      if (!tab) return;
      if (tab.dirty) {
        const choice = await confirm({
          title: "Cambios sin guardar",
          message: `«${tab.title}» tiene cambios sin guardar. ¿Qué quieres hacer?`,
          tone: "amber",
          choices: [
            { value: "save", label: "Guardar y cerrar", variant: "primary", autoFocus: true },
            {
              value: "discard",
              label: "Cerrar sin guardar",
              variant: "ghost",
              className: "text-rose-300",
            },
            { value: "cancel", label: "Cancelar" },
          ],
        });
        if (choice === "cancel" || choice === null) return;
        if (choice === "save") {
          const ok = await saveTab(tab, true);
          if (!ok) return;
        }
      }
      const list = tabsRef.current;
      const index = list.findIndex((item) => item.id === id);
      const remaining = list.filter((item) => item.id !== id);
      setTabs(remaining);
      if (activeId === id) {
        const next = remaining[index] ?? remaining[index - 1] ?? null;
        setActiveId(next ? next.id : null);
      }
    },
    [activeId, confirm, saveTab],
  );

  // Al cerrar la ventana con cambios sin guardar, pregunta antes de salir.
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let unregistered = false;
    const appWindow = getCurrentWindow();
    appWindow
      .onCloseRequested(async (event) => {
        const dirty = tabsRef.current.filter((tab) => tab.kind === "sheet" && tab.dirty);
        if (dirty.length === 0) return;
        event.preventDefault();
        const choice = await confirm({
          title: "Cambios sin guardar",
          message:
            dirty.length === 1
              ? `«${dirty[0].title}» tiene cambios sin guardar. ¿Guardar antes de cerrar el programa?`
              : `Tienes ${dirty.length} documentos con cambios sin guardar. ¿Guardar antes de cerrar el programa?`,
          tone: "amber",
          choices: [
            { value: "save", label: "Guardar y salir", variant: "primary", autoFocus: true },
            {
              value: "discard",
              label: "Salir sin guardar",
              variant: "ghost",
              className: "text-rose-300",
            },
            { value: "cancel", label: "Cancelar" },
          ],
        });
        if (choice === "cancel" || choice === null) return;
        if (choice === "save") {
          const saved = await saveAllDirty();
          if (!saved) return;
        }
        await appWindow.destroy();
      })
      .then((fn) => {
        if (unregistered) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);
    return () => {
      unregistered = true;
      unlisten?.();
    };
  }, [confirm, saveAllDirty]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!visible) return;
      if (event.ctrlKey && event.key === "Tab") {
        event.preventDefault();
        cycle(event.shiftKey ? -1 : 1);
      } else if (event.ctrlKey && (event.key === "PageDown" || event.key === "PageUp")) {
        event.preventDefault();
        cycle(event.key === "PageDown" ? 1 : -1);
      } else if (event.ctrlKey && (event.key === "w" || event.key === "W")) {
        event.preventDefault();
        if (activeId) closeTab(activeId);
      } else if (event.ctrlKey && (event.key === "s" || event.key === "S")) {
        event.preventDefault();
        saveActive(true);
      }
    };
    // En fase de captura para que Ctrl+S funcione aunque el editor de la celda tenga el foco.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [activeId, closeTab, cycle, saveActive, visible]);

  // Al volver al espacio de documentos, Univer recalcula el tamaño.
  useEffect(() => {
    if (!visible) return;
    const frame = window.requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return () => window.cancelAnimationFrame(frame);
  }, [visible]);

  const back = async () => {
    const dirty = tabsRef.current.filter((tab) => tab.kind === "sheet" && tab.dirty);
    if (dirty.length > 0) {
      const choice = await confirm({
        title: "Cambios sin guardar",
        message:
          dirty.length === 1
            ? `«${dirty[0].title}» tiene cambios sin guardar. ¿Guardar antes de volver a las estaciones?`
            : `Tienes ${dirty.length} documentos con cambios sin guardar. ¿Guardar antes de volver a las estaciones?`,
        tone: "amber",
        choices: [
          { value: "save", label: "Guardar y salir", variant: "primary", autoFocus: true },
          {
            value: "discard",
            label: "Salir sin guardar",
            variant: "ghost",
            className: "text-rose-300",
          },
          { value: "cancel", label: "Cancelar" },
        ],
      });
      if (choice === "cancel" || choice === null) return;
      if (choice === "save") {
        const saved = await saveAllDirty();
        if (!saved) return;
      }
    }
    onClose();
  };

  const active = tabs.find((tab) => tab.id === activeId) ?? null;

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-slate-975">
      <header className="fascia relative flex h-12 shrink-0 items-center gap-3 px-4">
        <span className="screw absolute left-1.5 top-1.5" aria-hidden="true" />
        <span className="screw absolute bottom-1.5 left-1.5" aria-hidden="true" />

        <Key size="sm" onClick={back} title="Volver a las estaciones">
          <ArrowLeft className="h-3.5 w-3.5" /> Estaciones
        </Key>

        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const isActive = tab.id === activeId;
            const Icon = tab.kind === "sheet" ? FileSpreadsheet : FileText;
            return (
              <div
                key={tab.id}
                className={[
                  "group flex shrink-0 items-center gap-1.5 rounded-t-lg border-b-2 px-2.5 py-1.5 transition",
                  isActive
                    ? "border-sky-400 bg-slate-800/80 text-slate-100"
                    : "border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-200",
                ].join(" ")}
              >
                <button
                  onClick={() => activate(tab.id)}
                  onAuxClick={(event) => {
                    if (event.button === 1) closeTab(tab.id);
                  }}
                  className="flex max-w-[13rem] items-center gap-1.5 text-xs"
                  title={tab.path}
                >
                  <Lamp tone={isActive ? "amber" : tab.dirty ? "red" : "idle"} size="sm" />
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{tab.title}</span>
                  {tab.dirty && <span className="plate text-[9px] text-amber-300">•</span>}
                </button>
                <button
                  onClick={() => closeTab(tab.id)}
                  className="rounded p-0.5 text-slate-500 opacity-0 transition hover:text-rose-300 group-hover:opacity-100"
                  title="Cerrar"
                  aria-label={`Cerrar ${tab.title}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            );
          })}
          {tabs.length === 0 && <Plate className="text-slate-500">Sin documentos abiertos</Plate>}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {flash && (
            <span className="max-w-[14rem] truncate text-[11px] text-emerald-300/90">{flash}</span>
          )}
          {busy && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
          {autoSave && autoStatus !== "idle" && (
            <span className="flex items-center gap-1.5 text-[11px]">
              <Lamp
                tone={autoStatus === "saving" ? "amber" : "green"}
                size="sm"
                blink={autoStatus === "saving"}
              />
              <span className="text-slate-400">
                {autoStatus === "saving" ? "Guardando…" : "Guardado"}
              </span>
            </span>
          )}
          <Key
            size="sm"
            variant={autoSave ? "primary" : "default"}
            onClick={toggleAutoSave}
            title={
              autoSave
                ? "Autoguardado activo: se guarda solo al editar"
                : "Activar autoguardado al editar"
            }
          >
            <Timer className="h-3.5 w-3.5" /> Autoguardado
          </Key>
          <Key size="sm" onClick={createNewFile} disabled={busy} title="Crear un Excel nuevo">
            <FilePlus className="h-3.5 w-3.5" /> Nuevo
          </Key>
          <Key size="sm" onClick={pickFiles}>
            <FilePlus2 className="h-3.5 w-3.5" /> Abrir
          </Key>
          <Key
            size="sm"
            variant={active?.kind === "sheet" && active.dirty ? "primary" : "default"}
            disabled={active?.kind !== "sheet"}
            onClick={() => saveActive(true)}
            title="Guardar sobre el archivo original (Ctrl+S)"
          >
            <Save className="h-3.5 w-3.5" /> Guardar
          </Key>
          <Key
            size="sm"
            variant="ghost"
            disabled={active?.kind !== "sheet"}
            onClick={() => saveActive(false)}
            title="Guardar una copia nueva junto al original"
          >
            Guardar copia
          </Key>
        </div>
      </header>

      <div className="relative min-h-0 flex-1">
        {tabs.length === 0 ? (
          <div className="flex h-full items-center justify-center">
            <button className="slot flex w-full max-w-xl flex-col items-center gap-3 px-8 py-14" onClick={pickFiles}>
              <span className="flex h-14 w-14 items-center justify-center rounded-full border border-slate-700 bg-slate-900/60 text-slate-400">
                <FilePlus2 className="h-7 w-7" />
              </span>
              <span className="plate-lg text-lg text-slate-100">Abre un Excel o un PDF</span>
              <span className="max-w-md text-xs leading-relaxed text-slate-400">
                Se abre aquí mismo, a pantalla completa. Varios documentos se apilan como pestañas y
                te mueves entre ellos con Ctrl+Tab.
              </span>
            </button>
          </div>
        ) : (
          tabs.map((tab) => (
            <div
              key={tab.id}
              className={tab.id === activeId ? "absolute inset-0" : "pointer-events-none invisible absolute inset-0"}
            >
              {tab.kind === "sheet" ? (
                <SheetSurface
                  path={tab.path}
                  active={tab.id === activeId}
                  onDirty={() => markDirty(tab.id)}
                  onError={(message) => onNotice(message)}
                  onController={(controller) => {
                    if (controller) controllers.current.set(tab.id, controller);
                    else controllers.current.delete(tab.id);
                  }}
                />
              ) : (
                <PdfViewer path={tab.path} active={tab.id === activeId} />
              )}
            </div>
          ))
        )}
      </div>

      {confirmState && (
        <ConfirmDialog
          title={confirmState.title}
          message={confirmState.message}
          tone={confirmState.tone}
          choices={confirmState.choices}
          onPick={(value) => resolveConfirm(value)}
          onDismiss={() => resolveConfirm(null)}
        />
      )}
    </div>
  );
}
