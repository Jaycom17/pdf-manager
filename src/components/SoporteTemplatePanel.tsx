import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Layers,
  Loader2,
  Merge,
  Pencil,
  Plus,
  Save,
  ScanText,
  Split,
  Trash2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { readFile, writeFile } from "../lib/backend";
import { fileName, uid } from "../lib/pdf";
import { analyzeSoporteFile } from "../lib/soportes-ocr";
import {
  cloneSoporteTemplate,
  defaultSoporteRule,
  DEFAULT_SOPORTE_TEMPLATE,
  normalizeVariants,
  parseSoporteTemplatesJson,
  sampleFromSoportePage,
  soporteTemplatesToJson,
  suggestSampleGroups,
  type SoporteKeepRule,
  type SoporteSamplePage,
  type SoporteTemplate,
  type SoporteTemplateRule,
  type SoporteTemplateSection,
} from "../lib/soporte-templates";
import { ConfirmDialog } from "./ConfirmDialog";
import { FieldLabel, Key, Lamp, Meter, Plate, Readout } from "./panel";
import { PageThumb } from "./PageThumb";

const PDF_FILTERS = [{ name: "PDF", extensions: ["pdf"] }];
const JSON_FILTERS = [{ name: "Plantillas (JSON)", extensions: ["json"] }];

const KEEP_LABEL: Record<SoporteKeepRule, string> = {
  all: "todas",
  first: "solo la primera",
  last: "solo la última",
};

const TOLERANCE_LABEL = {
  strict: "Estricto",
  balanced: "Equilibrado",
  flexible: "Flexible",
} as const;

type EditorState = {
  draft: SoporteTemplate;
  mode: "new" | "edit";
};

function parsePhrases(text: string): string[] {
  return text
    .split(/[,\n;]+/)
    .map((value) => value.trim())
    .filter(Boolean);
}

function baseTemplateName(path: string): string {
  const name = fileName(path)
    .replace(/\.pdf$/i, "")
    .replace(/[_-]+/g, " ")
    .trim();
  return name || "Plantilla de soportes";
}

function uniqueSectionName(name: string, used: Set<string>, page: number): string {
  const base = name.trim() || `Página ${page}`;
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  const withPage = `${base} (p. ${page})`;
  let candidate = withPage;
  let counter = 2;
  while (used.has(candidate)) {
    candidate = `${withPage} ${counter}`;
    counter += 1;
  }
  used.add(candidate);
  return candidate;
}

function sectionsFromSamples(samples: SoporteSamplePage[]): SoporteTemplateSection[] {
  const used = new Set<string>();
  return samples.map((sample) => ({
    id: uid(),
    name: uniqueSectionName(sample.title, used, sample.page),
    samples: [{ ...sample, variant: 0 }],
    rule: defaultSoporteRule(),
  }));
}

