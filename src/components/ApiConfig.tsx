import { useState } from "react";
import { Eye, EyeOff, Link2, RotateCcw } from "lucide-react";
import {
  DEFAULT_BASE_URL,
  DEFAULT_TOKEN,
  type ApiConfig as ApiConfigValue,
} from "../lib/facturacion";
import { FieldLabel, Key, Lamp } from "./panel";

type ApiConfigProps = {
  value: ApiConfigValue;
  onChange: (value: ApiConfigValue) => void;
  description?: string;
};

export function ApiConfig({ value, onChange, description }: ApiConfigProps) {
  const [showToken, setShowToken] = useState(false);

  return (
    <section className="panel-flat p-4">
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 className="plate flex items-center gap-1.5 text-slate-200">
            <Link2 className="h-3.5 w-3.5 text-sky-400" /> Conexión con la API
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            {description ??
              "Servidor interno del tablero de facturación. El token se guarda en este equipo."}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Lamp tone={value.token ? "green" : "amber"} size="sm" />
          <Key
            variant="ghost"
            size="sm"
            onClick={() => onChange({ baseUrl: DEFAULT_BASE_URL, token: DEFAULT_TOKEN })}
            title="Restaurar valores por defecto"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Restaurar
          </Key>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col">
          <FieldLabel>URL del servidor</FieldLabel>
          <input
            value={value.baseUrl}
            onChange={(e) => onChange({ ...value, baseUrl: e.target.value })}
            placeholder={DEFAULT_BASE_URL}
            spellCheck={false}
            className="field"
          />
        </label>

        <label className="flex flex-col">
          <FieldLabel>Bearer token</FieldLabel>
          <div className="relative">
            <input
              type={showToken ? "text" : "password"}
              value={value.token}
              onChange={(e) => onChange({ ...value, token: e.target.value })}
              placeholder="eyJhbGciOi…"
              spellCheck={false}
              className="field field--icon-right"
            />
            <button
              type="button"
              onClick={() => setShowToken((prev) => !prev)}
              title={showToken ? "Ocultar token" : "Mostrar token"}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 transition hover:text-slate-100"
            >
              {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
        </label>
      </div>
    </section>
  );
}
