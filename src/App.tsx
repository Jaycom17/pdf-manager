import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { LayoutGrid } from "lucide-react";
import { checkDependencies, type Deps } from "./lib/backend";
import { setViewerHandler } from "./lib/viewer";
import { DependencyStatus, StationBar, StationRail, moduleById, type ModuleId } from "./components/StationRail";
import { Key, Lamp, Toast } from "./components/panel";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { BuilderView } from "./views/BuilderView";
import { FolderMergeView } from "./views/FolderMergeView";
import { ConvertView } from "./views/ConvertView";
import { ExcelMergeView } from "./views/ExcelMergeView";
import { ExcelFilterView } from "./views/ExcelFilterView";
import { NuevaEpsView } from "./views/NuevaEpsView";
import { AdresView } from "./views/AdresView";
import { OcrPdfView } from "./views/OcrPdfView";
import { ExtractDataView } from "./views/ExtractDataView";
import { ExtraerIngresoView } from "./views/ExtraerIngresoView";
import { DescargarSoportesView } from "./views/DescargarSoportesView";
import { TraerSoportesView } from "./views/TraerSoportesView";
import { ConsultarFacturaView } from "./views/ConsultarFacturaView";
import { IdRipsView } from "./views/IdRipsView";
import { SepararObjecionesView } from "./views/SepararObjecionesView";
import { RenombrarObjecionesView } from "./views/RenombrarObjecionesView";
import { RecepcionDevolucionesView } from "./views/RecepcionDevolucionesView";
import { CargueRecepcionView } from "./views/CargueRecepcionView";
import { CargueTramitesView } from "./views/CargueTramitesView";
import { SnippetsView } from "./views/SnippetsView";
import type { ViewerRequest } from "./workspace/DocumentWorkspace";

const DocumentWorkspace = lazy(() =>
  import("./workspace/DocumentWorkspace").then((module) => ({ default: module.DocumentWorkspace })),
);

export default function App() {
  const [active, setActive] = useState<ModuleId>("merge");
  const [deps, setDeps] = useState<Deps | null>(null);
  const [showWorkspace, setShowWorkspace] = useState(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [viewerRequest, setViewerRequest] = useState<ViewerRequest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    checkDependencies()
      .then(setDeps)
      .catch(() => setDeps(null));
  }, []);

  const openDocuments = useCallback((paths: string[] = []) => {
    setViewerRequest({ paths, nonce: Date.now() });
    setWorkspaceReady(true);
    setShowWorkspace(true);
  }, []);

  useEffect(() => {
    setViewerHandler((paths) => openDocuments(paths));
    return () => setViewerHandler(null);
  }, [openDocuments]);

  const activeModule = useMemo(() => moduleById(active), [active]);
  const Icon = activeModule.icon;

  return (
    <div className="relative flex h-full bg-slate-975">
      <div
        className={
          showWorkspace
            ? "pointer-events-none invisible absolute inset-0 flex min-w-0"
            : "flex min-w-0 flex-1"
        }
      >
        <StationRail active={active} onChange={setActive} onOpenDocuments={() => openDocuments([])} />

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="fascia relative flex h-14 shrink-0 items-center gap-3 px-5">
            <span className="screw absolute left-1.5 top-1.5" aria-hidden="true" />
            <span className="screw absolute right-1.5 top-1.5" aria-hidden="true" />
            <span className="screw absolute bottom-1.5 left-1.5" aria-hidden="true" />
            <span className="screw absolute bottom-1.5 right-1.5" aria-hidden="true" />

            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-slate-700 bg-slate-900/80">
              <Icon className="h-4 w-4 text-sky-400" />
            </span>
            <h1 className="plate-lg truncate text-sm text-slate-100">{activeModule.label}</h1>
            <span className="hidden min-w-0 truncate border-l border-white/10 pl-3 text-xs text-slate-500 lg:block">
              {activeModule.description}
            </span>

            <div className="ml-auto flex shrink-0 items-center gap-4 pr-1.5">
              <Key size="sm" onClick={() => openDocuments([])} title="Abrir Excel y PDF a pantalla completa">
                <LayoutGrid className="h-3.5 w-3.5" /> Documentos
              </Key>
              <DependencyStatus deps={deps} />
              <Lamp tone="green" size="sm" title="Funciona sin conexión: tus archivos no salen del equipo" />
            </div>
          </header>

          <StationBar active={active} onChange={setActive} />

          <main className="min-h-0 flex-1 overflow-hidden p-3">
            <ErrorBoundary key={active}>
            {active === "merge" && <BuilderView key="merge" mode="merge" />}
            {active === "merge-folder" && <FolderMergeView />}
            {active === "split" && <BuilderView key="split" mode="split" />}
            {active === "convert" && <ConvertView deps={deps} />}
            {active === "ocr-pdf" && <OcrPdfView />}
            {active === "extraer-datos" && <ExtractDataView />}
            {active === "xlsx-merge" && <ExcelMergeView />}
            {active === "xlsx-filter" && <ExcelFilterView />}
            {active === "nueva-eps" && <NuevaEpsView />}
            {active === "adres" && <AdresView />}
            {active === "extraer-ingreso" && <ExtraerIngresoView />}
            {active === "descargar-soportes" && <DescargarSoportesView />}
            {active === "traer-soportes" && <TraerSoportesView />}
            {active === "consultar-factura" && <ConsultarFacturaView />}
            {active === "id-rips" && <IdRipsView />}
            {active === "renombrar-objeciones" && <RenombrarObjecionesView />}
            {active === "separar-objeciones" && <SepararObjecionesView />}
            {active === "recepcion-devoluciones" && <RecepcionDevolucionesView />}
            {active === "cargue-recepcion" && <CargueRecepcionView />}
            {active === "cargue-tramites" && <CargueTramitesView />}
            {active === "snippets" && <SnippetsView />}
            </ErrorBoundary>
          </main>
        </div>
      </div>

      {workspaceReady && (
        <div
          className={
            showWorkspace ? "absolute inset-0 flex min-w-0" : "pointer-events-none invisible absolute inset-0 flex min-w-0"
          }
        >
          <Suspense
            fallback={
              <div className="flex h-full w-full flex-col items-center justify-center gap-3 text-slate-400">
                <Lamp tone="amber" size="lg" blink />
                <span className="plate">Cargando visor de documentos…</span>
              </div>
            }
          >
            <DocumentWorkspace
              request={viewerRequest}
              visible={showWorkspace}
              onClose={() => setShowWorkspace(false)}
              onNotice={setNotice}
            />
          </Suspense>
        </div>
      )}

      {notice && <Toast tone="amber" message={notice} onClose={() => setNotice(null)} />}
    </div>
  );
}
