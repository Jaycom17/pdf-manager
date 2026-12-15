import { useEffect, useMemo, useState, type ComponentType } from "react";
import {
  ChevronsLeft,
  ChevronsRight,
  ClipboardCheck,
  ClipboardCopy,
  Combine,
  Download,
  FileInput,
  FileOutput,
  FileDown,
  FilePenLine,
  FileCheck2,
  FileSearch,
  FileSpreadsheet,
  FileStack,
  FolderDown,
  FolderOpen,
  Layers,
  LayoutGrid,
  Regex,
  ScanText,
  Scissors,
  Search,
  SquareTerminal,
  Upload,
} from "lucide-react";
import { Logo } from "./Logo";
import { Lamp } from "./panel";
import type { Deps } from "../lib/backend";

export type ModuleId =
  | "merge"
  | "merge-folder"
  | "split"
  | "convert"
  | "ocr-pdf"
  | "extraer-datos"
  | "xlsx-merge"
  | "xlsx-filter"
  | "nueva-eps"
  | "adres"
  | "extraer-ingreso"
  | "descargar-soportes"
  | "traer-soportes"
  | "consultar-factura"
  | "id-rips"
  | "renombrar-objeciones"
  | "separar-objeciones"
  | "recepcion-devoluciones"
  | "cargue-recepcion"
  | "cargue-tramites"
  | "snippets";

export interface ModuleDef {
  id: ModuleId;
  label: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
}

interface Bay {
  label: string;
  modules: ModuleDef[];
}

const SECTIONS: Bay[] = [
  {
    label: "PDF",
    modules: [
      {
        id: "merge",
        label: "Unir PDFs",
        description: "Combina páginas de varios PDFs en el orden que quieras",
        icon: Layers,
      },
      {
        id: "merge-folder",
        label: "Unir una carpeta",
        description: "Une todos los PDFs de una carpeta ordenando sus variantes",
        icon: FolderOpen,
      },
      {
        id: "split",
        label: "Separar páginas",
        description: "Extrae páginas concretas a un documento nuevo",
        icon: Scissors,
      },
      {
        id: "convert",
        label: "Convertir a PDF",
        description: "Imágenes, Office y texto a PDF",
        icon: FileOutput,
      },
      {
        id: "ocr-pdf",
        label: "OCR (texto buscable)",
        description: "Convierte las partes escaneadas en texto buscable",
        icon: ScanText,
      },
      {
        id: "extraer-datos",
        label: "Extraer datos (regex)",
        description: "Saca datos de PDFs con patrones y expórtalos a Excel",
        icon: Regex,
      },
    ],
  },
  {
    label: "Excel",
    modules: [
      {
        id: "xlsx-merge",
        label: "Unir Excel",
        description: "Combina varios archivos sobre una plantilla de salida",
        icon: Combine,
      },
      {
        id: "xlsx-filter",
        label: "Filtros y portapapeles",
        description: "Botones por valor y copiado automático entre aplicaciones",
        icon: ClipboardCopy,
      },
    ],
  },
  {
    label: "Devoluciones",
    modules: [
      {
        id: "nueva-eps",
        label: "Nueva EPS",
        description: "Genera respuestas, plantilla de cargue y avisos",
        icon: FileSearch,
      },
      {
        id: "adres",
        label: "ADRES",
        description: "Filtra las filas de cada factura y exporta un PDF por factura",
        icon: FileDown,
      },
      {
        id: "renombrar-objeciones",
        label: "Renombrar objeciones",
        description: "Detecta el trámite de objeción y lo renombra a factura-T",
        icon: FilePenLine,
      },
      {
        id: "separar-objeciones",
        label: "Separar objeciones",
        description: "Detecta trámites y recepciones, verifica faltantes y separa",
        icon: FileStack,
      },
      {
        id: "recepcion-devoluciones",
        label: "Recepción devoluciones",
        description: "Ordena por fecha, controla vencimientos y exporta a trámite",
        icon: ClipboardCheck,
      },
    ],
  },
  {
    label: "Dinámica Gerencial",
    modules: [
      {
        id: "cargue-recepcion",
        label: "Cargue recepción",
        description: "Arma el archivo OBJECIONES desde el Excel de glosas",
        icon: Upload,
      },
      {
        id: "cargue-tramites",
        label: "Cargue trámites",
        description: "Arma el archivo TRAMITES de DE1601/DE4401 desde el Excel de glosas",
        icon: FileCheck2,
      },
    ],
  },
  {
    label: "Facturación",
    modules: [
      {
        id: "extraer-ingreso",
        label: "Extraer ingreso",
        description: "Consulta en la API el número de ingreso de cada factura",
        icon: FileInput,
      },
      {
        id: "descargar-soportes",
        label: "Descargar soportes",
        description: "Sube el Excel de glosas y baja los PDFs de cada factura",
        icon: Download,
      },
      {
        id: "traer-soportes",
        label: "Traer soportes",
        description: "Copia los PDFs a temporal, revísalos y guarda solo lo que elijas",
        icon: FolderDown,
      },
      {
        id: "consultar-factura",
        label: "Consultar factura",
        description: "Trae la factura desde Vulcano y los soportes desde Venus",
        icon: FileSearch,
      },
      {
        id: "id-rips",
        label: "ID-RIPS",
        description: "Consulta el ID-RIPS masivo y detecta facturas completas",
        icon: FileSpreadsheet,
      },
    ],
  },
  {
    label: "Herramientas",
    modules: [
      {
        id: "snippets",
        label: "Snippets",
        description: "Guarda y reutiliza tus scripts de PowerShell",
        icon: SquareTerminal,
      },
    ],
  },
];

