import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import type { DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { MousePointerClick, Trash2 } from "lucide-react";
import type { OutputItem } from "../lib/types";
import { PageThumb } from "./PageThumb";
import { Key, Lamp, Readout } from "./panel";

type SortableItemProps = {
  item: OutputItem;
  index: number;
  width: number;
  onRemove: (uid: string) => void;
};

function SortableItem({ item, index, width, onRemove }: SortableItemProps) {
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
        width={width}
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
  /** Ancho de cada miniatura en píxeles. */
  thumbWidth?: number;
};

export function OutputPanel({ items, onChange, thumbWidth = 88 }: OutputPanelProps) {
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
      <header className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/60 px-3 py-2.5">
        <div className="min-w-0">
          <p className="plate flex items-center gap-1.5 text-slate-200">
            <Lamp tone={items.length ? "green" : "idle"} size="sm" />
            Orden de salida
          </p>
          <p className="mt-1 flex items-center gap-2">
            <Readout value={items.length} label={items.length === 1 ? "página" : "páginas"} />
            <span className="text-[11px] text-slate-500">arrastra para reordenar</span>
          </p>
        </div>
        {items.length > 0 && (
          <Key variant="ghost" size="sm" onClick={() => onChange([])} title="Quitar todas las páginas del orden">
            <Trash2 className="h-3 w-3" /> Vaciar
          </Key>
        )}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {items.length === 0 ? (
          <div className="well mt-8 p-5 text-center">
            <MousePointerClick className="mx-auto mb-2 h-5 w-5 text-slate-500" />
            <p className="plate mb-2 text-slate-400">Sin páginas en el orden</p>
            <p className="text-xs leading-relaxed text-slate-500">
              Haz clic en la página de inicio y en la de fin para seleccionar el rango, luego{" "}
              <span className="font-semibold text-slate-300">Añadir seleccionadas</span>.
              <br />
              También puedes <span className="font-semibold text-slate-300">Añadir todo</span> (un
              archivo) o <span className="font-semibold text-slate-300">Unir todo rápido</span>.
              <br />
              No se permiten páginas repetidas.
            </p>
          </div>
        ) : (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={items.map((item) => item.uid)} strategy={rectSortingStrategy}>
              <div className="fadein flex flex-wrap gap-2">
                {items.map((item, index) => (
                  <SortableItem key={item.uid} item={item} index={index} width={thumbWidth} onRemove={remove} />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        )}
      </div>
    </div>
  );
}
