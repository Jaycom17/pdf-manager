import { Component, type ErrorInfo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Key, Lamp } from "./panel";

type Props = { children: ReactNode; onReset?: () => void };
type State = { error: Error | null };

/** Evita que un fallo de una estación deje toda la app en blanco. */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Sin telemetría: el detalle queda disponible para copiar desde la UI.
    console.error("Error de estación", error, info.componentStack);
  }

  private reset = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="flex h-full min-h-0 items-center justify-center p-6">
        <div className="panel w-full max-w-xl overflow-hidden">
          <div className="hazard h-1.5 w-full" aria-hidden="true" />
          <div className="p-5">
            <div className="mb-2 flex items-center gap-2.5">
              <Lamp tone="red" size="md" />
              <h2 className="plate-lg text-sm text-slate-100">La estación se detuvo</h2>
            </div>
            <p className="text-xs leading-relaxed text-slate-400">
              Ocurrió un error inesperado en esta pantalla. Los demás módulos siguen
              disponibles; puedes reintentar o cambiar de estación desde el riel.
            </p>
            <pre className="mt-3 max-h-40 overflow-auto rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 text-[10px] leading-relaxed text-rose-200">
              {this.state.error.message}
            </pre>
            <div className="mt-4 flex justify-end gap-2">
              <Key size="sm" onClick={this.reset}>
                Reintentar
              </Key>
            </div>
          </div>
          <div className="flex items-center gap-2 border-t border-slate-800 px-5 py-2.5 text-[10px] text-slate-500">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
            Si se repite, copia el mensaje y repórtalo.
          </div>
        </div>
      </div>
    );
  }
}
