import type { ReactNode } from "react";

/** Bloque del inspector: rótulo grabado, contenido y una acción opcional. */
export function InspectorSection({
  title,
  action,
  children,
  className = "",
}: {
  title: string;
  action?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section className={className}>
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <h3 className="plate text-[10px] text-slate-500">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}
