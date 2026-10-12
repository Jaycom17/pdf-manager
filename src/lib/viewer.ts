type ViewerHandler = (paths: string[]) => void;

let handler: ViewerHandler | null = null;

/** Registra el abridor del visor (lo hace App). */
export function setViewerHandler(next: ViewerHandler | null): void {
  handler = next;
}

/** Abre uno o varios documentos en el visor a pantalla completa. */
export function openInViewer(target: string | string[]): void {
  if (!handler) return;
  handler(Array.isArray(target) ? target : [target]);
}
