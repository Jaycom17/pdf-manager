type DataTableProps = {
  headers: string[];
  rows: string[][];
  rowIndices?: number[];
  emptyText?: string;
  highlightColumn?: number;
  highlightValue?: string | null;
  selectedRow?: number | null;
  onRowClick?: (index: number) => void;
};

export function DataTable({
  headers,
  rows,
  rowIndices,
  emptyText = "Sin datos",
  highlightColumn,
  highlightValue,
  selectedRow,
  onRowClick,
}: DataTableProps) {
  if (headers.length === 0) {
    return <div className="text-sm text-slate-400">{emptyText}</div>;
  }

  return (
    <div className="max-h-[480px] overflow-auto rounded-xl border border-slate-800">
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            {headers.map((header, index) => (
              <th
                key={index}
                className={[
                  "sticky top-0 z-[1] whitespace-nowrap border-b border-slate-800 bg-slate-900/95 px-3 py-2 text-left text-[11px] font-bold uppercase tracking-wide",
                  index === highlightColumn ? "text-sky-400" : "text-slate-400",
                ].join(" ")}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td className="px-3 py-2 text-slate-500" colSpan={headers.length}>
                Sin filas
              </td>
            </tr>
          ) : (
            rows.map((row, rowIndex) => {
              const originalIndex = rowIndices?.[rowIndex] ?? rowIndex;
              const isSelected = selectedRow === originalIndex;
              return (
                <tr
                  key={originalIndex}
                  onClick={onRowClick ? () => onRowClick(originalIndex) : undefined}
                  title={onRowClick ? "Clic para copiar el valor de esta fila" : undefined}
                  className={[
                    "border-b border-slate-800/60 transition",
                    onRowClick ? "cursor-pointer hover:bg-sky-500/10" : "hover:bg-slate-800/40",
                    isSelected ? "bg-sky-600" : "",
                  ].join(" ")}
                >
                  {headers.map((_, colIndex) => {
                    const isMatch =
                      colIndex === highlightColumn &&
                      highlightValue != null &&
                      (row[colIndex] ?? "").trim() === highlightValue.trim();
                    return (
                      <td
                        key={colIndex}
                        className={[
                          "max-w-[340px] overflow-hidden text-ellipsis whitespace-nowrap px-3 py-2",
                          isSelected ? "text-white" : "text-slate-200",
                          isMatch
                            ? isSelected
                              ? "bg-white/20 font-bold"
                              : "bg-sky-500/15 font-bold text-sky-300"
                            : "",
                        ].join(" ")}
                      >
                        {row[colIndex] ?? ""}
                      </td>
                    );
                  })}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
