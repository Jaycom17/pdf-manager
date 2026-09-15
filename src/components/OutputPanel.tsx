import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ArrowDownUp, Trash2 } from "lucide-react";
import type { OutputItem } from "../lib/types";
import { PageThumb } from "./PageThumb";

type SortableItemProps = {
  item: OutputItem;
  index: number;
  onRemove: (uid: string) => void;
};

function SortableItem({ item, index, onRemove }: SortableItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: item.uid,
  });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        zIndex: isDragging ? 40 : undefined,
      }}
      className={isDragging ? "opacity-90" : undefined}
      {...attributes}
      {...listeners}
    >
      <PageThumb
        path={item.path}
        page={item.page}
        width={88}
        order={index + 1}
        title={`${item.sourceName} · página ${item.page}`}
        onRemove={() => onRemove(item.uid)}
      />
    </div>
  );
}

type OutputPanelProps = {
  items: OutputItem[];
  onChange: (items: OutputItem[]) => void;
};

export function OutputPanel({ items, onChange }: OutputPanelProps) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = items.findIndex((item) => item.uid === active.id);
    const newIndex = items.findIndex((item) => item.uid === over.id);
    if (oldIndex >= 0 && newIndex >= 0) onChange(arrayMove(items, oldIndex, newIndex));
  };

  const remove = (uid: string) => onChange(items.filter((item) => item.uid !== uid));

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-2.5">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-100">
            <ArrowDownUp className="h-3.5 w-3.5 text-sky-400" />
            Orden de salida
          </p>
          <p className="text-xs text-slate-400">
            {items.length} {items.length === 1 ? "página" : "páginas"} · arrastra para reordenar
          </p>
        </div>
        {items.length > 0 && (
          <button
            onClick={() => onChange([])}
            className="flex items-center gap-1 rounded-md border border-slate-700 px-2 py-1 text-xs text-slate-300 transition hover:border-rose-500 hover:text-rose-400"
          >
            <Trash2 className="h-3 w-3" /> Vaciar
          </button>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {items.length === 0 ? (
          <div className="mt-10 rounded-lg border border-dashed border-slate-700 p-6 text-center text-xs leading-relaxed text-slate-500">
            Haz clic en la página de inicio y en la de fin para seleccionar el rango, luego{" "}
            <span className="text-slate-300">Añadir seleccionadas</span>.
            <br />
            También: <span className="text-slate-300">Añadir todo</span> (un archivo) o{" "}
            <span className="text-slate-300">Unir todo rápido</span> (todo de una vez).
            <br />
            No se permiten páginas repetidas.
          </div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={items.map((item) => item.uid)} strategy={rectSortingStrategy}>
              <div className="flex flex-wrap gap-2 fadein">
                {items.map((item, index) => (
                  <SortableItem key={item.uid} item={item} index={index} onRemove={remove} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>
    </div>
  );
}