/** Entrada de frases separadas por comas, sin perder la coma mientras se escribe. */
function PhraseListInput({
  value,
  onChange,
  placeholder,
}: {
  value: string[];
  onChange: (value: string[]) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(value.join(", "));
  return (
    <input
      value={text}
      onChange={(event) => {
        setText(event.target.value);
        onChange(parsePhrases(event.target.value));
      }}
      placeholder={placeholder ?? "frase1, frase2"}
      className="field text-xs"
      spellCheck={false}
    />
  );
}

function TemplateSummary({ template }: { template: SoporteTemplate }) {
  if (template.engine === "legacy") {
    return (
      <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/40 p-2.5 text-[11px] leading-relaxed text-slate-400">
        <span className="text-slate-200">Comportamiento actual:</span> primero las
        autorizaciones de servicio y luego la validación del estado. El resto se descarta.
      </div>
    );
  }
  const pages = template.sections.reduce((sum, section) => sum + section.samples.length, 0);
  return (
    <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/40 p-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
        <span>
          <span className="text-slate-200">{template.sections.length}</span> secciones
        </span>
        <span>
          <span className="text-slate-200">{pages}</span> páginas de ejemplo
        </span>
        <span>
          {template.unmatched === "append"
            ? "conserva lo no reconocido al final"
            : "descarta lo no reconocido"}
        </span>
        <span>{TOLERANCE_LABEL[template.tolerance]}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {template.sections.map((section) => (
          <span
            key={section.id}
            className="max-w-[280px] truncate rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-300"
            title={`${section.name} · ${section.samples.length} página(s)`}
          >
            {section.name} · {section.samples.length} · {KEEP_LABEL[section.rule.keep]}
            {section.rule.required ? " · obligatoria" : ""}
            {section.rule.preferFirstVariant ? " · variante preferida" : ""}
          </span>
        ))}
      </div>
      {template.globalExclude.length > 0 && (
        <p className="mt-1.5 text-[10px] text-slate-500">
          Excluye siempre: {template.globalExclude.join(", ")}
        </p>
      )}
    </div>
  );
}

export function SoporteTemplatePanel({
  templates,
  activeId,
  onActiveChange,
  onTemplatesChange,
}: {
  templates: SoporteTemplate[];
  activeId: string;
  onActiveChange: (id: string) => void;
  onTemplatesChange: (templates: SoporteTemplate[]) => void;
}) {
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0, file: "" });
  const [error, setError] = useState("");
  const [flash, setFlash] = useState("");
  const [pendingDelete, setPendingDelete] = useState<SoporteTemplate | null>(null);

  const active = templates.find((template) => template.id === activeId) ?? templates[0];
  const customCount = templates.filter((template) => !template.builtin).length;

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(""), 2200);
    return () => window.clearTimeout(timer);
  }, [flash]);

  async function createFromPdf() {
    setError("");
    const selected = await open({
      multiple: false,
      filters: PDF_FILTERS,
      title: "Elegir el PDF de ejemplo (resultado final deseado)",
    });
    if (typeof selected !== "string") return;
    setAnalyzing(true);
    setProgress({ done: 0, total: 0, file: fileName(selected) });
    try {
      const pages = await analyzeSoporteFile(selected, (value) => {
        setProgress({
          done: value.done,
          total: value.total,
          file: fileName(value.file),
        });
      });
      if (pages.length === 0) {
        throw new Error("El PDF de ejemplo no tiene páginas.");
      }
      const samples = pages.map(sampleFromSoportePage);
      const now = Date.now();
      const draft: SoporteTemplate = {
        id: uid(),
        name: baseTemplateName(selected),
        description: "",
        engine: "sample",
        samplePath: selected,
        samplePageCount: pages.length,
        sections: sectionsFromSamples(samples),
        unmatched: "discard",
        globalExclude: [],
        tolerance: "balanced",
        createdAt: now,
        updatedAt: now,
      };
      setEditor({ draft, mode: "new" });
    } catch (issue) {
      setError(String(issue));
    } finally {
      setAnalyzing(false);
      setProgress({ done: 0, total: 0, file: "" });
    }
  }

  function editTemplate(template: SoporteTemplate) {
    if (template.builtin || template.engine === "legacy") return;
    const draft = JSON.parse(JSON.stringify(template)) as SoporteTemplate;
    setEditor({ draft, mode: "edit" });
  }

  function duplicateTemplate(template: SoporteTemplate) {
    if (template.engine === "legacy") {
      setError("La plantilla incorporada no se puede duplicar. Crea una nueva con un PDF de ejemplo.");
      return;
    }
    const copy = cloneSoporteTemplate(template);
    onTemplatesChange([...templates, copy]);
    onActiveChange(copy.id);
    setFlash("Plantilla duplicada");
  }

  function removeTemplate(template: SoporteTemplate) {
    const next = templates.filter((item) => item.id !== template.id);
    onTemplatesChange(next);
    if (activeId === template.id) {
      onActiveChange(next[0]?.id ?? DEFAULT_SOPORTE_TEMPLATE.id);
    }
    setPendingDelete(null);
    setFlash("Plantilla eliminada");
  }

  async function exportTemplates() {
    setError("");
    const custom = templates.filter((template) => !template.builtin);
    if (custom.length === 0) {
      setError("No hay plantillas personalizadas para exportar.");
      return;
    }
    try {
      const path = await save({
        defaultPath: "plantillas-soportes.json",
        filters: JSON_FILTERS,
      });
      if (!path) return;
      await writeFile(path, new TextEncoder().encode(soporteTemplatesToJson(custom)));
      setFlash("Plantillas exportadas");
    } catch (issue) {
      setError(String(issue));
    }
  }

  async function importTemplates() {
    setError("");
    try {
      const selected = await open({
        multiple: false,
        filters: JSON_FILTERS,
        title: "Importar plantillas de soportes",
      });
      if (typeof selected !== "string") return;
      const buffer = await readFile(selected);
      const imported = parseSoporteTemplatesJson(new TextDecoder().decode(buffer));
      const existing = new Set([
        DEFAULT_SOPORTE_TEMPLATE.id,
        ...templates.map((template) => template.id),
      ]);
      const next = imported.map((template) =>
        existing.has(template.id)
          ? cloneSoporteTemplate(template, " (importada)")
          : template,
      );
      onTemplatesChange([...templates, ...next]);
      if (next[0]) onActiveChange(next[0].id);
      setFlash(`${next.length} plantilla(s) importada(s)`);
    } catch (issue) {
      setError(String(issue));
    }
  }

  function saveTemplate(draft: SoporteTemplate) {
    const exists = templates.some((template) => template.id === draft.id);
    const next = exists
      ? templates.map((template) => (template.id === draft.id ? draft : template))
      : [...templates, draft];
    onTemplatesChange(next);
    onActiveChange(draft.id);
    setEditor(null);
    setError("");
    setFlash("Plantilla guardada");
  }

  return (
    <>
      <section className="panel-flat p-4">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="plate flex items-center gap-1.5 text-slate-200">
              <ScanText className="h-3.5 w-3.5 text-sky-400" /> Plantilla OCR
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Carga un PDF de ejemplo con el resultado final que quieres. La app busca
              páginas parecidas en cada factura y las organiza en ese orden. La plantilla
              activa se usa al pulsar <span className="text-slate-200">«Organizar con OCR»</span>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Key variant="primary" size="sm" onClick={() => void createFromPdf()} disabled={analyzing}>
              {analyzing ? (
                <Loader2 className="spinner h-3.5 w-3.5" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Nueva plantilla
            </Key>
            <Key size="sm" variant="ghost" onClick={() => void importTemplates()} disabled={analyzing}>
              <Upload className="h-3.5 w-3.5" /> Importar
            </Key>
            <Key
              size="sm"
              variant="ghost"
              onClick={() => void exportTemplates()}
              disabled={analyzing || customCount === 0}
              title="El JSON incluye el texto de las páginas de ejemplo; puede contener datos sensibles."
            >
              <Download className="h-3.5 w-3.5" /> Exportar
            </Key>
          </div>
        </div>

        {analyzing && (
          <div className="mb-3 rounded-lg border border-sky-800/50 bg-sky-950/20 p-2.5">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-200">
              <span className="flex min-w-0 items-center gap-2">
                <Lamp tone="blue" size="sm" blink />
                <Plate>Analizando PDF de ejemplo</Plate>
                <span className="truncate text-slate-400">{progress.file}</span>
              </span>
              <Readout
                value={progress.total > 0 ? `${progress.done}/${progress.total}` : "…"}
                label="páginas"
              />
            </div>
            <Meter value={progress.done} total={Math.max(progress.total, 1)} tone="amber" />
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <label className="flex min-w-0 flex-1 flex-col">
            <span className="plate mb-1 text-[10px] text-slate-500">Plantilla activa</span>
            <select
              value={active?.id ?? ""}
              onChange={(event) => onActiveChange(event.target.value)}
              className="field text-xs"
              disabled={analyzing}
            >
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {`${template.name}${template.builtin ? " (incorporada)" : ""}`}
                </option>
              ))}
            </select>
          </label>
          {active && !active.builtin && (
            <>
              {active.engine === "sample" && (
                <>
                  <Key size="sm" onClick={() => editTemplate(active)} disabled={analyzing}>
                    <Pencil className="h-3.5 w-3.5" /> Editar
                  </Key>
                  <Key
                    size="sm"
                    variant="ghost"
                    onClick={() => duplicateTemplate(active)}
                    disabled={analyzing}
                  >
                    <Copy className="h-3.5 w-3.5" /> Duplicar
                  </Key>
                </>
              )}
              <Key
                size="sm"
                variant="ghost"
                onClick={() => setPendingDelete(active)}
                disabled={analyzing}
              >
                <Trash2 className="h-3.5 w-3.5" /> Eliminar
              </Key>
            </>
          )}
        </div>

        {active && <TemplateSummary template={active} />}
        {flash && <p className="mt-2 text-xs text-emerald-300">{flash}</p>}
        {error && (
          <p className="mt-2 flex items-start gap-1.5 text-xs text-rose-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </p>
        )}
      </section>

      {pendingDelete && (
        <ConfirmDialog
          title="Eliminar plantilla"
          message={`Se eliminará «${pendingDelete.name}» y sus páginas de ejemplo guardadas. Esta acción no se puede deshacer.`}
          tone="red"
          choices={[
            { value: "cancel", label: "Cancelar" },
            {
              value: "delete",
              label: "Eliminar",
              variant: "primary",
              className: "bg-rose-500 hover:bg-rose-400",
            },
          ]}
          onDismiss={() => setPendingDelete(null)}
          onPick={(value) => {
            if (value === "delete") removeTemplate(pendingDelete);
            else setPendingDelete(null);
          }}
        />
      )}

      {editor && (
        <SoporteTemplateEditor
          state={editor}
          onClose={() => setEditor(null)}
          onSave={saveTemplate}
        />
      )}
    </>
  );
}

