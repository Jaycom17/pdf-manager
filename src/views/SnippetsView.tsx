import { useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  Download,
  Plus,
  Save,
  Search,
  SquareTerminal,
  Trash2,
  Upload,
} from "lucide-react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "../lib/backend";
import { writeClipboard } from "../lib/excel";
import {
  loadSnippets,
  newSnippet,
  parseSnippetsJson,
  saveSnippets,
  snippetsToJson,
  type Snippet,
} from "../lib/snippets";
import { Key, Lamp, Readout, StationTitle } from "../components/panel";
import { ConfirmDialog } from "../components/ConfirmDialog";

const JSON_FILTERS = [{ name: "Snippets (JSON)", extensions: ["json"] }];

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function SnippetsView() {
  const [snippets, setSnippets] = useState<Snippet[]>(() => loadSnippets());
  const [activeId, setActiveId] = useState<string | null>(
    () => loadSnippets()[0]?.id ?? null,
  );
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [pendingDelete, setPendingDelete] = useState<Snippet | null>(null);
  const saveTimer = useRef<number | null>(null);
  const flashTimer = useRef<number | null>(null);

  useEffect(() => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => saveSnippets(snippets), 300);
    return () => {
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
    };
  }, [snippets]);

  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const showFlash = (message: string) => {
    setFlash(message);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(""), 1600);
  };

  const term = normalize(query.trim());
  const visible = useMemo(() => {
    const sorted = [...snippets].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!term) return sorted;
    return sorted.filter(
      (snippet) =>
        normalize(snippet.name).includes(term) || normalize(snippet.description).includes(term),
    );
  }, [snippets, term]);

  const active = snippets.find((snippet) => snippet.id === activeId) ?? null;

  function patch(id: string, values: Partial<Snippet>) {
    setSnippets((prev) =>
      prev.map((snippet) =>
        snippet.id === id ? { ...snippet, ...values, updatedAt: Date.now() } : snippet,
      ),
    );
  }

  function createSnippet() {
    const snippet = newSnippet("Nuevo snippet");
    setSnippets((prev) => [snippet, ...prev]);
    setActiveId(snippet.id);
    setQuery("");
  }

  function duplicateActive() {
    if (!active) return;
    const now = Date.now();
    const copy: Snippet = {
      ...active,
      id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name: `${active.name} (copia)`,
      createdAt: now,
      updatedAt: now,
    };
    setSnippets((prev) => [copy, ...prev]);
    setActiveId(copy.id);
  }

  function deleteSnippet(id: string) {
    setSnippets((prev) => {
      const next = prev.filter((snippet) => snippet.id !== id);
      if (id === activeId) setActiveId(next[0]?.id ?? null);
      return next;
    });
  }

  async function copyActive() {
    if (!active) return;
    try {
      await writeClipboard(active.content);
      setError("");
      showFlash("Copiado");
    } catch (e) {
      setError(String(e));
    }
  }

  async function exportAll() {
    if (snippets.length === 0) {
      setError("No hay snippets para exportar.");
      return;
    }
    const chosen = await save({ defaultPath: "snippets.json", filters: JSON_FILTERS });
    if (!chosen) return;
    try {
      await writeFile(chosen, new TextEncoder().encode(snippetsToJson(snippets)));
      setError("");
      showFlash("Exportado");
    } catch (e) {
      setError(String(e));
    }
  }

  async function importAll() {
    const selected = await open({ multiple: false, filters: JSON_FILTERS });
    if (!selected || Array.isArray(selected)) return;
    try {
      const buffer = await readFile(selected);
      const imported = parseSnippetsJson(new TextDecoder().decode(new Uint8Array(buffer)));
      if (imported.length === 0) {
        setError("El archivo no contiene snippets.");
        return;
      }
      setSnippets((prev) => {
        const byId = new Map(prev.map((snippet) => [snippet.id, snippet]));
        for (const snippet of imported) byId.set(snippet.id, snippet);
        return [...byId.values()];
      });
      setActiveId(imported[0].id);
      setError("");
      showFlash(`Importados ${imported.length}`);
    } catch (e) {
      setError(String(e));
    }
  }

  const lamp = error ? "red" : snippets.length > 0 ? "green" : "idle";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<SquareTerminal className="h-5 w-5" />}
        name="Snippets"
        description="Tus scripts de PowerShell, siempre a mano"
        lamp={lamp}
      >
        <Key size="sm" onClick={importAll} title="Importar snippets desde un JSON">
          <Upload className="h-3.5 w-3.5" /> Importar
        </Key>
        <Key
          size="sm"
          onClick={exportAll}
          disabled={snippets.length === 0}
          title="Exportar todos los snippets a un JSON"
        >
          <Download className="h-3.5 w-3.5" /> Exportar
        </Key>
        <Key size="sm" variant="primary" onClick={createSnippet} title="Crear un snippet">
          <Plus className="h-3.5 w-3.5" /> Nuevo
        </Key>
      </StationTitle>

      <div className="flex min-h-0 flex-1 gap-3 p-3">
        <aside className="panel flex w-72 shrink-0 flex-col overflow-hidden">
          <div className="border-b border-slate-800 p-2.5">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar snippet…"
                className="field field--icon-left text-xs"
                aria-label="Buscar snippet"
              />
            </label>
            <div className="mt-2 flex items-center gap-2">
              <Readout value={snippets.length} label="snippets" />
              {flash && <span className="text-[11px] text-emerald-300/90">{flash}</span>}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {visible.length === 0 ? (
              <p className="px-2 py-6 text-center text-xs text-slate-500">
                {snippets.length === 0 ? "Aún no tienes snippets." : "Nada coincide con la búsqueda."}
              </p>
            ) : (
              <ul className="space-y-1">
                {visible.map((snippet) => {
                  const isActive = snippet.id === activeId;
                  return (
                    <li key={snippet.id}>
                      <button
                        onClick={() => setActiveId(snippet.id)}
                        className={[
                          "w-full rounded-lg border px-2.5 py-2 text-left transition",
                          isActive
                            ? "border-slate-600 bg-gradient-to-b from-slate-800 to-slate-900"
                            : "border-transparent hover:border-slate-800 hover:bg-white/[0.03]",
                        ].join(" ")}
                      >
                        <span className="flex items-center gap-2">
                          <Lamp tone={isActive ? "amber" : "idle"} size="sm" />
                          <span className="truncate text-[13px] font-medium text-slate-200">
                            {snippet.name || "Sin nombre"}
                          </span>
                        </span>
                        {snippet.description && (
                          <span className="mt-0.5 block truncate pl-5 text-[11px] text-slate-500">
                            {snippet.description}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        <section className="panel flex min-w-0 flex-1 flex-col overflow-hidden">
          {active ? (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 p-3">
                <input
                  value={active.name}
                  onChange={(event) => patch(active.id, { name: event.target.value })}
                  placeholder="Nombre del snippet"
                  className="field min-w-0 flex-1 text-sm"
                />
                <Key size="sm" onClick={copyActive} title="Copiar el script al portapapeles">
                  <Copy className="h-3.5 w-3.5" /> Copiar
                </Key>
                <Key size="sm" onClick={duplicateActive} title="Duplicar el snippet">
                  Duplicar
                </Key>
                <Key
                  size="sm"
                  variant="ghost"
                  className="hover:!border-rose-500 hover:!text-rose-300"
                  onClick={() => setPendingDelete(active)}
                  title="Eliminar el snippet"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Eliminar
                </Key>
              </div>

              <div className="border-b border-slate-800 p-3">
                <input
                  value={active.description}
                  onChange={(event) => patch(active.id, { description: event.target.value })}
                  placeholder="Descripción corta (para qué sirve)"
                  className="field text-xs"
                />
              </div>

              <div className="flex min-h-0 flex-1 flex-col p-3">
                <textarea
                  value={active.content}
                  onChange={(event) => patch(active.id, { content: event.target.value })}
                  spellCheck={false}
                  placeholder="# Pega aquí tu script de PowerShell…"
                  className="field min-h-0 flex-1 resize-none font-mono text-xs leading-relaxed"
                />
              </div>

              <div className="flex items-center gap-2 border-t border-slate-800 px-3 py-2 text-[11px] text-slate-500">
                <Save className="h-3 w-3" />
                <span>Guardado automático en la app</span>
                <span className="ml-auto">
                  Actualizado {new Date(active.updatedAt).toLocaleString()}
                </span>
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center">
              <button
                onClick={createSnippet}
                className="slot flex w-full max-w-md flex-col items-center gap-3 px-8 py-12"
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-full border border-slate-700 bg-slate-900/60 text-slate-400">
                  <SquareTerminal className="h-6 w-6" />
                </span>
                <span className="plate-lg text-base text-slate-100">Crea tu primer snippet</span>
                <span className="max-w-sm text-center text-xs leading-relaxed text-slate-400">
                  Guarda aquí tus scripts de PowerShell para no volver a perderlos. Se guardan en la
                  app y puedes exportarlos a JSON cuando quieras.
                </span>
              </button>
            </div>
          )}
        </section>
      </div>

      {pendingDelete && (
        <ConfirmDialog
          title="Eliminar snippet"
          message={`¿Eliminar «${pendingDelete.name || "Sin nombre"}»? Esta acción no se puede deshacer.`}
          tone="amber"
          choices={[
            { value: "delete", label: "Eliminar", variant: "primary", autoFocus: true, className: "text-rose-300" },
            { value: "cancel", label: "Cancelar" },
          ]}
          onPick={(value) => {
            if (value === "delete") deleteSnippet(pendingDelete.id);
            setPendingDelete(null);
          }}
          onDismiss={() => setPendingDelete(null)}
        />
      )}
    </div>
  );
}
