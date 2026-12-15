import { useEffect, useMemo, useState } from "react";
import { openInViewer } from "../lib/viewer";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  FileSearch,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import { DataTable } from "../components/ExcelTable";
import { ApiConfig } from "../components/ApiConfig";
import { DragOverlay, DropArea, DropHint } from "../components/ExcelDrop";
import {
  FieldLabel,
  Key,
  Lamp,
  Meter,
  Plate,
  Readout,
  StationTitle,
  Toast,
} from "../components/panel";
import { EXCEL_FILTERS, listSheets, readSheet, type SheetSummary, type TableData } from "../lib/excel";
import { fileName, uid } from "../lib/pdf";
import { loadApiConfig, saveApiConfig, type ApiConfig as ApiConfigValue } from "../lib/facturacion";
import {
  buildGlosasLotesSheet,
  buildGlosasSheet,
  buildPlantillaSheet,
  buildReportSheet,
  BUILTIN_VARIABLES,
  chunkResults,
  columnToken,
  defaultTemplates,
  DOC_TYPES,
  DOC_TYPE_LABEL,
  GENERIC_CODE,
  joinPath,
  listPdfs,
  loadCodigosRespuesta,
  loadOptions,
  loadTemplates,
  processDevoluciones,
  saveCodigosRespuesta,
  saveOptions,
  saveTemplates,
  writeXlsx,
  type CodigosRespuesta,
  type DevolucionTemplate,
  type DevolucionesOptions,
  type DevolucionesTemplates,
  type DocType,
  type ExtractionSource,
  type ProcessSummary,
} from "../lib/nuevaeps";
import { ensureDir, mergePdfs, uniqueOutputPath } from "../lib/backend";
import { useExcelFileDrop } from "../lib/useExcelFileDrop";

type ExcelItem = {
  id: string;
  path: string;
  name: string;
  sheets: SheetSummary[];
  sheetName: string;
  headers: string[];
};

type SavedFiles = {
  glosas: string;
  plantilla: string;
  report: string;
};

type SavedChunk = {
  dir: string;
  pdf: string;
  plantilla: string;
  count: number;
};

type SavedLotes = {
  root: string;
  chunks: SavedChunk[];
  glosas: string;
  report: string;
};

const SOURCE_LABEL: Record<ExtractionSource, string> = {
  texto: "Texto del PDF",
  "pp-ocrv6": "PP-OCRv6",
  "windows-ocr": "OCR Windows",
  tesseract: "OCR Tesseract",
  ninguno: "—",
};

type TemplateManagerProps = {
  templates: DevolucionesTemplates;
  activeCode: string;
  onSelectCode: (code: string) => void;
  activeType: DocType;
  onSelectType: (type: DocType) => void;
  onChange: (patch: Partial<DevolucionTemplate>) => void;
  onAddCode: (codigo: string) => void;
  onRemoveCode: (codigo: string) => void;
  onResetCode: (codigo: string) => void;
  columnTokens: string[];
};

function CounterTextarea({
  value,
  onChange,
  rows,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  rows: number;
  placeholder?: string;
}) {
  return (
    <div className="relative">
      <textarea
        value={value}
        onChange={(event) => onChange(event.target.value)}
        rows={rows}
        placeholder={placeholder}
        className="field pb-6 leading-relaxed"
      />
      <span className="pointer-events-none absolute bottom-1.5 right-2 rounded bg-slate-950/80 px-1 text-[10px] tabular-nums text-slate-500">
        {value.length} caracteres
      </span>
    </div>
  );
}

