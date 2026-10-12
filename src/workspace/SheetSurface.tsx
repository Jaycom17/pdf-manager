import { useEffect, useRef } from "react";
import { CommandType, type IWorkbookData } from "@univerjs/core";
import { readFile } from "../lib/backend";
import { fileName, uid } from "../lib/pdf";
import { xlsxToSnapshot } from "../lib/univer/xlsx-snapshot";
import { createSheetApp } from "../lib/univer/setup";

export type SheetController = {
  saveSnapshot: () => IWorkbookData;
  /** Cierra la edición de la celda activa (si la hay) para que se confirme el valor. */
  commitEdits: () => Promise<void>;
};

type SheetSurfaceProps = {
  path: string;
  active: boolean;
  onDirty: () => void;
  onError: (message: string) => void;
  onController: (controller: SheetController | null) => void;
};

export function SheetSurface({ path, active, onDirty, onError, onController }: SheetSurfaceProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<{ dispose: () => void } | null>(null);

  const dirtyRef = useRef(onDirty);
  const errorRef = useRef(onError);
  const controllerRef = useRef(onController);
  dirtyRef.current = onDirty;
  errorRef.current = onError;
  controllerRef.current = onController;

  // Univer mide su contenedor al crearse: solo se inicializa cuando la pestaña ya es
  // visible y el contenedor tiene tamaño real (si no, quedaría un lienzo 0×0 en negro).
  // Es tolerante a React.StrictMode: si no hay una instancia viva, la crea.
  useEffect(() => {
    if (!active || instanceRef.current) return;
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let raf = 0;

    const build = async () => {
      try {
        const bytes = await readFile(path);
        if (cancelled) return;
        const { univer, univerAPI } = createSheetApp(host);
        instanceRef.current = univer;
        const snapshot = await xlsxToSnapshot(bytes, fileName(path), `wb-${uid()}`);
        if (cancelled) {
          try {
            univer.dispose();
          } catch {
            // ya liberado
          }
          if (instanceRef.current === univer) instanceRef.current = null;
          return;
        }
        const workbook = univerAPI.createWorkbook(snapshot);
        workbook.onCommandExecuted((command) => {
          const type = (command as { type?: CommandType } | undefined)?.type;
          if (type === CommandType.MUTATION) dirtyRef.current();
        });
        controllerRef.current({
          saveSnapshot: () => workbook.save(),
          commitEdits: async () => {
            const facade = workbook as unknown as {
              isCellEditing?: () => boolean;
              endEditingAsync?: (save?: boolean) => Promise<boolean>;
            };
            if (facade.isCellEditing?.()) {
              await facade.endEditingAsync?.(true);
              // Deja que la mutación de la celda se aplique antes de leer el snapshot.
              await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
            }
          },
        });
        window.requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
        window.setTimeout(() => window.dispatchEvent(new Event("resize")), 120);
      } catch (error) {
        if (instanceRef.current) {
          try {
            instanceRef.current.dispose();
          } catch {
            // ya liberado
          }
          instanceRef.current = null;
        }
        if (!cancelled) errorRef.current(String(error));
      }
    };

    const ensureSized = () => {
      if (cancelled) return;
      if (host.clientWidth < 8 || host.clientHeight < 8) {
        raf = window.requestAnimationFrame(ensureSized);
        return;
      }
      void build();
    };

    ensureSized();
    return () => {
      cancelled = true;
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [active, path]);

  // Al volver a una pestaña, se fuerza a Univer a recalcular el tamaño.
  useEffect(() => {
    if (!active || !instanceRef.current) return;
    const frame = window.requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
    return () => window.cancelAnimationFrame(frame);
  }, [active]);

  // Si el contenedor cambia de tamaño, avisa a Univer para que redibuje.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let lastW = 0;
    let lastH = 0;
    const observer = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (!box) return;
      if (Math.abs(box.width - lastW) < 1 && Math.abs(box.height - lastH) < 1) return;
      lastW = box.width;
      lastH = box.height;
      window.dispatchEvent(new Event("resize"));
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // Se libera la instancia solo al cerrar la pestaña (no al cambiar de pestaña).
  useEffect(
    () => () => {
      controllerRef.current(null);
      try {
        instanceRef.current?.dispose();
      } catch {
        // La instancia ya se había liberado.
      }
      instanceRef.current = null;
    },
    [],
  );

  return <div ref={hostRef} className="workspace-sheet" aria-hidden={!active} />;
}