function SoporteTemplateEditor({
  state,
  onClose,
  onSave,
}: {
  state: EditorState;
  onClose: () => void;
  onSave: (draft: SoporteTemplate) => void;
}) {
  const [draft, setDraft] = useState<SoporteTemplate>(state.draft);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [suggested, setSuggested] = useState<SoporteTemplateSection[] | null>(null);
  const [pendingDeleteSection, setPendingDeleteSection] = useState<string | null>(null);
  const [globalExcludeText, setGlobalExcludeText] = useState(
    state.draft.globalExclude.join(", "),
  );
  const [error, setError] = useState("");

  const samples = useMemo(
    () => draft.sections.flatMap((section) => section.samples),
    [draft.sections],
  );
  const sectionBySample = useMemo(() => {
    const map = new Map<string, SoporteTemplateSection>();
    for (const section of draft.sections) {
      for (const sample of section.samples) map.set(sample.id, section);
    }
    return map;
  }, [draft.sections]);

  function patchDraft(updater: (draft: SoporteTemplate) => SoporteTemplate) {
    setDraft((prev) => updater(prev));
    setError("");
    setSuggested(null);
  }

  function updateSection(id: string, values: Partial<SoporteTemplateSection>) {
    patchDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((section) =>
        section.id === id ? { ...section, ...values } : section,
      ),
    }));
  }

  function updateRule(id: string, values: Partial<SoporteTemplateRule>) {
    patchDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((section) =>
        section.id === id ? { ...section, rule: { ...section.rule, ...values } } : section,
      ),
    }));
  }

  function moveSection(index: number, delta: number) {
    patchDraft((prev) => {
      const next = [...prev.sections];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return { ...prev, sections: next };
    });
  }

  function moveSample(sectionId: string, index: number, delta: number) {
    patchDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((section) => {
        if (section.id !== sectionId) return section;
        const next = [...section.samples];
        const target = index + delta;
        if (target < 0 || target >= next.length) return section;
        [next[index], next[target]] = [next[target], next[index]];
        return normalizeVariants({ ...section, samples: next });
      }),
    }));
  }

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function groupSelected() {
    if (selected.size < 2) {
      setError("Selecciona al menos dos páginas para agruparlas.");
      return;
    }
    const selectedSamples = samples.filter((sample) => selected.has(sample.id));
    const firstIndex = draft.sections.findIndex((section) =>
      section.samples.some((sample) => selected.has(sample.id)),
    );
    if (firstIndex < 0) return;
    const sourceSection = draft.sections[firstIndex];
    const newSection: SoporteTemplateSection = {
      id: uid(),
      name: selectedSamples[0]?.title || `Sección ${draft.sections.length + 1}`,
      samples: selectedSamples.map((sample, index) => ({ ...sample, variant: index })),
      rule: sourceSection
        ? { ...sourceSection.rule, exclude: [...sourceSection.rule.exclude] }
        : defaultSoporteRule(),
    };
    patchDraft((prev) => {
      const next: SoporteTemplateSection[] = [];
      prev.sections.forEach((section, index) => {
        if (index === firstIndex) next.push(newSection);
        const remaining = section.samples.filter((sample) => !selected.has(sample.id));
        if (remaining.length > 0) {
          next.push(normalizeVariants({ ...section, samples: remaining }));
        }
      });
      return { ...prev, sections: next };
    });
    setSelected(new Set());
  }

  function separateSelected() {
    if (selected.size < 2) {
      setError("Selecciona al menos dos páginas para separarlas.");
      return;
    }
    patchDraft((prev) => {
      const next: SoporteTemplateSection[] = [];
      for (const section of prev.sections) {
        const selectedHere = section.samples.filter((sample) => selected.has(sample.id));
        const remaining = section.samples.filter((sample) => !selected.has(sample.id));
        if (remaining.length > 0) {
          next.push(normalizeVariants({ ...section, samples: remaining }));
        }
        for (const sample of selectedHere) {
          next.push({
            id: uid(),
            name: sample.title || "Sección",
            samples: [{ ...sample, variant: 0 }],
            rule: { ...section.rule, exclude: [...section.rule.exclude] },
          });
        }
      }
      return { ...prev, sections: next };
    });
    setSelected(new Set());
  }

  function suggestGroups() {
    if (samples.length < 2) return;
    const groups = suggestSampleGroups(samples);
    if (groups.length === 0) {
      setSuggested(null);
      setError("No se detectaron páginas parecidas entre sí.");
      return;
    }
    const groupBySample = new Map<string, number>();
    groups.forEach((group, groupIndex) => {
      for (const index of group) groupBySample.set(samples[index].id, groupIndex);
    });
    const emitted = new Set<number>();
    const proposals: SoporteTemplateSection[] = [];
    for (const section of draft.sections) {
      for (const sample of section.samples) {
        const group = groupBySample.get(sample.id);
        if (group === undefined || emitted.has(group)) continue;
        emitted.add(group);
        const groupSamples = samples.filter((item) => groupBySample.get(item.id) === group);
        const sourceSection = draft.sections.find((candidate) =>
          candidate.samples.some((item) => item.id === groupSamples[0]?.id),
        );
        proposals.push({
          id: uid(),
          name: groupSamples[0]?.title || `Sección ${proposals.length + 1}`,
          samples: groupSamples.map((item, index) => ({ ...item, variant: index })),
          rule: sourceSection
            ? { ...sourceSection.rule, exclude: [...sourceSection.rule.exclude] }
            : defaultSoporteRule(),
        });
      }
      const remaining = section.samples.filter((sample) => !groupBySample.has(sample.id));
      if (remaining.length > 0) {
        proposals.push(normalizeVariants({ ...section, samples: remaining }));
      }
    }
    setSuggested(proposals);
    setError("");
  }

  function applySuggestion() {
    if (!suggested) return;
    setDraft((prev) => ({ ...prev, sections: suggested }));
    setSuggested(null);
    setSelected(new Set());
  }

  function deleteSection(id: string) {
    setDraft((prev) => ({
      ...prev,
      sections: prev.sections.filter((section) => section.id !== id),
    }));
    setPendingDeleteSection(null);
    setSelected(new Set());
    setSuggested(null);
  }

  function saveDraft() {
    const name = draft.name.trim();
    if (!name) {
      setError("Ponle un nombre a la plantilla.");
      return;
    }
    const sections = draft.sections
      .filter((section) => section.samples.length > 0)
      .map((section, index) =>
        normalizeVariants({
          ...section,
          name: section.name.trim() || `Sección ${index + 1}`,
          rule: {
            ...section.rule,
            exclude: section.rule.exclude.map((value) => value.trim()).filter(Boolean),
          },
        }),
      );
    if (sections.length === 0) {
      setError("La plantilla necesita al menos una sección con páginas de ejemplo.");
      return;
    }
    onSave({
      ...draft,
      name,
      description: draft.description.trim(),
      sections,
      globalExclude: parsePhrases(globalExcludeText),
      updatedAt: Date.now(),
    });
  }

  const samplePath = draft.samplePath;

  return (
    <div
      className="fixed inset-0 z-[86] flex items-center justify-center bg-slate-950/85 p-3"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Editar plantilla OCR"
    >
      <div
        className="panel relay flex h-[94vh] w-full max-w-[1500px] flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="flex flex-wrap items-center gap-3 border-b border-slate-800 px-4 py-3">
          <ScanText className="h-4 w-4 shrink-0 text-sky-400" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="plate text-[10px] text-sky-300">
              {state.mode === "new" ? "Nueva plantilla OCR" : "Editar plantilla OCR"}
            </span>
            <input
              value={draft.name}
              onChange={(event) => patchDraft((prev) => ({ ...prev, name: event.target.value }))}
              className="field w-full text-sm font-semibold"
              placeholder="Nombre de la plantilla"
            />
            <input
              value={draft.description}
              onChange={(event) =>
                patchDraft((prev) => ({ ...prev, description: event.target.value }))
              }
              className="field w-full text-[11px]"
              placeholder="Descripción opcional"
            />
          </div>
          <div className="min-w-0 max-w-[320px] text-right">
            <p className="truncate font-mono text-[10px] text-slate-400" title={samplePath}>
              {samplePath ? fileName(samplePath) : "Sin PDF de ejemplo"}
            </p>
            <p className="text-[10px] text-slate-500">
              {draft.samplePageCount ?? samples.length} páginas analizadas
            </p>
          </div>
          <Key variant="ghost" size="sm" onClick={onClose} aria-label="Cerrar">
            <X className="h-4 w-4" />
          </Key>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-1 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
          <section className="flex min-h-0 flex-col border-b border-slate-800 xl:border-b-0 xl:border-r">
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900/60 px-3 py-2">
              <Plate>Páginas del ejemplo</Plate>
              <span className="text-[11px] text-slate-500">{samples.length} páginas</span>
              <div className="ml-auto flex flex-wrap items-center gap-1">
                <Key
                  size="sm"
                  variant="ghost"
                  onClick={suggestGroups}
                  disabled={samples.length < 2}
                  title="Sugiere agrupar páginas que se parecen"
                >
                  <Wand2 className="h-3.5 w-3.5" /> Sugerir grupos
                </Key>
                <Key
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelected(new Set(samples.map((sample) => sample.id)))}
                  title="Seleccionar todas las páginas"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Todas
                </Key>
                <Key
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelected(new Set())}
                  disabled={selected.size === 0}
                  title="Limpiar selección"
                >
                  <X className="h-3.5 w-3.5" /> Limpiar
                </Key>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-auto p-3">
              {samples.length === 0 ? (
                <p className="well px-4 py-8 text-center text-xs text-slate-500">
                  No hay páginas. Vuelve a crear la plantilla con un PDF de ejemplo.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-4">
                  {samples.map((sample) => {
                    const section = sectionBySample.get(sample.id);
                    const isSelected = selected.has(sample.id);
                    return (
                      <div key={sample.id} className="flex min-w-0 flex-col gap-1.5">
                        {samplePath ? (
                          <PageThumb
                            path={samplePath}
                            page={sample.page}
                            width={150}
                            selected={isSelected}
                            actionLabel={isSelected ? "Quitar" : "Seleccionar"}
                            onClick={() => toggleSelected(sample.id)}
                            title={`Página ${sample.page}: ${sample.title}`}
                          />
                        ) : (
                          <div className="flex aspect-[1/1.414] w-full items-center justify-center overflow-hidden rounded-[10px] border border-slate-700 bg-slate-950 p-2 text-center text-[10px] leading-relaxed text-slate-400">
                            {sample.text.slice(0, 220) || "Sin texto"}
                          </div>
                        )}
                        <label
                          className="flex min-w-0 cursor-pointer items-center gap-1.5 text-[11px] text-slate-300"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelected(sample.id)}
                            className="h-3.5 w-3.5 accent-sky-500"
                          />
                          <span className="truncate" title={sample.title}>
                            {sample.title}
                          </span>
                        </label>
                        <p className="truncate text-[10px] text-slate-500">
                          Página {sample.page}
                          {section ? ` · ${section.name}` : ""}
                        </p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="shrink-0 border-t border-slate-800 bg-slate-900/60 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <Key size="sm" onClick={groupSelected} disabled={selected.size < 2}>
                  <Merge className="h-3.5 w-3.5" /> Agrupar seleccionadas
                </Key>
                <Key
                  size="sm"
                  variant="ghost"
                  onClick={separateSelected}
                  disabled={selected.size < 2}
                >
                  <Split className="h-3.5 w-3.5" /> Separar seleccionadas
                </Key>
                <span className="text-[11px] text-slate-500">
                  {selected.size} seleccionada(s)
                </span>
              </div>
              {suggested && (
                <div className="mt-2 rounded-lg border border-sky-800/50 bg-sky-950/20 p-2.5">
                  <p className="text-[11px] text-sky-200">
                    Sugerencia:{" "}
                    {suggested
                      .map(
                        (section) =>
                          `${section.name} (p. ${section.samples
                            .map((sample) => sample.page)
                            .join(", ")})`,
                      )
                      .join(" · ")}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Key
                      size="sm"
                      variant="primary"
                      onClick={applySuggestion}
                      title="Aplicar esta agrupación"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Aplicar sugerencia
                    </Key>
                    <Key size="sm" variant="ghost" onClick={() => setSuggested(null)}>
                      Descartar
                    </Key>
                  </div>
                </div>
              )}
            </div>
          </section>

          <section className="flex min-h-0 flex-col">
            <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900/60 px-3 py-2">
              <Layers className="h-3.5 w-3.5 text-sky-400" />
              <Plate>Secciones y orden final</Plate>
              <span className="text-[11px] text-slate-500">{draft.sections.length} secciones</span>
              <span className="ml-auto text-[10px] text-slate-500">
                El orden de arriba a abajo es el orden del PDF final
              </span>
            </div>

            <div className="min-h-0 flex-1 overflow-auto p-3">
              {draft.sections.length === 0 ? (
                <p className="well px-4 py-8 text-center text-xs text-slate-500">
                  No hay secciones. Vuelve a cargar el PDF de ejemplo para empezar de nuevo.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  {draft.sections.map((section, index) => (
                    <article key={section.id} className="panel-flat p-3">
                      <header className="flex flex-wrap items-center gap-2">
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-800 font-mono text-[11px] text-sky-300">
                          {index + 1}
                        </span>
                        <input
                          value={section.name}
                          onChange={(event) =>
                            updateSection(section.id, { name: event.target.value })
                          }
                          className="field min-w-0 flex-1 text-sm"
                          placeholder="Nombre de la sección"
                        />
                        <Key
                          size="sm"
                          variant="ghost"
                          onClick={() => moveSection(index, -1)}
                          disabled={index === 0}
                          title="Subir sección"
                        >
                          <ChevronUp className="h-3.5 w-3.5" />
                        </Key>
                        <Key
                          size="sm"
                          variant="ghost"
                          onClick={() => moveSection(index, 1)}
                          disabled={index === draft.sections.length - 1}
                          title="Bajar sección"
                        >
                          <ChevronDown className="h-3.5 w-3.5" />
                        </Key>
                        {pendingDeleteSection === section.id ? (
                          <span className="flex items-center gap-1 text-[11px] text-rose-300">
                            ¿Eliminar?
                            <Key size="sm" variant="ghost" onClick={() => deleteSection(section.id)}>
                              Sí
                            </Key>
                            <Key
                              size="sm"
                              variant="ghost"
                              onClick={() => setPendingDeleteSection(null)}
                            >
                              No
                            </Key>
                          </span>
                        ) : (
                          <Key
                            size="sm"
                            variant="ghost"
                            onClick={() => setPendingDeleteSection(section.id)}
                            title="Eliminar sección"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Key>
                        )}
                      </header>

                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <label className="flex flex-col">
                          <FieldLabel>Conservar</FieldLabel>
                          <select
                            value={section.rule.keep}
                            onChange={(event) =>
                              updateRule(section.id, {
                                keep: event.target.value as SoporteKeepRule,
                              })
                            }
                            className="field text-xs"
                          >
                            <option value="all">Todas las coincidencias</option>
                            <option value="first">Solo la primera</option>
                            <option value="last">Solo la última</option>
                          </select>
                        </label>

                        <div className="flex flex-col justify-end gap-1.5 pb-0.5">
                          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                            <input
                              type="checkbox"
                              checked={section.rule.required}
                              onChange={(event) =>
                                updateRule(section.id, { required: event.target.checked })
                              }
                              className="h-3.5 w-3.5 accent-sky-500"
                            />
                            Avisar si no aparece
                          </label>
                          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
                            <input
                              type="checkbox"
                              checked={section.rule.preferFirstVariant}
                              onChange={(event) =>
                                updateRule(section.id, {
                                  preferFirstVariant: event.target.checked,
                                })
                              }
                              disabled={section.samples.length < 2}
                              className="h-3.5 w-3.5 accent-sky-500"
                            />
                            Preferir la primera variante
                          </label>
                        </div>

                        <label className="flex flex-col sm:col-span-2">
                          <FieldLabel>Excluir si contiene</FieldLabel>
                          <PhraseListInput
                            value={section.rule.exclude}
                            onChange={(value) => updateRule(section.id, { exclude: value })}
                            placeholder="Ej.: trámite de objeción, anexo"
                          />
                        </label>
                      </div>

                      <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950/40 p-2">
                        <p className="mb-1.5 text-[10px] text-slate-500">
                          Páginas de ejemplo · el orden define la prioridad de variantes
                        </p>
                        <div className="flex flex-col gap-1.5">
                          {section.samples.map((sample, sampleIndex) => (
                            <div key={sample.id} className="flex items-center gap-2 text-[11px]">
                              <span className="font-mono text-slate-500">p.{sample.page}</span>
                              <span
                                className="min-w-0 flex-1 truncate text-slate-300"
                                title={sample.text.slice(0, 500)}
                              >
                                {sample.title}
                              </span>
                              <Key
                                size="sm"
                                variant="ghost"
                                onClick={() => moveSample(section.id, sampleIndex, -1)}
                                disabled={sampleIndex === 0}
                                title="Subir prioridad"
                              >
                                <ChevronUp className="h-3.5 w-3.5" />
                              </Key>
                              <Key
                                size="sm"
                                variant="ghost"
                                onClick={() => moveSample(section.id, sampleIndex, 1)}
                                disabled={sampleIndex === section.samples.length - 1}
                                title="Bajar prioridad"
                              >
                                <ChevronDown className="h-3.5 w-3.5" />
                              </Key>
                            </div>
                          ))}
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        <footer className="border-t border-slate-800 bg-slate-900/60 px-4 py-3">
          <div className="grid gap-3 lg:grid-cols-4">
            <label className="flex flex-col">
              <FieldLabel>Páginas sin coincidencia</FieldLabel>
              <select
                value={draft.unmatched}
                onChange={(event) =>
                  patchDraft((prev) => ({
                    ...prev,
                    unmatched: event.target.value === "append" ? "append" : "discard",
                  }))
                }
                className="field text-xs"
              >
                <option value="discard">Descartarlas</option>
                <option value="append">Conservarlas al final</option>
              </select>
            </label>

            <label className="flex flex-col">
              <FieldLabel>Tolerancia</FieldLabel>
              <select
                value={draft.tolerance}
                onChange={(event) =>
                  patchDraft((prev) => ({
                    ...prev,
                    tolerance:
                      event.target.value === "strict" || event.target.value === "flexible"
                        ? event.target.value
                        : "balanced",
                  }))
                }
                className="field text-xs"
              >
                <option value="strict">Estricto (solo muy parecidas)</option>
                <option value="balanced">Equilibrado</option>
                <option value="flexible">Flexible (incluir de más)</option>
              </select>
            </label>

            <label className="flex flex-col lg:col-span-2">
              <FieldLabel>Excluir siempre si contiene</FieldLabel>
              <input
                value={globalExcludeText}
                onChange={(event) => setGlobalExcludeText(event.target.value)}
                placeholder="Ej.: trámite de objeción, anexo"
                className="field text-xs"
                spellCheck={false}
              />
            </label>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[11px] text-slate-500">
              {error ? (
                <>
                  <Lamp tone="red" size="sm" />
                  <span className="text-rose-300">{error}</span>
                </>
              ) : (
                <>
                  <Lamp tone="green" size="sm" />
                  <span>
                    {draft.sections.length} secciones · {samples.length} páginas de ejemplo.
                    Los cambios se guardan solo al confirmar.
                  </span>
                </>
              )}
            </div>
            <Key variant="ghost" onClick={onClose}>
              Cancelar
            </Key>
            <Key variant="primary" onClick={saveDraft}>
              <Save className="h-3.5 w-3.5" /> Guardar plantilla
            </Key>
          </div>
        </footer>
      </div>
    </div>
  );
}