function TemplateManager({
  templates,
  activeCode,
  onSelectCode,
  activeType,
  onSelectType,
  onChange,
  onAddCode,
  onRemoveCode,
  onResetCode,
  columnTokens,
}: TemplateManagerProps) {
  const [newCode, setNewCode] = useState("");
  const template = templates[activeCode] ?? templates[GENERIC_CODE];
  const defaults = defaultTemplates();
  const codes = Object.keys(templates).sort((a, b) =>
    a === GENERIC_CODE ? 1 : b === GENERIC_CODE ? -1 : a.localeCompare(b),
  );
  const isGeneric = template.codigo === GENERIC_CODE;

  const submitNew = () => {
    const codigo = newCode.trim().toUpperCase();
    if (!codigo) return;
    onAddCode(codigo);
    setNewCode("");
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5">
        {codes.map((code) => (
          <Key
            key={code}
            size="sm"
            variant={activeCode === code ? "primary" : "default"}
            onClick={() => onSelectCode(code)}
            title={templates[code]?.nombre}
          >
            {code === GENERIC_CODE ? "Genérica" : code}
          </Key>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="w-48">
          <input
            value={newCode}
            onChange={(e) => setNewCode(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitNew();
            }}
            placeholder="Nuevo código (p. ej. DE5001)"
            className="field"
          />
        </div>
        <Key size="sm" onClick={submitNew}>
          <Plus className="h-3.5 w-3.5" /> Agregar
        </Key>
        {!isGeneric && template.codigo in defaults && (
          <Key size="sm" onClick={() => onResetCode(template.codigo)}>
            Restaurar por defecto
          </Key>
        )}
        {!isGeneric && !(template.codigo in defaults) && (
          <Key size="sm" variant="ghost" onClick={() => onRemoveCode(template.codigo)}>
            <Trash2 className="h-3.5 w-3.5" /> Eliminar
          </Key>
        )}
      </div>

      <div className="well flex flex-col gap-3 p-3">
        <label className="flex flex-col">
          <FieldLabel>Nombre</FieldLabel>
          <input
            value={template.nombre}
            onChange={(e) => onChange({ nombre: e.target.value })}
            className="field"
          />
          {template.descripcion && (
            <span className="mt-1 text-[10px] leading-snug text-slate-500">
              {template.descripcion}
            </span>
          )}
        </label>

        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={template.porTipoDocumento}
              onChange={(e) => onChange({ porTipoDocumento: e.target.checked })}
              className="h-4 w-4 accent-sky-500"
            />
            Mensaje distinto por tipo de documento (CC/CN/RC/TI)
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={template.requiereSoportes}
              onChange={(e) => onChange({ requiereSoportes: e.target.checked })}
              className="h-4 w-4 accent-sky-500"
            />
            Buscar PDFs y extraer autorizaciones (POS)
          </label>
        </div>

        {template.porTipoDocumento ? (
          <>
            <div className="flex flex-wrap gap-1.5">
              {DOC_TYPES.map((type) => (
                <Key
                  key={type}
                  size="sm"
                  variant={activeType === type ? "primary" : "default"}
                  onClick={() => onSelectType(type)}
                  title={DOC_TYPE_LABEL[type]}
                >
                  {type}
                </Key>
              ))}
            </div>
            <CounterTextarea
              value={template.plantillas[activeType]}
              onChange={(value) =>
                onChange({
                  plantillas: { ...template.plantillas, [activeType]: value },
                })
              }
              rows={7}
            />
            <span className="text-[10px] text-slate-500">{DOC_TYPE_LABEL[activeType]}</span>
          </>
        ) : (
          <CounterTextarea
            value={template.plantilla}
            onChange={(value) => onChange({ plantilla: value })}
            rows={6}
          />
        )}

        <div className="flex flex-col gap-1 text-[10px] leading-relaxed text-slate-500">
          <span>
            Variables fijas:{" "}
            {BUILTIN_VARIABLES.map((variable, index) => (
              <span key={variable.token}>
                {index > 0 && " · "}
                <code className="text-sky-300">{`{${variable.token}}`}</code> ({variable.help})
              </span>
            ))}
            .
          </span>
          <span>
            {columnTokens.length > 0 ? (
              <>
                Columnas del Excel de glosas:{" "}
                {columnTokens.map((token, index) => (
                  <span key={token}>
                    {index > 0 && ", "}
                    <code className="text-sky-400/90">{`{${token}}`}</code>
                  </span>
                ))}
                .
              </>
            ) : (
              "Carga el Excel de glosas para usar sus columnas como variables."
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

type CodigosRespuestaEditorProps = {
  value: CodigosRespuesta;
  onChange: (value: CodigosRespuesta) => void;
};

function FacturasTextarea({
  facturas,
  onChange,
}: {
  facturas: string[];
  onChange: (facturas: string[]) => void;
}) {
  const [text, setText] = useState(() => facturas.join("\n"));
  return (
    <textarea
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(
          e.target.value
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean),
        );
      }}
      rows={3}
      placeholder={"Una factura por línea (SJP0000123456 o 123456)"}
      className="field"
    />
  );
}

function CodigosRespuestaEditor({ value, onChange }: CodigosRespuestaEditorProps) {
  const updateLista = (id: string, patch: Partial<CodigosRespuesta["listas"][number]>) =>
    onChange({
      ...value,
      listas: value.listas.map((lista) => (lista.id === id ? { ...lista, ...patch } : lista)),
    });

  const addLista = () =>
    onChange({
      ...value,
      listas: [...value.listas, { id: uid(), codigo: value.porDefecto, facturas: [] }],
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-4">
        <label className="flex items-center gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={value.auto}
            onChange={(e) => onChange({ ...value, auto: e.target.checked })}
            className="h-4 w-4 accent-sky-500"
          />
          Asignar Código Respuesta automáticamente
        </label>
        <label className="flex w-28 flex-col">
          <FieldLabel>Código por defecto</FieldLabel>
          <input
            value={value.porDefecto}
            onChange={(e) => onChange({ ...value, porDefecto: e.target.value })}
            className="field"
          />
        </label>
      </div>

      {value.listas.map((lista) => (
        <div key={lista.id} className="well flex flex-col gap-2 p-3">
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-slate-400">
              Código
              <div className="w-24">
                <input
                  value={lista.codigo}
                  onChange={(e) => updateLista(lista.id, { codigo: e.target.value })}
                  className="field"
                />
              </div>
            </label>
            <Readout value={lista.facturas.length} label="factura(s)" />
            <Key
              size="sm"
              variant="ghost"
              className="ml-auto"
              onClick={() =>
                onChange({ ...value, listas: value.listas.filter((l) => l.id !== lista.id) })
              }
            >
              <Trash2 className="h-3.5 w-3.5" /> Quitar lista
            </Key>
          </div>
          <FacturasTextarea
            facturas={lista.facturas}
            onChange={(facturas) => updateLista(lista.id, { facturas })}
          />
        </div>
      ))}

      <Key size="sm" className="w-fit" onClick={addLista}>
        <Plus className="h-3.5 w-3.5" /> Agregar lista
      </Key>
      <span className="text-[10px] text-slate-500">
        Las facturas de cada lista usan el código indicado; el resto usa el código por defecto.
        Si se desactiva la asignación automática, la columna queda vacía.
      </span>
    </div>
  );
}

export function NuevaEpsView() {
  const [glosas, setGlosas] = useState<ExcelItem | null>(null);
  const [glosasData, setGlosasData] = useState<TableData | null>(null);
  const [plantilla, setPlantilla] = useState<ExcelItem | null>(null);
  const [pdfDir, setPdfDir] = useState("");
  const [pdfCount, setPdfCount] = useState<number | null>(null);
  const [outputDir, setOutputDir] = useState("");
  const [templates, setTemplates] = useState<DevolucionesTemplates>(() => loadTemplates());
  const [codigosRespuesta, setCodigosRespuesta] = useState<CodigosRespuesta>(() =>
    loadCodigosRespuesta(),
  );
  const [options, setOptions] = useState<DevolucionesOptions>(() => loadOptions());
  const [activeCode, setActiveCode] = useState<string>("DE1601");
  const [activeType, setActiveType] = useState<DocType>("CC");
  const [config, setConfig] = useState<ApiConfigValue>(() => loadApiConfig());

  const effectiveCode = templates[activeCode] ? activeCode : GENERIC_CODE;

  useEffect(() => {
    saveApiConfig(config);
  }, [config]);

  useEffect(() => {
    saveTemplates(templates);
  }, [templates]);

  useEffect(() => {
    saveCodigosRespuesta(codigosRespuesta);
  }, [codigosRespuesta]);

  useEffect(() => {
    saveOptions(options);
  }, [options]);

  function updateTemplate(codigo: string, patch: Partial<DevolucionTemplate>) {
    setTemplates((prev) => {
      const current = prev[codigo];
      if (!current) return prev;
      return { ...prev, [codigo]: { ...current, ...patch } };
    });
  }

  function addTemplate(codigo: string) {
    setTemplates((prev) => {
      if (prev[codigo]) return prev;
      const codigoNormalizado = codigo.trim().toUpperCase();
      if (!codigoNormalizado || prev[codigoNormalizado]) return prev;
      const base = prev[GENERIC_CODE] ?? defaultTemplates()[GENERIC_CODE];
      return {
        ...prev,
        [codigoNormalizado]: { ...base, codigo: codigoNormalizado, nombre: codigoNormalizado },
      };
    });
    setActiveCode(codigo.trim().toUpperCase());
  }

  function removeTemplate(codigo: string) {
    setTemplates((prev) => {
      if (codigo === GENERIC_CODE || !prev[codigo]) return prev;
      const next = { ...prev };
      delete next[codigo];
      return next;
    });
    setActiveCode(GENERIC_CODE);
  }

  function resetTemplate(codigo: string) {
    const def = defaultTemplates()[codigo];
    if (!def) return;
    setTemplates((prev) => ({ ...prev, [codigo]: def }));
  }

  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [progress, setProgress] = useState({ done: 0, total: 0, factura: "" });
  const [summary, setSummary] = useState<ProcessSummary | null>(null);
  const [saved, setSaved] = useState<SavedFiles | null>(null);
  const [savedLotes, setSavedLotes] = useState<SavedLotes | null>(null);
  const [error, setError] = useState("");

  const columnTokens = useMemo(
    () => Array.from(new Set((glosasData?.headers ?? []).map(columnToken).filter(Boolean))),
    [glosasData],
  );

  async function loadExcel(paths: string[], target: "glosas" | "plantilla") {
    setError("");
    const path = paths[0];
    try {
      const sheets = await listSheets(path);
      const first = sheets[0];
      const item: ExcelItem = {
        id: uid(),
        path,
        name: fileName(path),
        sheets,
        sheetName: first?.name ?? "",
        headers: first?.headers ?? [],
      };
      if (target === "glosas") {
        setGlosas(item);
        if (first) setGlosasData(await readSheet(path, first.name));
        setSummary(null);
        setSaved(null);
        setSavedLotes(null);
      } else {
        setPlantilla(item);
      }
    } catch (e) {
      setError(String(e));
    }
  }

  async function changeGlosasSheet(item: ExcelItem, sheetName: string) {
    setError("");
    const sheet = item.sheets.find((s) => s.name === sheetName);
    const next = { ...item, sheetName, headers: sheet?.headers ?? [] };
    setGlosas(next);
    setSummary(null);
    setSaved(null);
    setSavedLotes(null);
    try {
      setGlosasData(await readSheet(item.path, sheetName));
    } catch (e) {
      setError(String(e));
    }
  }

  async function changePlantillaSheet(item: ExcelItem, sheetName: string) {
    const sheet = item.sheets.find((s) => s.name === sheetName);
    setPlantilla({ ...item, sheetName, headers: sheet?.headers ?? [] });
  }

  async function browseExcel(target: "glosas" | "plantilla") {
    const selected = await open({ multiple: false, filters: EXCEL_FILTERS });
    if (!selected || Array.isArray(selected)) return;
    await loadExcel([selected], target);
  }

  async function browsePdfDir() {
    setError("");
    const selected = await open({ directory: true, multiple: false });
    if (!selected || Array.isArray(selected)) return;
    try {
      const files = await listPdfs(selected);
      setPdfDir(selected);
      setPdfCount(files.length);
      setSummary(null);
      setSaved(null);
      setSavedLotes(null);
    } catch (e) {
      setError(String(e));
    }
  }

  async function process() {
    setError("");
    if (!glosasData || !glosas) {
      setError("Carga el archivo de glosas de devoluciones.");
      return;
    }
    if (options.lotes && !pdfDir) {
      setError("El modo por lotes necesita la carpeta de PDFs (es la fuente de verdad).");
      return;
    }
    setBusy(true);
    setSummary(null);
    setSaved(null);
    setSavedLotes(null);
    setProgress({ done: 0, total: glosasData.rows.length, factura: "" });
    try {
      const result = await processDevoluciones(
        {
          glosas: glosasData,
          plantillaHeaders: plantilla?.headers ?? [],
          pdfDir,
          templates,
          codigosRespuesta,
          baseUrl: config.baseUrl,
          token: config.token,
          onlyInFolder: options.lotes,
        },
        (done, total, factura) => setProgress({ done, total, factura }),
      );
      setSummary(result);
      if (options.lotes && result.results.length === 0) {
        setError(
          "Ninguna factura de la carpeta coincide con las filas del glosas. Revisa la carpeta o el archivo.",
        );
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (!summary || !glosasData) return;
    setError("");
    let dir = outputDir;
    if (!dir) {
      const chosen = await open({ directory: true, multiple: false });
      if (!chosen || Array.isArray(chosen)) return;
      dir = chosen;
      setOutputDir(dir);
    }
    if (options.lotes) {
      await saveLotes(dir);
      return;
    }
    setSaving(true);
    try {
      const glosasPath = await uniqueOutputPath(dir, "glosas_actualizado.xlsx");
      await writeXlsx(glosasPath, [
        buildGlosasSheet(glosasData, summary.results, glosas?.sheetName ?? "Glosas"),
      ]);
      const plantillaPath = await uniqueOutputPath(dir, "plantilla_cargue.xlsx");
      await writeXlsx(plantillaPath, [
        buildPlantillaSheet(plantilla?.headers ?? [], summary.results),
      ]);
      const reportPath = await uniqueOutputPath(dir, "reporte_fallas.xlsx");
      await writeXlsx(reportPath, [buildReportSheet(summary.results)]);
      setSaved({ glosas: glosasPath, plantilla: plantillaPath, report: reportPath });
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  async function saveLotes(dir: string) {
    if (!summary || !glosasData) return;
    if (summary.results.length === 0) {
      setError("No hay facturas procesadas para guardar.");
      return;
    }
    setSaving(true);
    setSaveMsg("Preparando lotes…");
    try {
      const chunks = chunkResults(summary.results, options.chunkSize);
      const chunkByRow = new Map<number, number>();
      chunks.forEach((chunk, index) =>
        chunk.forEach((result) => chunkByRow.set(result.rowIndex, index + 1)),
      );

      const savedChunks: SavedChunk[] = [];
      for (let index = 0; index < chunks.length; index += 1) {
        const chunk = chunks[index];
        setSaveMsg(`Generando chunk ${index + 1} de ${chunks.length}…`);
        const chunkDir = await ensureDir(joinPath(dir, `chunk ${index + 1}`));

        const pdfPaths = chunk.flatMap((result) => result.pdfPaths);
        const pdfPath = joinPath(chunkDir, `facturas_chunk_${index + 1}.pdf`);
        if (pdfPaths.length > 0) {
          await mergePdfs(pdfPaths, pdfPath);
        }

        const plantillaPath = joinPath(chunkDir, "plantilla_cargue.xlsx");
        await writeXlsx(plantillaPath, [
          buildPlantillaSheet(plantilla?.headers ?? [], chunk),
        ]);

        savedChunks.push({
          dir: chunkDir,
          pdf: pdfPaths.length > 0 ? pdfPath : "",
          plantilla: plantillaPath,
          count: chunk.length,
        });
      }

      setSaveMsg("Escribiendo glosas y reporte…");
      const glosasPath = await uniqueOutputPath(dir, "glosas_devoluciones_actualizado.xlsx");
      await writeXlsx(glosasPath, [
        buildGlosasLotesSheet(
          glosasData,
          summary.results,
          glosas?.sheetName ?? "Glosas",
          chunkByRow,
          summary.issues,
        ),
      ]);
      const reportPath = await uniqueOutputPath(dir, "reporte_fallas.xlsx");
      await writeXlsx(reportPath, [buildReportSheet(summary.results, summary.issues)]);

      setSavedLotes({ root: dir, chunks: savedChunks, glosas: glosasPath, report: reportPath });
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
      setSaveMsg("");
    }
  }

  const { isDragging, activeZone } = useExcelFileDrop((paths, zone) => {
    if (zone === "plantilla") {
      void loadExcel(paths, "plantilla");
    } else {
      void loadExcel(paths, "glosas");
    }
  });

  const failedResults = summary?.results.filter((r) => r.warnings.length > 0) ?? [];
  const issues = summary?.issues ?? [];
  const percentage = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const lamp = busy
    ? "amber"
    : error
      ? "red"
      : summary
        ? summary.failed > 0 || issues.length > 0
          ? "red"
          : "green"
        : "idle";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <DragOverlay visible={isDragging} />

      <StationTitle
        icon={<FileSearch className="h-5 w-5" />}
        name="Nueva EPS"
        description="devoluciones: extrae la autorización (POS) y arma la respuesta"
        lamp={lamp}
      >
        {busy && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <div className="grid gap-3 lg:grid-cols-2">
          <section className="panel-flat p-4">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <Plate>1. Glosas de devoluciones</Plate>
                <p className="mt-1 text-xs text-slate-400">
                  Excel con las devoluciones de la Nueva EPS.
                </p>
              </div>
              {glosas && (
                <Key
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setGlosas(null);
                    setGlosasData(null);
                    setSummary(null);
                    setSaved(null);
                    setSavedLotes(null);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Quitar
                </Key>
              )}
            </div>
            <DropArea id="glosas" active={activeZone === "glosas"} dragging={isDragging}>
              {!glosas ? (
                <DropHint
                  icon={<FileSpreadsheet className="h-6 w-6" />}
                  title="glosas_devoluciones.xlsx"
                  hint="Excel con las devoluciones de la Nueva EPS."
                  actionLabel="Seleccionar"
                  onAction={() => browseExcel("glosas")}
                />
              ) : (
                <div className="space-y-3">
                  <div className="well flex items-center gap-3 p-3">
                    <FileSpreadsheet className="h-4 w-4 shrink-0 text-sky-300" />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-100">
                      {glosas.name}
                    </span>
                    <div className="w-56 shrink-0">
                      <select
                        className="field"
                        value={glosas.sheetName}
                        onChange={(e) => changeGlosasSheet(glosas, e.target.value)}
                      >
                        {glosas.sheets.map((s) => (
                          <option key={s.name} value={s.name}>
                            {s.name} ({s.rowCount} filas)
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  {glosasData && (
                    <div className="flex flex-wrap gap-2">
                      <Readout value={glosasData.rowCount} label="filas" />
                      <Readout value={glosasData.headers.length} label="columnas" />
                    </div>
                  )}
                </div>
              )}
            </DropArea>
          </section>

          <section className="panel-flat p-4">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <Plate>2. Plantilla de cargue</Plate>
                <p className="mt-1 text-xs text-slate-400">
                  Solo se usan sus encabezados para el archivo de salida. Opcional.
                </p>
              </div>
              {plantilla && (
                <Key size="sm" variant="ghost" onClick={() => setPlantilla(null)}>
                  <Trash2 className="h-3.5 w-3.5" /> Quitar
                </Key>
              )}
            </div>
            <DropArea id="plantilla" active={activeZone === "plantilla"} dragging={isDragging}>
              {!plantilla ? (
                <DropHint
                  icon={<FileSpreadsheet className="h-6 w-6" />}
                  title="PLANTILLA DE CARGUE.xlsx"
                  hint="Solo se usan sus encabezados para el archivo de salida. Opcional."
                  actionLabel="Seleccionar"
                  onAction={() => browseExcel("plantilla")}
                />
              ) : (
                <div className="space-y-3">
                  <div className="well flex items-center gap-3 p-3">
                    <FileSpreadsheet className="h-4 w-4 shrink-0 text-sky-300" />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-100">
                      {plantilla.name}
                    </span>
                    <div className="w-56 shrink-0">
                      <select
                        className="field"
                        value={plantilla.sheetName}
                        onChange={(e) => changePlantillaSheet(plantilla, e.target.value)}
                      >
                        {plantilla.sheets.map((s) => (
                          <option key={s.name} value={s.name}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {plantilla.headers.map((header, index) => (
                      <span
                        key={index}
                        className="rounded-full border border-slate-800 bg-slate-950/60 px-2.5 py-0.5 text-[11px] text-slate-300"
                      >
                        {header}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </DropArea>
          </section>
        </div>

        <section className="panel-flat p-4">
          <div className="mb-3">
            <Plate>3. Carpeta de PDFs</Plate>
            <p className="mt-1 text-xs text-slate-400">
              Los PDFs de las facturas (con o sin ceros: SJP0000749163.pdf o SJP749163.pdf).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Key onClick={browsePdfDir}>
              <FolderOpen className="h-3.5 w-3.5" /> Elegir carpeta
            </Key>
            {pdfDir && (
              <div className="flex min-w-0 items-center gap-2">
                <Readout value={pdfCount ?? 0} label="PDFs" />
                <code
                  className="truncate rounded bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-300"
                  title={pdfDir}
                >
                  {pdfDir}
                </code>
              </div>
            )}
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            Solo se usa para los códigos configurados para extraer autorizaciones (POS), como
            DE1601. Para los demás no es necesaria.
          </p>
        </section>

        <ApiConfig
          value={config}
          onChange={setConfig}
          description="De aquí se toma el Número Contrato (infoXML.contrato) de cada factura. Si no responde o el token expiró, la fila aparece en el reporte de fallas."
        />

        <section className="panel-flat p-4">
          <div className="mb-3">
            <Plate>4. Plantillas por código de devolución</Plate>
            <p className="mt-1 text-xs text-slate-400">
              Cada código (DE1601, DE4401, DE5601…) tiene su propio mensaje. Solo DE1601 usa un
              texto distinto por tipo de documento (CC/CN/RC/TI) y busca los PDFs para extraer las
              autorizaciones. En el texto puedes usar variables:{" "}
              <code className="text-sky-300">{"{date}"}</code> (fecha),{" "}
              <code className="text-sky-300">{"{contrato}"}</code> (Número de contrato de la API),{" "}
              <code className="text-sky-300">{"{autorizaciones}"}</code> (POS encontradas) y{" "}
              <span className="text-slate-200">cualquier columna del Excel de glosas</span> (por
              ejemplo <code className="text-sky-300">{"{numero_factura}"}</code>). El mismo mensaje se
              usa para la observación y para la justificación. Los códigos sin plantilla usan la{" "}
              <span className="text-slate-200">genérica</span> y quedan marcados con aviso.
            </p>
          </div>
          <TemplateManager
            templates={templates}
            activeCode={effectiveCode}
            onSelectCode={setActiveCode}
            activeType={activeType}
            onSelectType={setActiveType}
            onChange={(patch) => updateTemplate(effectiveCode, patch)}
            onAddCode={addTemplate}
            onRemoveCode={removeTemplate}
            onResetCode={resetTemplate}
            columnTokens={columnTokens}
          />
          <p className="mt-3 text-[11px] text-slate-500">
            Las plantillas de salida llevan la factura normalizada como{" "}
            <span className="text-slate-300">SJP + dígitos</span>, sin ceros a la izquierda (por
            ejemplo <span className="text-slate-300">SJP749163</span>).
          </p>
        </section>

        <section className="panel-flat p-4">
          <div className="mb-3">
            <Plate>5. Códigos de respuesta por listas</Plate>
            <p className="mt-1 text-xs text-slate-400">
              Asigna el Código Respuesta de la plantilla de cargue. Las facturas de cada lista usan
              su código; las demás usan el código por defecto (normalmente{" "}
              <span className="text-slate-200">999</span>).
            </p>
          </div>
          <CodigosRespuestaEditor value={codigosRespuesta} onChange={setCodigosRespuesta} />
        </section>

        <section className="panel-flat p-4">
          <div className="mb-3">
            <Plate>6. Salida por lotes (chunks)</Plate>
            <p className="mt-1 text-xs text-slate-400">
              Con esto activo, la carpeta de PDFs es la fuente de verdad: solo se procesan las
              facturas que estén en la carpeta y el resultado se divide en carpetas «chunk 1»,
              «chunk 2»… con un PDF unido (trámite «-T» primero) y su plantilla de cargue. Fuera de
              esas carpetas quedan el glosas actualizado (con las columnas{" "}
              <span className="text-slate-200">Hecho</span>,{" "}
              <span className="text-slate-200">Chunk</span> y{" "}
              <span className="text-slate-200">Aviso_Proceso</span>) y el reporte de avisos.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={options.lotes}
                onChange={(e) => setOptions((prev) => ({ ...prev, lotes: e.target.checked }))}
                className="h-4 w-4 accent-sky-500"
              />
              Procesar por lotes (usar carpeta como fuente de verdad)
            </label>
            <label className="flex w-40 flex-col">
              <FieldLabel>Facturas por lote</FieldLabel>
              <input
                type="number"
                min={1}
                step={1}
                value={options.chunkSize}
                onChange={(e) => {
                  const value = Math.max(1, Math.floor(Number(e.target.value) || 1));
                  setOptions((prev) => ({ ...prev, chunkSize: value }));
                }}
                className="field"
              />
            </label>
          </div>
          {options.lotes && (
            <p className="mt-2 text-[11px] text-slate-500">
              Con {summary ? summary.results.length : 0} factura(s) procesada(s) se generarán{" "}
              <span className="text-slate-300">
                {summary ? Math.ceil(summary.results.length / options.chunkSize) : 0} lote(s)
              </span>{" "}
              de {options.chunkSize} facturas como máximo.
            </p>
          )}
        </section>

        {busy && (
          <section className="panel-flat p-4">
            <div className="mb-2 flex items-center justify-between gap-3 text-xs text-slate-300">
              <span className="truncate">
                Procesando {progress.done}/{progress.total} · {progress.factura}
              </span>
              <Readout value={percentage} suffix="%" label="completado" />
            </div>
            <Meter value={progress.done} total={progress.total} tone="amber" />
          </section>
        )}

        {summary && (
          <>
            <section className="panel p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <Plate>Resultado</Plate>
                  <div className="flex items-center gap-2">
                    <Lamp tone="green" size="sm" />
                    <Readout value={summary.ok} label="sin avisos" />
                  </div>
                  <div className="flex items-center gap-2">
                    <Lamp tone="amber" size="sm" />
                    <Readout value={summary.failed} label="con avisos" />
                  </div>
                  {issues.length > 0 && (
                    <div className="flex items-center gap-2">
                      <Lamp tone="red" size="sm" />
                      <Readout value={issues.length} label="incompletas" />
                    </div>
                  )}
                </div>
                <Key onClick={save} disabled={saving}>
                  {saving ? (
                    <Loader2 className="spinner h-3.5 w-3.5" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  {saving
                    ? "Guardando…"
                    : options.lotes
                      ? "Generar lotes"
                      : "Guardar Excel"}
                </Key>
              </div>
              <p className="mb-3 text-xs text-slate-400">
                {options.lotes
                  ? "Solo se procesaron las facturas completas de la carpeta (trámite -T + soportes). Las que estén incompletas no entran a los lotes y quedan en el reporte de errores."
                  : "Todas las filas se generan en el Excel; los avisos solo señalan qué conviene revisar. Si la API o los PDFs fallan, el resto de los datos igual se llena."}
              </p>
              {saving && saveMsg && (
                <p className="mb-3 text-xs text-sky-300">{saveMsg}</p>
              )}
              <DataTable
                headers={[
                  "Factura",
                  "Cód. devolución",
                  "Cód. respuesta",
                  "Tipo",
                  "Fecha",
                  "Contrato",
                  "Autorizaciones (POS)",
                  "Fuente",
                  "PDF",
                  "Avisos",
                ]}
                rows={summary.results.map((r) => [
                  r.facturaOutput,
                  r.codigoDevolucion,
                  r.codigoRespuesta,
                  r.docType,
                  r.fecha ?? "",
                  r.contrato,
                  r.autorizaciones.map((code) => `N° (POS) ${code}`).join(", "),
                  r.sources.map((s) => SOURCE_LABEL[s]).join(" + ") || "—",
                  r.pdfPath ? fileName(r.pdfPath) : "",
                  r.warnings.join(" · "),
                ])}
                emptyText="No hay filas procesadas."
              />
            </section>

            {saved && (
              <section className="panel-flat p-4">
                <Plate>Archivos generados</Plate>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {[
                    ["Glosas actualizadas", saved.glosas],
                    ["Plantilla de cargue", saved.plantilla],
                    ["Reporte de avisos", saved.report],
                  ].map(([label, path]) => (
                    <li key={path} className="flex items-center gap-2">
                      <Key variant="ghost" size="sm" onClick={() => revealItemInDir(path)}>
                        Abrir carpeta
                      </Key>
                      {/\.(xlsx|xlsm|pdf)$/i.test(path) && (
                        <Key variant="ghost" size="sm" onClick={() => openInViewer(path)}>
                          Ver
                        </Key>
                      )}
                      <span className="font-semibold text-slate-200">{label}:</span>
                      <code className="min-w-0 truncate text-slate-400" title={path}>
                        {path}
                      </code>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {savedLotes && (
              <section className="panel-flat p-4">
                <Plate>Lotes generados</Plate>
                <p className="mt-1 text-xs text-slate-400">
                  {savedLotes.chunks.length} carpeta(s) creada(s) en{" "}
                  <code className="text-slate-300">{savedLotes.root}</code>. Las filas incluidas
                  quedaron marcadas con «X» en la columna <span className="text-slate-200">Hecho</span> del
                  glosas actualizado.
                </p>
                <ul className="mt-3 space-y-2 text-xs">
                  {savedLotes.chunks.map((chunk) => (
                    <li
                      key={chunk.dir}
                      className="well flex flex-wrap items-center gap-2 p-2"
                    >
                      <span className="font-semibold text-slate-200">
                        chunk {chunk.dir.split(/[\\/]/).pop()?.replace(/^chunk\s*/i, "")}:
                      </span>
                      <Readout value={chunk.count} label="facturas" />
                      <Key variant="ghost" size="sm" onClick={() => revealItemInDir(chunk.dir)}>
                        Abrir carpeta
                      </Key>
                      {chunk.pdf && (
                        <Key variant="ghost" size="sm" onClick={() => openInViewer(chunk.pdf)}>
                          Ver PDF
                        </Key>
                      )}
                      <Key variant="ghost" size="sm" onClick={() => openInViewer(chunk.plantilla)}>
                        Ver plantilla
                      </Key>
                    </li>
                  ))}
                </ul>
                <ul className="mt-3 space-y-1.5 text-xs">
                  {[
                    ["Glosas actualizadas", savedLotes.glosas],
                    ["Reporte de avisos", savedLotes.report],
                  ].map(([label, path]) => (
                    <li key={path} className="flex items-center gap-2">
                      <Key variant="ghost" size="sm" onClick={() => revealItemInDir(path)}>
                        Abrir carpeta
                      </Key>
                      <Key variant="ghost" size="sm" onClick={() => openInViewer(path)}>
                        Ver
                      </Key>
                      <span className="font-semibold text-slate-200">{label}:</span>
                      <code className="min-w-0 truncate text-slate-400" title={path}>
                        {path}
                      </code>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {issues.length > 0 && (
              <section className="panel-flat overflow-hidden">
                <div className="hazard h-1.5 w-full" aria-hidden="true" />
                <div className="p-4">
                  <div className="mb-3 flex items-start gap-2">
                    <Lamp tone="red" />
                    <div>
                      <Plate>Facturas incompletas (no se incluyen en los lotes)</Plate>
                      <p className="mt-1 text-xs text-rose-200/70">
                        Tienen solo el trámite de objeción (-T) o solo los soportes. Para cargarlas
                        deben tener ambos; quedan en el reporte de errores y sin marcar en el glosas.
                      </p>
                    </div>
                  </div>
                  <DataTable
                    headers={["Factura", "Motivo"]}
                    rows={issues.map((issue) => [issue.factura, issue.motivo])}
                    emptyText="Sin facturas incompletas."
                  />
                </div>
              </section>
            )}

            {failedResults.length > 0 && (
              <section className="panel-flat overflow-hidden">
                <div className="hazard h-1.5 w-full" aria-hidden="true" />
                <div className="p-4">
                  <div className="mb-3 flex items-start gap-2">
                    <Lamp tone="amber" />
                    <div>
                      <Plate>Avisos</Plate>
                      <p className="mt-1 text-xs text-amber-200/70">
                        Estas filas se generaron de todos modos; revisa si quieres completar lo que
                        falta (contrato, autorizaciones, fecha o PDF).
                      </p>
                    </div>
                  </div>
                  <DataTable
                    headers={["Factura", "Avisos"]}
                    rows={failedResults.map((r) => [
                      r.facturaOutput || r.factura,
                      r.warnings.join(" · "),
                    ])}
                    emptyText="Sin avisos."
                  />
                </div>
              </section>
            )}
          </>
        )}
      </div>

      <footer className="fascia flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0 flex-1">
          {outputDir ? (
            <>
              <FieldLabel>Guardar en</FieldLabel>
              <p className="truncate text-xs font-semibold text-slate-300" title={outputDir}>
                {outputDir}
              </p>
            </>
          ) : (
            <span className="text-xs text-slate-400">
              Se te pedirá la carpeta de salida al guardar.
            </span>
          )}
        </div>
        <Key variant="primary" onClick={process} disabled={busy} className="shrink-0 px-4 py-2">
          {busy ? "Procesando…" : "Procesar devoluciones"}
        </Key>
      </footer>

      {error && <Toast tone="red" message={error} onClose={() => setError("")} />}
    </div>
  );
}
