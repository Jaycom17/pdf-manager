import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  Plus,
  RotateCcw,
  Settings,
  Trash2,
  Upload,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  EXCEL_FILTERS,
  listSheets,
  readSheet,
  type SheetSummary,
  type TableData,
} from "../lib/excel";
import { defaultOutputDir, uniqueOutputPath } from "../lib/backend";
import { useExcelFileDrop } from "../lib/useExcelFileDrop";
import { ApiConfig } from "../components/ApiConfig";
import { FieldLabel, Key, Lamp, Readout, StationTitle } from "../components/panel";
import {
  loadApiConfig,
  saveApiConfig,
  type ApiConfig as ApiConfigValue,
} from "../lib/facturacion";
import {
  buildObjeciones,
  buildObjecionesSheet,
  createGrupo,
  detectMapping,
  EMPTY_MAPPING,
  loadCtnCencos,
  loadGlobalObjeciones,
  loadGrupos,
  loadOutputHeaders,
  loadUsuario,
  OBJECIONES_HEADERS,
  OBJECIONES_MAPPING_FIELDS,
  parseFacturasList,
  resolveObjeciones,
  saveCtnCencos,
  saveGlobalObjeciones,
  saveGrupos,
  saveOutputHeaders,
  saveUsuario,
  writeTypedXlsx,
  type GlobalObjecionesConfig,
  type GrupoConfig,
  type MappingConfig,
  type ObjecionesResolution,
} from "../lib/dinamica";

type LampTone = "green" | "amber" | "red" | "blue" | "idle";

const PREVIEW_LIMIT = 400;
const CONCURRENCY = 6;

function formatValor(value: number): string {
  return new Intl.NumberFormat("es-CO").format(value);
}

