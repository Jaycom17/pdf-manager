import { useEffect, useState } from "react";
import { checkDependencies, type Deps } from "./lib/backend";
import { Sidebar, type ModuleId } from "./components/Sidebar";
import { BuilderView } from "./views/BuilderView";
import { ConvertView } from "./views/ConvertView";
import { ExcelMergeView } from "./views/ExcelMergeView";
import { ExcelFilterView } from "./views/ExcelFilterView";
import { NuevaEpsView } from "./views/NuevaEpsView";
import { OcrPdfView } from "./views/OcrPdfView";

export default function App() {
  const [active, setActive] = useState<ModuleId>("merge");
  const [deps, setDeps] = useState<Deps | null>(null);

  useEffect(() => {
    checkDependencies()
      .then(setDeps)
      .catch(() => setDeps(null));
  }, []);

  return (
    <div className="flex h-full">
      <Sidebar active={active} onChange={setActive} deps={deps} />

      <main className="min-w-0 flex-1 overflow-hidden">
        {active === "merge" && <BuilderView key="merge" mode="merge" />}
        {active === "split" && <BuilderView key="split" mode="split" />}
        {active === "convert" && <ConvertView deps={deps} />}
        {active === "ocr-pdf" && <OcrPdfView />}
        {active === "xlsx-merge" && <ExcelMergeView />}
        {active === "xlsx-filter" && <ExcelFilterView />}
        {active === "nueva-eps" && <NuevaEpsView />}
      </main>
    </div>
  );
}
