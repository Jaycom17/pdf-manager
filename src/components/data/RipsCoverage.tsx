/** Cobertura de una factura: aplicados / total, con los que no tienen ID RIPS. */
export function RipsCoverage({
  applied,
  total,
  missing,
  className = "",
}: {
  applied: number;
  total: number;
  missing: number;
  className?: string;
}) {
  const safeTotal = Math.max(0, total);
  const safeApplied = Math.max(0, Math.min(applied, safeTotal));
  const ratio = safeTotal > 0 ? safeApplied / safeTotal : 0;
  return (
    <div className={className}>
      <div className="flex items-center gap-2">
        <div
          className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-800"
          role="progressbar"
          aria-valuenow={safeApplied}
          aria-valuemin={0}
          aria-valuemax={safeTotal || 1}
        >
          <div
            className="h-full rounded-full transition-[width] duration-300"
            style={{
              width: `${Math.round(ratio * 100)}%`,
              background:
                ratio >= 1 ? "#43c47a" : ratio <= 0 ? "#e5484d" : "linear-gradient(90deg,#dcb13a,#43c47a)",
            }}
          />
        </div>
        <span className="font-condensed text-[12px] font-bold text-slate-200">
          {safeApplied}/{safeTotal}
        </span>
      </div>
      {missing > 0 && (
        <div className="mt-0.5 text-[10px] text-rose-300">{missing} sin ID RIPS</div>
      )}
    </div>
  );
}