export function CargueRecepcionView() {
  const [apiConfig, setApiConfig] = useState<ApiConfigValue>(() =>
    loadApiConfig(),
  );
  const [filePath, setFilePath] = useState("");
  const [sheets, setSheets] = useState<SheetSummary[]>([]);
  const [sheetName, setSheetName] = useState("");
  const [tableData, setTableData] = useState<TableData | null>(null);
  const [mapping, setMapping] = useState<MappingConfig>({ ...EMPTY_MAPPING });
  const [usuario, setUsuario] = useState(() => loadUsuario());
  const [ctnCencos, setCtnCencos] = useState(() => loadCtnCencos());
  const [globalConfig, setGlobalConfig] = useState<GlobalObjecionesConfig>(
    () => loadGlobalObjeciones(),
  );
  const [groups, setGroups] = useState<GrupoConfig[]>(() => loadGrupos());
  const [headers, setHeaders] = useState<string[]>(() => loadOutputHeaders());
  const [configOpen, setConfigOpen] = useState(true);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [cancelRequested, setCancelRequested] = useState(false);
  const cancelRef = useRef(false);
  const [resolution, setResolution] = useState<ObjecionesResolution | null>(
    null,
  );
  const [savedMain, setSavedMain] = useState<string | null>(null);
  const [savedPending, setSavedPending] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => saveApiConfig(apiConfig), [apiConfig]);
  useEffect(() => saveUsuario(usuario), [usuario]);
  useEffect(() => saveCtnCencos(ctnCencos), [ctnCencos]);
  useEffect(() => saveGlobalObjeciones(globalConfig), [globalConfig]);
  useEffect(() => saveGrupos(groups), [groups]);
  useEffect(() => saveOutputHeaders(headers), [headers]);

  function clearResult() {
    setResolution(null);
    setSavedMain(null);
    setSavedPending(null);
    setNotice("");
  }

  async function loadFile(path: string, sheet?: string) {
    setLoading(true);
    setError("");
    clearResult();
    try {
      const list = await listSheets(path);
      setSheets(list);
      const chosen = sheet ?? list[0]?.name ?? "";
      const data: TableData = await readSheet(path, chosen);
      setTableData(data);
      setMapping(detectMapping(data.headers));
      setFilePath(path);
      setSheetName(chosen);
    } catch (e) {
      setError(String(e));
      setTableData(null);
      setMapping({ ...EMPTY_MAPPING });
    } finally {
      setLoading(false);
    }
  }

  async function browse() {
    const selected = await open({ multiple: false, filters: EXCEL_FILTERS });
    if (!selected || Array.isArray(selected)) return;
    await loadFile(selected);
  }

  const { isDragging, activeZone } = useExcelFileDrop((paths, zone) => {
    if (zone === null || zone === "objeciones") {
      const first = paths[0];
      if (first) void loadFile(first);
    }
  });

  const build = useMemo(
    () =>
      tableData
        ? buildObjeciones(tableData, mapping, groups, globalConfig)
        : null,
    [tableData, mapping, groups, globalConfig],
  );

  const preview = useMemo(
    () => (build ? build.included.slice(0, PREVIEW_LIMIT) : []),
    [build],
  );

  const missingMapping = build?.missing ?? [];
  const ready = Boolean(
    filePath &&
      tableData &&
      build &&
      build.included.length > 0 &&
      missingMapping.length === 0,
  );

  function updateGroup(id: string, patch: Partial<GrupoConfig>) {
    setGroups((prev) =>
      prev.map((group) => (group.id === id ? { ...group, ...patch } : group)),
    );
  }

  function removeGroup(id: string) {
    setGroups((prev) => prev.filter((group) => group.id !== id));
  }

  async function generate() {
    if (!filePath || !tableData || !build || build.included.length === 0) {
      return;
    }
    if (missingMapping.length > 0) {
      setError(`Falta mapear columnas obligatorias: ${missingMapping.join(", ")}.`);
      return;
    }
    if (!apiConfig.baseUrl.trim() || !apiConfig.token.trim()) {
      setError("Completa la URL y el token de la API.");
      setConfigOpen(true);
      return;
    }
    setError("");
    setGenerating(true);
    setCancelRequested(false);
    cancelRef.current = false;
    clearResult();
    setProgress({ done: 0, total: build.facturas });
    try {
      const result = await resolveObjeciones(build.included, apiConfig, {
        concurrency: CONCURRENCY,
        onProgress: (done, total) => setProgress({ done, total }),
        shouldCancel: () => cancelRef.current,
      });
      if (result.cancelled) {
        setNotice("Proceso cancelado. No se generó ningún archivo.");
        return;
      }

      let dir = await defaultOutputDir([filePath]);
      if (!dir) {
        const chosen = await open({ directory: true, multiple: false });
        if (!chosen || Array.isArray(chosen)) return;
        dir = chosen;
      }

      const options = { headers, usuario, ctnCencos };
      if (result.validRows.length > 0) {
        const output = await uniqueOutputPath(dir, "OBJECIONES.xlsx");
        await writeTypedXlsx(output, [
          buildObjecionesSheet(result.validRows, options),
        ]);
        setSavedMain(output);
      }
      if (result.pendingRows.length > 0) {
        const output = await uniqueOutputPath(
          dir,
          "OBJECIONES_PENDIENTES.xlsx",
        );
        await writeTypedXlsx(output, [
          buildObjecionesSheet(result.pendingRows, options),
        ]);
        setSavedPending(output);
      }

      setResolution(result);
      const validFacturas = new Set(
        result.validRows.map((row) => row.facturaKey),
      ).size;
      setNotice(
        result.pending.length > 0
          ? `Listo: ${validFacturas} factura(s) en OBJECIONES y ${result.pending.length} factura(s) en pendientes.`
          : `Listo: ${validFacturas} factura(s) procesadas sin novedades.`,
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setGenerating(false);
      setCancelRequested(false);
    }
  }

  function cancel() {
    cancelRef.current = true;
    setCancelRequested(true);
  }

  function reset() {
    setFilePath("");
    setSheets([]);
    setSheetName("");
    setTableData(null);
    setMapping({ ...EMPTY_MAPPING });
    clearResult();
    setError("");
    setProgress({ done: 0, total: 0 });
  }

  const lamp: LampTone = loading || generating
    ? "amber"
    : error
      ? "red"
      : build && build.included.length > 0 && missingMapping.length === 0
        ? "green"
        : "idle";

  const validFacturas = resolution
    ? new Set(resolution.validRows.map((row) => row.facturaKey)).size
    : 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<Upload className="h-5 w-5" />}
        name="Cargue recepción"
        description="Arma OBJECIONES para Dinámica Gerencial cruzando ID-RIPS y la factura"
        lamp={lamp}
      >
        {loading && <Loader2 className="spinner h-4 w-4 text-sky-400" />}
        {build && build.included.length > 0 && (
          <Readout value={build.facturas} label="facturas" />
        )}
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section
          data-drop-zone="objeciones"
          className={[
            "panel-flat p-4 transition",
            activeZone === "objeciones" || isDragging ? "ring-1 ring-amber-500/60" : "",
          ].join(" ")}
        >
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <FileSpreadsheet className="h-3.5 w-3.5 text-sky-400" /> Excel de
                glosas / devoluciones
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Suelta el archivo aquí o cárgalo. Se procesan todas las filas con
                factura y después mapeas qué columna es cada dato.
              </p>
            </div>
            <Key onClick={browse} disabled={loading || generating}>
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
                  disabled={generating || loading}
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
          {loading && (
            <p className="mt-3 flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="spinner h-4 w-4 text-sky-400" /> Leyendo el archivo…
            </p>
          )}
        </section>

        {tableData && (
          <section className="panel-flat p-4">
            <div className="mb-3">
              <h2 className="plate flex items-center gap-1.5 text-slate-200">
                <FileSpreadsheet className="h-3.5 w-3.5 text-sky-400" /> Mapeo de
                columnas del Excel
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Elige qué columna del archivo corresponde a cada dato. La factura y
                el código de procedimiento se cruzan contra ID-RIPS por{" "}
                <span className="font-mono">CUPS/CUM</span> (no por{" "}
                <span className="font-mono">CODIGO</span>).
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {OBJECIONES_MAPPING_FIELDS.map((field) => (
                <label key={field.key} className="flex flex-col gap-1.5">
                  <span className="plate text-slate-400">
                    {field.label}
                    {field.required ? " *" : " (opcional)"}
                  </span>
                  <select
                    value={mapping[field.key]}
                    onChange={(event) =>
                      setMapping((prev) => ({
                        ...prev,
                        [field.key]: Number(event.target.value),
                      }))
                    }
                    className="field text-xs"
                  >
                    <option value={-1}>— Seleccionar columna —</option>
                    {tableData.headers.map((header, index) => (
                      <option key={`${field.key}-${index}`} value={index}>
                        {header || `(columna ${index + 1})`}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            {missingMapping.length > 0 && (
              <p className="mt-3 flex items-center gap-2 text-xs text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5" /> Falta mapear:{" "}
                {missingMapping.join(", ")}
              </p>
            )}
          </section>
        )}

        <section className="panel-flat overflow-hidden">
          <button
            type="button"
            onClick={() => setConfigOpen((value) => !value)}
            className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-white/[0.02]"
            aria-expanded={configOpen}
          >
            <Settings className="h-4 w-4 shrink-0 text-sky-400" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="plate text-slate-200">Configuración</span>
                <span className="text-[11px] text-slate-500">
                  GI, clase, fecha, grupos, encabezados y API
                </span>
              </div>
            </div>
            <ChevronDown
              className={[
                "h-4 w-4 shrink-0 text-slate-500 transition-transform",
                configOpen ? "rotate-180" : "",
              ].join(" ")}
            />
          </button>

          {configOpen && (
            <div className="space-y-4 border-t border-slate-800 p-3">
              <div>
                <h3 className="plate mb-2 text-slate-200">Valores globales</h3>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="flex flex-col gap-1.5">
                    <span className="plate text-slate-400">CROREFERE (GI)</span>
                    <input
                      value={globalConfig.gi}
                      onChange={(event) =>
                        setGlobalConfig((prev) => ({
                          ...prev,
                          gi: event.target.value,
                        }))
                      }
                      placeholder="GI"
                      className="field font-mono text-sm"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="plate text-slate-400">CROCLAOBJ (clase)</span>
                    <input
                      value={globalConfig.clase}
                      onChange={(event) =>
                        setGlobalConfig((prev) => ({
                          ...prev,
                          clase: event.target.value,
                        }))
                      }
                      placeholder="1"
                      className="field font-mono text-sm"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="plate text-slate-400">
                      CROFECOBJ (fecha objeción)
                    </span>
                    <input
                      type="date"
                      value={globalConfig.fecha}
                      onChange={(event) =>
                        setGlobalConfig((prev) => ({
                          ...prev,
                          fecha: event.target.value,
                        }))
                      }
                      className="field font-mono text-sm"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="plate text-slate-400">
                      GENUSUARIO4 (usuario que carga)
                    </span>
                    <input
                      value={usuario}
                      onChange={(event) => setUsuario(event.target.value)}
                      placeholder="Ej. 1002957517"
                      inputMode="numeric"
                      className="field font-mono text-sm"
                    />
                  </label>

                  <label className="flex flex-col gap-1.5">
                    <span className="plate text-slate-400">
                      CTNCENCOS (centro de costos, opcional)
                    </span>
                    <input
                      value={ctnCencos}
                      onChange={(event) => setCtnCencos(event.target.value)}
                      placeholder="Vacío = columna en blanco"
                      className="field font-mono text-sm"
                    />
                  </label>
                </div>
                <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
                  CROOBSERV ={" "}
                  <span className="font-mono">{"{GI}-RAD{radNum}"}</span> con el GI
                  efectivo y el <span className="font-mono">radNum</span> de la API
                  de factura. IDRIPS ={" "}
                  <span className="font-mono">POSITION</span> del servicio que cruce
                  factura + CUPS/CUM; si el campo{" "}
                  <span className="font-mono">ID RIPS</span> del servicio dice
                  APLICADO, la factura pasa a pendientes. CDFECDOC = fecha del
                  cargue (hoy).{" "}
                  <span className="font-mono">SLNSERPRO</span> queda vacío.
                </p>
              </div>

              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="plate text-slate-200">Grupos de facturas</h3>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Pega facturas y define GI, clase y fecha propios. Los campos
                      vacíos usan el valor global.
                    </p>
                  </div>
                  <Key
                    variant="ghost"
                    size="sm"
                    onClick={() => setGroups((prev) => [...prev, createGrupo()])}
                    disabled={generating}
                  >
                    <Plus className="h-3.5 w-3.5" /> Agregar grupo
                  </Key>
                </div>

                {groups.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Sin grupos: todas las facturas usan los valores globales.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {groups.map((group, index) => {
                      const count = parseFacturasList(group.facturasText).size;
                      return (
                        <div
                          key={group.id}
                          className="rounded-lg border border-slate-800 bg-slate-950/30 p-3"
                        >
                          <div className="mb-2 flex items-center justify-between gap-2">
                            <span className="plate text-slate-300">
                              Grupo {index + 1} · {count} factura(s)
                            </span>
                            <Key
                              variant="ghost"
                              size="sm"
                              onClick={() => removeGroup(group.id)}
                              disabled={generating}
                              title="Quitar grupo"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Key>
                          </div>
                          <div className="grid gap-3 lg:grid-cols-[1.4fr_0.7fr_0.7fr_0.9fr]">
                            <label className="flex flex-col gap-1.5">
                              <FieldLabel>Facturas del grupo</FieldLabel>
                              <textarea
                                value={group.facturasText}
                                onChange={(event) =>
                                  updateGroup(group.id, {
                                    facturasText: event.target.value,
                                  })
                                }
                                placeholder={
                                  "SJP0000782504\nSJP0000782505 (líneas, comas o espacios)"
                                }
                                className="field min-h-[78px] resize-y font-mono text-xs"
                                spellCheck={false}
                              />
                            </label>
                            <label className="flex flex-col gap-1.5">
                              <FieldLabel>CROREFERE</FieldLabel>
                              <input
                                value={group.gi}
                                onChange={(event) =>
                                  updateGroup(group.id, { gi: event.target.value })
                                }
                                placeholder={globalConfig.gi || "Global"}
                                className="field font-mono text-sm"
                              />
                            </label>
                            <label className="flex flex-col gap-1.5">
                              <FieldLabel>CROCLAOBJ</FieldLabel>
                              <input
                                value={group.clase}
                                onChange={(event) =>
                                  updateGroup(group.id, { clase: event.target.value })
                                }
                                placeholder={globalConfig.clase || "Global"}
                                className="field font-mono text-sm"
                              />
                            </label>
                            <label className="flex flex-col gap-1.5">
                              <FieldLabel>CROFECOBJ</FieldLabel>
                              <input
                                type="date"
                                value={group.fecha}
                                onChange={(event) =>
                                  updateGroup(group.id, { fecha: event.target.value })
                                }
                                className="field font-mono text-sm"
                              />
                              <span className="text-[10px] text-slate-500">
                                Vacío = {globalConfig.fecha || "sin fecha"}
                              </span>
                            </label>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="plate text-slate-200">
                      Nombres de columnas del Excel resultante
                    </h3>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Solo cambia el encabezado; el orden y la lógica de las 14
                      columnas se mantienen.
                    </p>
                  </div>
                  <Key
                    variant="ghost"
                    size="sm"
                    onClick={() => setHeaders([...OBJECIONES_HEADERS])}
                    disabled={generating}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Restaurar nombres
                  </Key>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {OBJECIONES_HEADERS.map((defaultName, index) => (
                    <label key={defaultName} className="flex flex-col gap-1">
                      <span className="font-mono text-[10px] uppercase tracking-wide text-slate-500">
                        {defaultName}
                      </span>
                      <input
                        value={headers[index] ?? defaultName}
                        onChange={(event) => {
                          const value = event.target.value;
                          setHeaders((prev) =>
                            prev.map((item, itemIndex) =>
                              itemIndex === index ? value : item,
                            ),
                          );
                        }}
                        placeholder={defaultName}
                        className="field font-mono text-xs"
                        spellCheck={false}
                      />
                    </label>
                  ))}
                </div>
              </div>

              <ApiConfig
                value={apiConfig}
                onChange={setApiConfig}
                description="Mismo servidor y token de facturación. Se consulta ID-RIPS (/api/radicacion/get-id-rips-factura) y factura (/api/tableros/factura)."
              />
            </div>
          )}
        </section>

        {error && (
          <div className="relay flex items-start gap-2 rounded-xl border border-rose-700/60 bg-rose-950/60 px-3.5 py-2.5 text-sm text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="break-all">{error}</span>
          </div>
        )}

        {notice && (
          <div className="relay flex items-center gap-2 rounded-xl border border-sky-700/60 bg-sky-950/50 px-3.5 py-2.5 text-sm text-sky-200">
            <Check className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">{notice}</span>
          </div>
        )}

        {(savedMain || savedPending) && (
          <section className="panel-flat space-y-2 p-4">
            {savedMain && (
              <div className="flex items-center gap-2 text-sm text-emerald-200">
                <Check className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  Excel generado: {savedMain}
                </span>
                <Key
                  variant="ghost"
                  size="sm"
                  onClick={() => revealItemInDir(savedMain)}
                >
                  Abrir carpeta
                </Key>
              </div>
            )}
            {savedPending && (
              <div className="flex items-center gap-2 text-sm text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 truncate">
                  Pendientes: {savedPending}
                </span>
                <Key
                  variant="ghost"
                  size="sm"
                  onClick={() => revealItemInDir(savedPending)}
                >
                  Abrir carpeta
                </Key>
              </div>
            )}
          </section>
        )}

        {resolution && resolution.pending.length > 0 && (
          <section className="panel-flat p-4">
            <h2 className="plate mb-2 flex items-center gap-1.5 text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" /> Facturas que
              no se pueden cargar de una ({resolution.pending.length})
            </h2>
            <p className="mb-2 text-[11px] text-slate-500">
              Se guardaron en OBJECIONES_PENDIENTES.xlsx con el mismo formato; esas
              facturas se excluyeron de OBJECIONES.xlsx.
            </p>
            <div className="well max-h-72 overflow-auto">
              <table className="w-full border-collapse text-[12px]">
                <thead>
                  <tr>
                    {["Factura", "Filas", "Motivo"].map((header) => (
                      <th
                        key={header}
                        className="plate sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-1.5 text-left text-[10px] text-slate-400"
                      >
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {resolution.pending.map((item) => (
                    <tr
                      key={item.factura}
                      className="border-b border-slate-800/40 align-top"
                    >
                      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-slate-200">
                        {item.factura}
                      </td>
                      <td className="px-3 py-1.5 font-mono text-slate-400">
                        {item.rowCount}
                      </td>
                      <td className="px-3 py-1.5 text-amber-200">
                        <ul className="list-disc space-y-0.5 pl-4">
                          {item.reasons.map((reason) => (
                            <li key={reason}>{reason}</li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {resolution && (
          <section className="panel-flat p-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Readout value={resolution.validRows.length} label="filas listas" />
              <span className="text-xs text-slate-400">
                {validFacturas} factura(s) en OBJECIONES
              </span>
              {resolution.pending.length > 0 && (
                <span className="flex items-center gap-1.5 text-xs text-amber-300">
                  <Lamp tone="amber" size="sm" /> {resolution.pending.length}{" "}
                  factura(s) pendientes
                </span>
              )}
            </div>
          </section>
        )}

        {build && missingMapping.length === 0 && (
          <>
            <section className="panel-flat p-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <Readout value={build.included.length} label="filas" />
                <span className="flex items-center gap-1.5 text-xs text-sky-300">
                  <Lamp tone="blue" size="sm" /> {formatValor(build.totalValor)} en
                  objeciones
                </span>
                {build.skippedRows > 0 && (
                  <span className="flex items-center gap-1.5 text-xs text-slate-400">
                    <Lamp tone="idle" size="sm" /> {build.skippedRows} fila(s) sin
                    factura ignoradas
                  </span>
                )}
                {build.sinFecha > 0 && (
                  <span className="flex items-center gap-1.5 text-xs text-rose-300">
                    <Lamp tone="red" size="sm" /> {build.sinFecha} sin fecha
                  </span>
                )}
              </div>
            </section>

            {preview.length > 0 && (
              <section className="panel fadein p-4">
                <div className="well max-h-[560px] overflow-auto">
                  <table className="w-full border-collapse text-[13px]">
                    <thead>
                      <tr>
                        {[
                          "Fila",
                          "Factura",
                          "Código",
                          "CUPS/CUM",
                          "CROVALOBJ",
                          "GI",
                          "Clase",
                          "Fecha obj",
                          "Observación",
                        ].map((header) => (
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
                      {preview.map((row) => (
                        <tr
                          key={row.rowIndex}
                          className="border-b border-slate-800/60 hover:bg-slate-800/40"
                        >
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-500">
                            {row.rowIndex}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-200">
                            {row.factura}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-sky-300">
                            {row.codigo || "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-300">
                            {row.cups || "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-300">
                            {formatValor(row.valor)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-300">
                            {row.gi || "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-300">
                            {row.clase || "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 font-mono text-slate-400">
                            {row.fecha
                              ? row.fecha.split("-").reverse().join("/")
                              : "—"}
                          </td>
                          <td className="px-3 py-2 text-slate-400">
                            <span
                              className="block max-w-[440px] truncate"
                              title={row.observacion}
                            >
                              {row.observacion || "—"}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {build.included.length > preview.length && (
                  <p className="mt-2 text-[11px] text-slate-500">
                    Mostrando {preview.length} de {build.included.length}. El Excel
                    lleva todas.
                  </p>
                )}
              </section>
            )}
          </>
        )}
      </div>

      <footer className="panel-flat mt-3 shrink-0 px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <Lamp tone={lamp} size="sm" blink={loading || generating} />
          <span className="min-w-0 flex-1 text-xs text-slate-500">
            {loading
              ? "Cargando…"
              : generating
                ? `Consultando API: ${progress.done}/${progress.total} factura(s)…`
                : !tableData
                  ? "Carga el Excel de glosas para empezar."
                  : missingMapping.length > 0
                    ? "Selecciona las columnas obligatorias en el mapeo."
                    : !build || build.included.length === 0
                      ? "No hay filas con factura para procesar."
                      : `${build.included.length} fila(s) en ${build.facturas} factura(s) listas · se guardará OBJECIONES.xlsx junto al Excel de glosas (y OBJECIONES_PENDIENTES.xlsx si algo falla).`}
          </span>
          {generating && (
            <Key
              variant="ghost"
              onClick={cancel}
              disabled={cancelRequested}
            >
              {cancelRequested ? "Cancelando…" : "Cancelar"}
            </Key>
          )}
          {tableData && !generating && (
            <Key variant="ghost" onClick={reset} disabled={loading}>
              <Trash2 className="h-3.5 w-3.5" /> Limpiar
            </Key>
          )}
          <Key
            variant="primary"
            onClick={generate}
            disabled={generating || loading || !ready}
            className="px-5 py-2.5 text-sm"
            title={
              missingMapping.length > 0
                ? "Faltan columnas obligatorias en el mapeo"
                : build && build.included.length === 0
                  ? "No hay filas con factura para procesar"
                  : "Procesar API y generar OBJECIONES.xlsx"
            }
          >
            {generating ? (
              <Loader2 className="spinner h-3.5 w-3.5" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            {generating ? "Procesando…" : "Generar OBJECIONES"}
          </Key>
        </div>
      </footer>
    </div>
  );
}
