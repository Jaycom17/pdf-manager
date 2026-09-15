import type { ComponentType, ReactNode } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCopy,
  Combine,
  FileOutput,
  FileSearch,
  Layers,
  ScanText,
  Scissors,
} from "lucide-react";
import { Logo } from "./Logo";
import type { Deps } from "../lib/backend";

export type ModuleId =
  | "merge"
  | "split"
  | "convert"
  | "ocr-pdf"
  | "xlsx-merge"
  | "xlsx-filter"
  | "nueva-eps";

interface ModuleDef {
  id: ModuleId;
  label: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
}

const SECTIONS: { label: string; modules: ModuleDef[] }[] = [
  {
    label: "PDF",
    modules: [
      {
        id: "merge",
        label: "Unir",
        description: "Combina páginas de varios PDFs en el orden que quieras",
        icon: Layers,
      },
      {
        id: "split",
        label: "Separar",
        description: "Extrae páginas concretas a un documento nuevo",
        icon: Scissors,
      },
      {
        id: "convert",
        label: "Convertir",
        description: "Imágenes, Office y texto a PDF",
        icon: FileOutput,
      },
      {
        id: "ocr-pdf",
        label: "OCR a texto",
        description: "Convierte las partes escaneadas en texto buscable",
        icon: ScanText,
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
        label: "Filtros + Portapapeles",
        description: "Genera botones por valor y copia datos al instante",
        icon: ClipboardCopy,
      },
    ],
  },
  {
    label: "Nueva EPS",
    modules: [
      {
        id: "nueva-eps",
        label: "Devoluciones",
        description: "Extrae autorizaciones (POS) y genera respuestas y plantilla de cargue",
        icon: FileSearch,
      },
    ],
  },
];

export const MODULES: ModuleDef[] = SECTIONS.flatMap((section) => section.modules);

export function moduleById(id: ModuleId): ModuleDef {
  return MODULES.find((module) => module.id === id) ?? MODULES[0];
}

interface SidebarProps {
  active: ModuleId;
  onChange: (id: ModuleId) => void;
  deps: Deps | null;
}

function DependencyStatus({ deps }: { deps: Deps | null }): ReactNode {
  if (deps === null) {
    return <span className="text-slate-500">Detectando dependencias…</span>;
  }
  if (deps.libreoffice) {
    return (
      <span className="flex items-center gap-1.5 text-emerald-300">
        <CheckCircle2 className="h-3.5 w-3.5" /> LibreOffice listo
      </span>
    );
  }
  return (
    <span
      className="flex items-center gap-1.5 text-amber-300"
      title="Sin LibreOffice: Office se convierte con el motor interno o Microsoft Office"
    >
      <AlertTriangle className="h-3.5 w-3.5" /> Sin LibreOffice
    </span>
  );
}

export function Sidebar({ active, onChange, deps }: SidebarProps) {
  return (
    <aside className="flex w-64 shrink-0 flex-col gap-4 bg-gradient-to-b from-slate-950 to-slate-900 p-4">
      <div className="flex items-center gap-3 border-b border-white/10 px-2 pb-3.5">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 shadow-lg shadow-sky-900/40">
          <Logo className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <div className="truncate text-sm font-bold text-white">Office Manager</div>
          <div className="truncate text-[11px] text-slate-400">PDF y Excel, en local</div>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto">
        {SECTIONS.map((section) => (
          <div key={section.label} className="flex flex-col gap-1">
            <div className="px-2.5 pb-1 pt-3 text-[10px] font-bold uppercase tracking-widest text-slate-500">
              {section.label}
            </div>
            {section.modules.map((module) => {
              const Icon = module.icon;
              const isActive = active === module.id;
              return (
                <button
                  key={module.id}
                  onClick={() => onChange(module.id)}
                  title={module.description}
                  className={[
                    "flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition",
                    isActive
                      ? "bg-sky-500/20 text-white ring-1 ring-inset ring-sky-400/40"
                      : "text-slate-400 hover:bg-white/5 hover:text-white",
                  ].join(" ")}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{module.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="flex flex-col gap-1 border-t border-white/10 px-2 pt-3 text-[11px]">
        <DependencyStatus deps={deps} />
        <span className="text-slate-600">Versión 0.1.0</span>
      </div>
    </aside>
  );
}
