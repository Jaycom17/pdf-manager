import { useEffect, useRef, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";

const EXCEL_EXTENSIONS = ["xlsx", "xls", "xlsm", "xlsb", "ods"];

export function isExcelPath(path: string): boolean {
  const lower = path.toLowerCase();
  return EXCEL_EXTENSIONS.some((ext) => lower.endsWith(`.${ext}`));
}

function resolveZone(x: number, y: number): string | null {
  const element = document.elementFromPoint(x, y);
  const zone = element?.closest("[data-drop-zone]");
  return zone?.getAttribute("data-drop-zone") ?? null;
}

export function useExcelFileDrop(
  onDrop: (paths: string[], zone: string | null) => void,
  accept: (path: string) => boolean = isExcelPath,
): { isDragging: boolean; activeZone: string | null } {
  const callback = useRef(onDrop);
  callback.current = onDrop;
  const [isDragging, setIsDragging] = useState(false);
  const [activeZone, setActiveZone] = useState<string | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;

    const toCss = (position: { x: number; y: number }) => ({
      x: position.x / window.devicePixelRatio,
      y: position.y / window.devicePixelRatio,
    });

    getCurrentWebview()
      .onDragDropEvent((event) => {
        const payload = event.payload;
        if (payload.type === "enter" || payload.type === "over") {
          const point = toCss(payload.position);
          setIsDragging(true);
          setActiveZone(resolveZone(point.x, point.y));
        } else if (payload.type === "leave") {
          setIsDragging(false);
          setActiveZone(null);
        } else if (payload.type === "drop") {
          const point = toCss(payload.position);
          const zone = resolveZone(point.x, point.y);
          setIsDragging(false);
          setActiveZone(null);
          const paths = payload.paths.filter(accept);
          if (paths.length > 0) {
            callback.current(paths, zone);
          }
        }
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => undefined);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  return { isDragging, activeZone };
}