export const MODULES: ModuleDef[] = SECTIONS.flatMap((section) => section.modules);

export function moduleById(id: ModuleId): ModuleDef {
  return MODULES.find((module) => module.id === id) ?? MODULES[0];
}

interface StationRailProps {
  active: ModuleId;
  onChange: (id: ModuleId) => void;
  onOpenDocuments: () => void;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function DependencyStatus({ deps }: { deps: Deps | null }) {
  if (deps === null) {
    return (
      <span className="flex items-center gap-2 text-slate-500">
        <Lamp tone="idle" size="sm" blink /> <span className="plate text-slate-500">Detectando…</span>
      </span>
    );
  }
  if (deps.libreoffice) {
    return (
      <span className="flex items-center gap-2" title="Conversión de Office con máxima fidelidad">
        <Lamp tone="green" size="sm" />
        <span className="plate text-slate-400">LibreOffice listo</span>
      </span>
    );
  }
  return (
    <span
      className="flex items-center gap-2"
      title="Sin LibreOffice: Office se convierte con el motor interno o Microsoft Office"
    >
      <Lamp tone="amber" size="sm" />
      <span className="plate text-slate-400">Sin LibreOffice</span>
    </span>
  );
}

const COLLAPSED_KEY = "rail.collapsed.v1";

export function StationRail({ active, onChange, onOpenDocuments }: StationRailProps) {
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const term = normalize(query.trim());

  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch {
      // Sin persistencia disponible; no es crítico.
    }
  }, [collapsed]);

  const sections = useMemo(() => {
    if (!term) return SECTIONS;
    return SECTIONS.map((section) => ({
      ...section,
      modules: section.modules.filter(
        (module) => normalize(module.label).includes(term) || normalize(module.description).includes(term),
      ),
    })).filter((section) => section.modules.length > 0);
  }, [term]);

  const total = sections.reduce((sum, section) => sum + section.modules.length, 0);

  return (
    <aside
      className={[
        "hidden shrink-0 flex-col border-r border-black/60 bg-gradient-to-b from-slate-950 to-slate-975 transition-[width] duration-200 md:flex",
        collapsed ? "w-14" : "w-60",
      ].join(" ")}
    >
      <div
        className={[
          "flex items-center border-b border-white/5 py-3.5",
          collapsed ? "flex-col gap-2 px-1.5" : "gap-3 px-3.5",
        ].join(" ")}
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-700/60 bg-gradient-to-b from-slate-800 to-slate-900 shadow-inner">
          <Logo className="h-5 w-5" />
        </span>
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <div className="plate-lg truncate text-sm text-slate-100">Office Manager</div>
            <div className="truncate text-[11px] text-slate-500">PDF y Excel, en local</div>
          </div>
        )}
        <button
          onClick={() => setCollapsed((value) => !value)}
          title={collapsed ? "Expandir menú" : "Contraer menú"}
          aria-label={collapsed ? "Expandir menú" : "Contraer menú"}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-700 text-slate-400 transition hover:border-sky-600 hover:text-sky-300"
        >
          {collapsed ? <ChevronsRight className="h-4 w-4" /> : <ChevronsLeft className="h-4 w-4" />}
        </button>
      </div>

      {!collapsed && (
        <div className="px-3 pt-3">
          <label className="relative block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar tarea…"
              className="field field--icon-left text-xs"
              aria-label="Buscar tarea"
            />
          </label>
        </div>
      )}

      <nav
        className={[
          "flex flex-1 flex-col gap-4 overflow-y-auto py-3",
          collapsed ? "items-center px-1.5" : "px-3",
        ].join(" ")}
      >
        {sections.map((section) => (
          <div
            key={section.label}
            className={["flex w-full flex-col gap-1", collapsed ? "items-center" : ""].join(" ")}
          >
            {!collapsed && (
              <div className="plate px-1.5 pb-1 text-[10px] text-slate-500">{section.label}</div>
            )}
            {section.modules.map((module) => {
              const Icon = module.icon;
              const isActive = active === module.id;
              return (
                <button
                  key={module.id}
                  onClick={() => onChange(module.id)}
                  title={collapsed ? module.label : module.description}
                  aria-current={isActive ? "page" : undefined}
                  className={[
                    "group relative flex w-full items-center rounded-lg border transition",
                    collapsed ? "justify-center px-0 py-2" : "gap-2.5 px-2.5 py-2 text-left",
                    isActive
                      ? "border-slate-600 bg-gradient-to-b from-slate-800 to-slate-900 text-slate-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.07)]"
                      : "border-transparent text-slate-400 hover:border-slate-800 hover:bg-white/[0.03] hover:text-slate-100",
                  ].join(" ")}
                >
                  {collapsed ? (
                    <Icon className={["h-4 w-4 shrink-0", isActive ? "text-sky-400" : "text-slate-500 group-hover:text-slate-300"].join(" ")} />
                  ) : (
                    <>
                      <Lamp tone={isActive ? "amber" : "idle"} size="sm" />
                      <Icon className={["h-4 w-4 shrink-0", isActive ? "text-sky-400" : "text-slate-500 group-hover:text-slate-300"].join(" ")} />
                      <span className="truncate text-[13px] font-medium">{module.label}</span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        ))}
        {total === 0 && !collapsed && (
          <p className="px-1.5 py-6 text-center text-xs text-slate-500">
            Ninguna tarea coincide con «{query}».
          </p>
        )}
      </nav>

      <div className="border-t border-white/5 p-3">
        <button
          onClick={onOpenDocuments}
          title="Abrir Excel y PDF a pantalla completa"
          className={[
            "flex w-full items-center rounded-lg border border-slate-700 bg-gradient-to-b from-slate-800 to-slate-900 text-slate-200 transition hover:border-sky-600 hover:text-white",
            collapsed ? "justify-center px-0 py-2" : "gap-2.5 px-2.5 py-2 text-left",
          ].join(" ")}
        >
          <LayoutGrid className="h-4 w-4 shrink-0 text-sky-400" />
          {!collapsed && (
            <span className="min-w-0">
              <span className="plate block text-[10px] text-slate-500">Abrir</span>
              <span className="truncate text-[13px] font-medium">Documentos</span>
            </span>
          )}
        </button>
      </div>
    </aside>
  );
}

export function StationBar({ active, onChange }: Pick<StationRailProps, "active" | "onChange">) {
  return (
    <div className="flex gap-1.5 overflow-x-auto border-b border-black/60 bg-slate-950 px-3 py-2 md:hidden">
      {MODULES.map((module) => {
        const Icon = module.icon;
        const isActive = active === module.id;
        return (
          <button
            key={module.id}
            onClick={() => onChange(module.id)}
            title={module.description}
            aria-current={isActive ? "page" : undefined}
            className={[
              "flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition",
              isActive
                ? "border-slate-600 bg-gradient-to-b from-slate-800 to-slate-900 text-slate-50"
                : "border-transparent text-slate-400",
            ].join(" ")}
          >
            <Lamp tone={isActive ? "amber" : "idle"} size="sm" />
            <Icon className={["h-3.5 w-3.5", isActive ? "text-sky-400" : "text-slate-500"].join(" ")} />
            <span className="whitespace-nowrap">{module.label}</span>
          </button>
        );
      })}
    </div>
  );
}
