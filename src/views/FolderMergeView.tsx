import { useEffect, useMemo, useState } from "react";
import { openInViewer } from "../lib/viewer";
import { open } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import {
  FolderOpen,
  HelpCircle,
  Layers,
  X,
} from "lucide-react";
import { mergePdfs, uniqueOutputPath } from "../lib/backend";
import { listPdfs } from "../lib/nuevaeps";
import { fileName } from "../lib/pdf";
import {
  compilePattern,
  formatVariants,
  loadMergeConfig,
  parseVariants,
  planMerge,
  PRESETS,
  saveMergeConfig,
  type FolderMergeConfig,
  type GroupOrder,
  type MergePattern,
} from "../lib/merge";
import { FieldLabel, Key, Lamp, Plate, Readout, StationTitle } from "../components/panel";

type Status =
  | { kind: "idle" }
  | { kind: "working"; message: string }
  | { kind: "ok"; message: string; output: string }
  | { kind: "error"; message: string };

const MAX_PREVIEW_GROUPS = 40;

function Code({ children }: { children: string }) {
  return (
    <code className="rounded bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-sky-200">
      {children}
    </code>
  );
}

function MergeHelpDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const examples: { label: string; regex: string; variants: string; result: string }[] = [
    {
      label: "Facturas SJP · -T primero",
      regex: "^(?<base>SJP\\s*\\d+)(?<variant>-T)?$",
      variants: "-T, (sin sufijo)",
      result:
        "Agrupa SJP0000123456 con SJP0000123456-T y deja el -T delante: primero SJP…-T.pdf y luego SJP….pdf.",
    },
    {
      label: "Varios sufijos ordenados",
      regex: "^(?<base>SJP\\s*\\d+)(?<variant>-\\w+)?$",
      variants: "-NC, -T, (sin sufijo)",
      result:
        "Pone primero -NC, luego -T y por último el normal. Los sufijos no listados irían después, en orden alfabético.",
    },
    {
      label: "Solo números de factura",
      regex: "^(?<base>(?:SJP)?\\s*0*\\d+)(?<variant>-T)?$",
      variants: "-T, (sin sufijo)",
      result:
        "Acepta SJP1234, SJP00001234 y 1234, agrupándolos por sus dígitos significativos.",
    },
    {
      label: "Todo en orden alfabético",
      regex: "^(?<base>.+)$",
      variants: "(sin sufijo)",
      result: "No agrupa variantes: une todos los PDFs en orden natural por nombre.",
    },
  ];

  const cheat: { token: string; meaning: string }[] = [
    { token: "^", meaning: "Inicio del nombre" },
    { token: "$", meaning: "Fin del nombre" },
    { token: "\\d", meaning: "Un dígito (0-9)" },
    { token: "\\w", meaning: "Letra, número o guion bajo" },
    { token: "\\s", meaning: "Un espacio" },
    { token: ".", meaning: "Cualquier carácter" },
    { token: "?", meaning: "Lo anterior es opcional (0 o 1 vez)" },
    { token: "*", meaning: "Lo anterior, 0 o más veces" },
    { token: "+", meaning: "Lo anterior, 1 o más veces" },
    { token: "\\- .", meaning: "Guion o punto literales (se escapan)" },
    { token: "(?<base>…)", meaning: "Grupo «base»: clave de agrupación (obligatorio)" },
    { token: "(?<variant>…)", meaning: "Grupo «variant»: sufijo que define la variante" },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
      onClick={onClose}
    >
      <div
        className="panel relay flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-2 text-slate-100">
            <HelpCircle className="h-4 w-4 text-sky-400" />
            <h2 className="plate-lg text-sm text-slate-100">Cómo funciona «Unir por carpeta»</h2>
          </div>
          <Key variant="ghost" size="sm" onClick={onClose} aria-label="Cerrar">
            <X className="h-4 w-4" />
          </Key>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-sm text-slate-300">
          <p className="text-xs leading-relaxed text-slate-400">
            Este módulo recorre una carpeta, agrupa los PDFs por su nombre y los une en{" "}
            <span className="font-semibold text-slate-200">un único archivo</span>, decidiendo el
            orden con el patrón. Sirve para conjuntos como{" "}
            <Code>SJP0000123456.pdf</Code> y <Code>SJP0000123456-T.pdf</Code>, donde quieres el
            sufijo <Code>-T</Code> antes que el archivo normal.
          </p>

          <section className="panel-flat space-y-2 p-3">
            <div className="flex items-center gap-2">
              <Lamp tone="blue" size="sm" />
              <Plate>Pasos</Plate>
            </div>
            <ol className="list-decimal space-y-1 pl-5 text-xs leading-relaxed">
              <li>
                <span className="font-semibold text-slate-200">Elegir carpeta:</span> se listan
                todos los PDFs de esa carpeta.
              </li>
              <li>
                <span className="font-semibold text-slate-200">Patrón:</span> define cómo agrupar y
                ordenar. Empieza con un preset y, si necesitas algo distinto, pasa a{" "}
                <em>Personalizado (regex)</em>.
              </li>
              <li>
                <span className="font-semibold text-slate-200">Vista previa:</span> muestra el orden
                exacto de unión y marca en amarillo los archivos que no coinciden (esos se omiten).
              </li>
              <li>
                <span className="font-semibold text-slate-200">Unir todo:</span> genera el PDF
                único.
              </li>
            </ol>
          </section>

          <section className="panel-flat space-y-2 p-3">
            <div className="flex items-center gap-2">
              <Lamp tone="blue" size="sm" />
              <Plate>Qué hace el patrón</Plate>
            </div>
            <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed">
              <li>
                <span className="font-semibold text-slate-200">Agrupa</span> los PDFs cuyo nombre
                (sin <Code>.pdf</Code>) comparte el mismo valor del grupo{" "}
                <Code>base</Code>. Cada grupo es una factura.
              </li>
              <li>
                <span className="font-semibold text-slate-200">Ordena dentro del grupo</span> según
                el orden de la lista de <em>variantes</em>.
              </li>
              <li>
                <span className="font-semibold text-slate-200">Ordena los grupos</span> por nombre
                natural (así <Code>SJP2</Code> va antes que <Code>SJP10</Code>) o según el orden de
                la carpeta.
              </li>
            </ul>
          </section>

          <section className="panel-flat space-y-2 p-3">
            <div className="flex items-center gap-2">
              <Lamp tone="blue" size="sm" />
              <Plate>La expresión regular</Plate>
            </div>
            <p className="text-xs leading-relaxed">
              Se aplica al nombre del archivo <em>sin</em> la extensión. Debe incluir un grupo con
              nombre <Code>(?&lt;base&gt;…)</Code> (obligatorio) y, si quieres distinguir variantes,
              un grupo <Code>(?&lt;variant&gt;…)</Code>. Lo que no coincida se ignora.
            </p>
            <div className="well overflow-hidden">
              <table className="w-full text-xs">
                <tbody>
                  {cheat.map((row, index) => (
                    <tr
                      key={row.token}
                      className={index % 2 === 0 ? "bg-slate-950/40" : ""}
                    >
                      <td className="w-28 border-b border-slate-800 px-3 py-1.5 font-mono text-sky-200 whitespace-nowrap">
                        {row.token}
                      </td>
                      <td className="border-b border-slate-800 px-3 py-1.5 text-slate-400">
                        {row.meaning}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">
              El interruptor «Ignorar mayúsculas» añade la bandera de caso a la regex; «Ignorar
              ceros a la izquierda» normaliza la <Code>base</Code> quitando los ceros iniciales de
              cada número (así <Code>SJP0000123456</Code> y <Code>SJP123456</Code> son el mismo
              grupo).
            </p>
          </section>

          <section className="panel-flat space-y-2 p-3">
            <div className="flex items-center gap-2">
              <Lamp tone="blue" size="sm" />
              <Plate>La lista de variantes</Plate>
            </div>
            <p className="text-xs leading-relaxed">
              Se escribe separada por comas y el orden es la prioridad. Usa{" "}
              <Code>(sin sufijo)</Code> (o déjalo vacío) para el caso en que <Code>variant</Code> no
              capture nada. Ejemplo: <Code>-T, (sin sufijo)</Code> pone primero los{" "}
              <Code>-T</Code> y después los normales. Los sufijos que no estén en la lista se
              colocan al final, en orden alfabético.
            </p>
          </section>

          <section className="panel-flat space-y-2 p-3">
            <div className="flex items-center gap-2">
              <Lamp tone="blue" size="sm" />
              <Plate>Ejemplos para un conjunto de PDFs</Plate>
            </div>
            <div className="space-y-2">
              {examples.map((example) => (
                <div
                  key={example.label}
                  className="well px-3 py-2"
                >
                  <div className="mb-1 text-xs font-semibold text-slate-200">{example.label}</div>
                  <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    <span className="text-slate-500">regex:</span> <Code>{example.regex}</Code>
                  </div>
                  <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                    <span className="text-slate-500">variantes:</span>
                    <Code>{example.variants}</Code>
                  </div>
                  <p className="text-[11px] leading-relaxed text-slate-400">{example.result}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="panel-flat space-y-1 overflow-hidden p-0">
            <div className="hazard h-1.5 w-full" aria-hidden="true" />
            <div className="space-y-1 px-3 py-2">
              <div className="flex items-center gap-2">
                <Lamp tone="amber" size="sm" />
                <Plate className="text-amber-300">Consejos</Plate>
              </div>
              <ul className="list-disc space-y-1 pl-5 text-[11px] leading-relaxed text-amber-100/80">
                <li>Prueba siempre con la vista previa antes de unir.</li>
                <li>
                  Si un archivo no debe incluirse, basta con que el patrón no lo capture; aparecerá en
                  la lista amarilla de omitidos.
                </li>
                <li>
                  Escribe la regex tal cual (por ejemplo <Code>\d</Code>); no hace falta doblar
                  barras.
                </li>
              </ul>
            </div>
          </section>
        </div>

        <div className="flex justify-end border-t border-slate-800 px-5 py-3">
          <Key variant="primary" size="sm" onClick={onClose}>
            Entendido
          </Key>
        </div>
      </div>
    </div>
  );
}

export function FolderMergeView() {
  const [config, setConfig] = useState<FolderMergeConfig>(() => loadMergeConfig());
  const [dir, setDir] = useState(config.lastDir);
  const [files, setFiles] = useState<string[]>([]);
  const [outputDir, setOutputDir] = useState(config.lastDir);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const { pattern } = config;

  useEffect(() => {
    saveMergeConfig({ ...config, lastDir: dir });
  }, [config, dir]);

  useEffect(() => {
    if (!dir) return;
    let cancelled = false;
    listPdfs(dir)
      .then((found) => {
        if (!cancelled) {
          setFiles(found);
          setOutputDir(dir);
        }
      })
      .catch(() => {
        if (!cancelled) setFiles([]);
      });
    return () => {
      cancelled = true;
    };
    // Solo al montar: la carpeta inicial guardada.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const plan = useMemo(
    () => planMerge(files, pattern, config.groupOrder),
    [files, pattern, config.groupOrder],
  );

  const regexOk = compilePattern(pattern) !== null;

  const updatePattern = (patch: Partial<MergePattern>) =>
    setConfig((prev) => ({ ...prev, presetId: "custom", pattern: { ...prev.pattern, ...patch } }));

  const applyPreset = (presetId: string) => {
    if (presetId === "custom") {
      setConfig((prev) => ({ ...prev, presetId }));
      return;
    }
    const preset = PRESETS.find((item) => item.id === presetId);
    if (!preset) return;
    setConfig((prev) => ({ ...prev, presetId, pattern: { ...preset.pattern } }));
  };

  async function browseDir() {
    setStatus({ kind: "idle" });
    const selected = await open({ directory: true, multiple: false, title: "Elegir carpeta con PDFs" });
    if (typeof selected !== "string") return;
    setDir(selected);
    setOutputDir(selected);
    try {
      setFiles(await listPdfs(selected));
    } catch (error) {
      setFiles([]);
      setStatus({ kind: "error", message: String(error) });
    }
  }

  async function browseOutput() {
    const selected = await open({ directory: true, multiple: false, title: "Elegir carpeta de salida" });
    if (typeof selected === "string") setOutputDir(selected);
  }

  async function mergeAll() {
    if (!dir) {
      setStatus({ kind: "error", message: "Elige la carpeta con los PDFs." });
      return;
    }
    if (plan.error) {
      setStatus({ kind: "error", message: plan.error });
      return;
    }
    if (plan.matched.length === 0) {
      setStatus({ kind: "error", message: "Ningún PDF coincide con el patrón actual." });
      return;
    }
    setBusy(true);
    setStatus({ kind: "working", message: `Uniendo ${plan.matched.length} PDFs…` });
    try {
      const clean = config.outputName.trim().replace(/\.pdf$/i, "") || "facturas-unidas";
      const fullPath = await uniqueOutputPath(outputDir || dir, `${clean}.pdf`);
      await mergePdfs(plan.matched.map((item) => item.path), fullPath);
      setStatus({
        kind: "ok",
        message: `PDF creado con ${plan.matched.length} archivo(s) en ${plan.groups.length} grupo(s).`,
        output: fullPath,
      });
    } catch (error) {
      setStatus({ kind: "error", message: String(error) });
    } finally {
      setBusy(false);
    }
  }

  const lamp =
    status.kind === "working"
      ? "amber"
      : status.kind === "ok"
        ? "green"
        : status.kind === "error"
          ? "red"
          : "idle";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StationTitle
        icon={<Layers className="h-5 w-5" />}
        name="Unir por carpeta"
        description="Recorre la carpeta y une todo, ordenando las variantes"
        lamp={lamp}
      >
        <Key onClick={() => setShowHelp(true)} title="Cómo funciona y cómo escribir la regex">
          <HelpCircle className="h-3.5 w-3.5" /> Ayuda
        </Key>
      </StationTitle>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        <section className="panel p-4">
          <div className="mb-3 flex items-center gap-2">
            <Lamp tone="blue" size="sm" />
            <Plate>1 · Carpeta con los PDFs</Plate>
          </div>
          <p className="mb-3 text-xs text-slate-400">
            Por ejemplo SJP0000123456.pdf y SJP0000123456-T.pdf (con o sin ceros).
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Key onClick={browseDir}>
              <FolderOpen className="h-3.5 w-3.5" /> Elegir carpeta
            </Key>
            {dir && (
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Readout value={files.length} label="PDFs" />
                <span
                  className="well max-w-full truncate px-2 py-1 font-mono text-[11px] text-slate-300"
                  title={dir}
                >
                  {dir}
                </span>
              </div>
            )}
          </div>
        </section>

        <section className="panel p-4">
          <div className="mb-3 flex items-center gap-2">
            <Lamp tone="blue" size="sm" />
            <Plate>2 · Patrón de agrupación y orden</Plate>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="flex flex-col gap-1">
              <FieldLabel>Patrón predefinido</FieldLabel>
              <select
                value={config.presetId}
                onChange={(event) => applyPreset(event.target.value)}
                className="field text-xs"
              >
                {PRESETS.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label}
                  </option>
                ))}
                <option value="custom">Personalizado (regex)</option>
              </select>
              <span className="text-[10px] text-slate-500">
                {PRESETS.find((preset) => preset.id === config.presetId)?.description ??
                  "Edita la expresión regular y las variantes a tu gusto."}
              </span>
            </div>

            <div className="flex flex-col gap-1">
              <FieldLabel>Orden de los grupos</FieldLabel>
              <select
                value={config.groupOrder}
                onChange={(event) =>
                  setConfig((prev) => ({ ...prev, groupOrder: event.target.value as GroupOrder }))
                }
                className="field text-xs"
              >
                <option value="natural">Por nombre (natural, SJP2 antes que SJP10)</option>
                <option value="folder">Según el orden de la carpeta</option>
              </select>
            </div>

            {config.presetId === "custom" ? (
              <>
                <div className="flex flex-col gap-1 lg:col-span-2">
                  <FieldLabel>
                    Expresión regular (grupo <code className="text-sky-300">base</code> obligatorio;{" "}
                    <code className="text-sky-300">variant</code> opcional)
                  </FieldLabel>
                  <div className="flex items-center gap-2">
                    <input
                      value={pattern.regex}
                      onChange={(event) => updatePattern({ regex: event.target.value })}
                      spellCheck={false}
                      className="field font-mono text-xs"
                    />
                    <Lamp
                      tone={regexOk ? "green" : "red"}
                      size="sm"
                      title={regexOk ? "Expresión válida" : "Expresión no válida"}
                    />
                  </div>
                  {!regexOk && (
                    <span className="text-[10px] text-rose-400">La expresión no es válida.</span>
                  )}
                </div>

                <div className="flex flex-col gap-1 lg:col-span-2">
                  <FieldLabel>
                    Variantes en orden (separadas por coma; usa «(sin sufijo)» o déjalo vacío)
                  </FieldLabel>
                  <input
                    value={formatVariants(pattern.variants)}
                    onChange={(event) =>
                      updatePattern({ variants: parseVariants(event.target.value) })
                    }
                    spellCheck={false}
                    className="field font-mono text-xs"
                  />
                </div>
              </>
            ) : (
              <p className="text-[11px] text-slate-500 lg:col-span-2">
                El preset define el patrón. Elige «Personalizado (regex)» arriba solo si necesitas
                editarlo a mano.
              </p>
            )}
          </div>

          <div className="mt-3 flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={pattern.ignoreCase}
                onChange={(event) => updatePattern({ ignoreCase: event.target.checked })}
                className="h-4 w-4 accent-sky-500"
              />
              Ignorar mayúsculas
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={pattern.ignoreLeadingZeros}
                onChange={(event) => updatePattern({ ignoreLeadingZeros: event.target.checked })}
                className="h-4 w-4 accent-sky-500"
              />
              Ignorar ceros a la izquierda al agrupar
            </label>
          </div>
        </section>

        <section className="panel p-4">
          <div className="mb-3 flex items-center gap-2">
            <Lamp tone="blue" size="sm" />
            <Plate>3 · Salida</Plate>
          </div>
          <p className="mb-3 text-xs text-slate-400">Se genera un único PDF con todo, en este orden.</p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-56">
              <FieldLabel>Nombre del archivo</FieldLabel>
              <input
                value={config.outputName}
                onChange={(event) =>
                  setConfig((prev) => ({ ...prev, outputName: event.target.value }))
                }
                className="field text-sm"
              />
            </div>
            <div className="min-w-0 flex-1">
              <FieldLabel>Carpeta de salida</FieldLabel>
              <div className="flex items-center gap-2">
                <span
                  className="well min-w-0 flex-1 truncate px-2.5 py-1.5 text-xs text-slate-400"
                  title={outputDir || dir}
                >
                  {outputDir || dir || "Igual que la carpeta de origen"}
                </span>
                <Key onClick={browseOutput}>
                  <FolderOpen className="h-3.5 w-3.5" /> Cambiar
                </Key>
              </div>
            </div>
          </div>
        </section>

        {plan.error && (
          <div className="panel-flat overflow-hidden">
            <div className="hazard h-1.5 w-full" aria-hidden="true" />
            <div className="flex items-start gap-2 px-3.5 py-2.5 text-sm text-rose-200">
              <Lamp tone="red" size="sm" className="mt-1" />
              <span>{plan.error}</span>
            </div>
          </div>
        )}

        {files.length > 0 && !plan.error && (
          <section className="panel fadein p-4">
            <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
              <div className="flex items-center gap-2">
                <Lamp tone="blue" size="sm" />
                <h2 className="plate-lg text-slate-100">Vista previa del orden</h2>
              </div>
              <Readout value={plan.matched.length} label="archivos" />
              <Readout value={plan.groups.length} label="grupos" />
              {plan.unmatched.length > 0 && (
                <span className="flex items-center gap-1.5 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-300">
                  <Lamp tone="amber" size="sm" />
                  {plan.unmatched.length} sin coincidencia (se omiten)
                </span>
              )}
            </div>

            <div className="well p-3">
              <ol className="space-y-2">
                {plan.groups.slice(0, MAX_PREVIEW_GROUPS).map((group, index) => (
                  <li
                    key={group.key}
                    className="rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2"
                  >
                    <div className="mb-1 flex items-center gap-2 text-xs">
                      <span className="text-slate-500">{index + 1}.</span>
                      <span className="font-semibold text-slate-200">{group.base}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {group.items.map((item) => (
                        <span
                          key={item.path}
                          title={item.path}
                          className="rounded-full border border-slate-800 bg-slate-900 px-2.5 py-0.5 text-[11px] text-slate-300"
                        >
                          {fileName(item.name)}
                          {item.variant && (
                            <span className="ml-1 text-sky-300">{item.variant}</span>
                          )}
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ol>
              {plan.groups.length > MAX_PREVIEW_GROUPS && (
                <p className="mt-2 text-[11px] text-slate-500">
                  … y {plan.groups.length - MAX_PREVIEW_GROUPS} grupo(s) más.
                </p>
              )}
            </div>

            {plan.unmatched.length > 0 && (
              <div className="panel-flat mt-3 overflow-hidden">
                <div className="hazard h-1.5 w-full" aria-hidden="true" />
                <div className="p-3">
                  <p className="mb-2 flex items-center gap-2 text-[11px] font-semibold text-amber-300">
                    <Lamp tone="amber" size="sm" />
                    Archivos que no coinciden con el patrón (no se incluirán):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {plan.unmatched.map((path) => (
                      <span
                        key={path}
                        title={path}
                        className="rounded-full border border-amber-900/60 bg-amber-950/30 px-2.5 py-0.5 text-[11px] text-amber-200"
                      >
                        {fileName(path)}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      <footer className="panel-flat mt-3 shrink-0 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-h-[20px] items-center gap-2 text-xs">
            <Lamp tone={lamp} size="sm" blink={status.kind === "working"} />
            {status.kind === "working" && <span className="text-slate-400">{status.message}</span>}
            {status.kind === "error" && <span className="text-rose-300">{status.message}</span>}
            {status.kind === "ok" && (
              <>
                <span className="text-emerald-300">{status.message}</span>
                <Key variant="ghost" size="sm" onClick={() => revealItemInDir(status.output)}>
                  Abrir carpeta
                </Key>
                <Key variant="ghost" size="sm" onClick={() => openInViewer(status.output)}>
                  Ver en el visor
                </Key>
              </>
            )}
            {status.kind === "idle" && (
              <span className="text-slate-500">
                {dir
                  ? `${plan.matched.length} archivo(s) listos para unir.`
                  : "Elige una carpeta para empezar."}
              </span>
            )}
          </div>
          <Key variant="primary" onClick={mergeAll} disabled={busy || !dir} className="shrink-0">
            {busy ? "Uniendo…" : "Unir todo"}
          </Key>
        </div>
      </footer>

      {showHelp && <MergeHelpDialog onClose={() => setShowHelp(false)} />}
    </div>
  );
}
