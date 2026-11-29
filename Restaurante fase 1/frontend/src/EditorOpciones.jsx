import { Plus, X } from 'lucide-react';
import { btnSecundario, campo } from './ui.jsx';

// Tamaños y extras de un plato, dentro del formulario de Platos y recetas.
// opciones: [{ grupo, nombre, precio, ingredientes: [{ insumo_id, cantidad }], cambia_de, cambia_a }]

const corto = campo.replace('w-full', '');
const NUEVA = { tamano: { nombre: '', precio: 0 }, extra: { nombre: '', precio: 0 } };

function Opcion({ o, insumos, onCambiar, onQuitar }) {
  const unidad = (id) => insumos.find((i) => String(i.id) === String(id))?.unidad || '';
  const setIng = (n, cambios) => onCambiar({ ingredientes: o.ingredientes.map((x, i) => (i === n ? { ...x, ...cambios } : x)) });
  const conCambio = Boolean(o.cambia_de || o.cambia_a || o.conCambio);

  return (
    <div className="rounded-xl border border-borde bg-fondo/60 p-3 space-y-2">
      <div className="flex gap-2 items-center">
        <input className={`${corto} flex-1 min-w-0`} aria-label="Nombre" placeholder={o.grupo === 'tamano' ? 'Ej: Grande' : 'Ej: Extra tocino'}
               value={o.nombre} onChange={(e) => onCambiar({ nombre: e.target.value })} />
        <span className="text-sm font-bold text-tenue">+Q</span>
        <input className={`${corto} w-24`} type="number" step="any" min="0" aria-label="Cuánto suma al precio"
               value={o.precio} onChange={(e) => onCambiar({ precio: e.target.value })} />
        <button type="button" className="rounded-lg p-2 hover:bg-white" aria-label={`Quitar ${o.nombre || 'opción'}`} onClick={onQuitar}><X size={20} /></button>
      </div>

      {o.ingredientes.map((ing, n) => (
        <div key={n} className="flex gap-2 items-center pl-3">
          <span className="text-sm text-tenue w-14 shrink-0">Agrega</span>
          <select className={`${corto} flex-1 min-w-0 !h-10`} aria-label="Ingrediente que agrega" value={ing.insumo_id} onChange={(e) => setIng(n, { insumo_id: e.target.value })}>
            <option value="">Elige un ingrediente</option>
            {insumos.map((i) => <option key={i.id} value={i.id}>{i.nombre}</option>)}
          </select>
          <input className={`${corto} w-20 !h-10`} type="number" step="any" min="0" aria-label="Cantidad" placeholder="0"
                 value={ing.cantidad} onChange={(e) => setIng(n, { cantidad: e.target.value })} />
          <span className="w-10 text-sm text-tenue">{unidad(ing.insumo_id)}</span>
          <button type="button" className="rounded-lg p-2 hover:bg-white" aria-label="Quitar ingrediente"
                  onClick={() => onCambiar({ ingredientes: o.ingredientes.filter((_, i) => i !== n) })}><X size={18} /></button>
        </div>
      ))}

      {conCambio && (
        <div className="flex flex-wrap gap-2 items-center pl-3">
          <span className="text-sm text-tenue">Cambia</span>
          <select className={`${corto} flex-1 min-w-[140px] !h-10`} aria-label="Ingrediente que se cambia" value={o.cambia_de || ''} onChange={(e) => onCambiar({ cambia_de: e.target.value })}>
            <option value="">Elige</option>
            {insumos.map((i) => <option key={i.id} value={i.id}>{i.nombre}</option>)}
          </select>
          <span className="text-sm text-tenue">por</span>
          <select className={`${corto} flex-1 min-w-[140px] !h-10`} aria-label="Ingrediente que se usa en su lugar" value={o.cambia_a || ''} onChange={(e) => onCambiar({ cambia_a: e.target.value })}>
            <option value="">Elige</option>
            {insumos.map((i) => <option key={i.id} value={i.id}>{i.nombre}</option>)}
          </select>
          <button type="button" className="rounded-lg p-2 hover:bg-white" aria-label="Quitar el cambio"
                  onClick={() => onCambiar({ cambia_de: '', cambia_a: '', conCambio: false })}><X size={18} /></button>
        </div>
      )}

      <div className="flex flex-wrap gap-3 pl-3 text-sm font-bold">
        <button type="button" className="text-cafe hover:underline" onClick={() => onCambiar({ ingredientes: [...o.ingredientes, { insumo_id: '', cantidad: '' }] })}>
          + Agrega ingrediente
        </button>
        {!conCambio && o.grupo === 'extra' && (
          <button type="button" className="text-cafe hover:underline" onClick={() => onCambiar({ conCambio: true })}>
            + Cambia un ingrediente por otro
          </button>
        )}
      </div>
    </div>
  );
}

export default function EditorOpciones({ opciones, onChange, insumos, otrosPlatos }) {
  const cambiar = (n, cambios) => onChange(opciones.map((o, i) => (i === n ? { ...o, ...cambios } : o)));
  const quitar = (n) => onChange(opciones.filter((_, i) => i !== n));
  const agregar = (grupo) => onChange([...opciones, { grupo, ...NUEVA[grupo], ingredientes: [], cambia_de: '', cambia_a: '' }]);
  const conOpciones = otrosPlatos.filter((p) => p.opciones.length > 0);

  function copiarDe(id) {
    const p = otrosPlatos.find((x) => String(x.id) === String(id));
    if (!p) return;
    const ya = new Set(opciones.map((o) => `${o.grupo}:${o.nombre.trim().toLowerCase()}`));
    const nuevas = p.opciones
      .filter((o) => !ya.has(`${o.grupo}:${o.nombre.trim().toLowerCase()}`))
      .map((o) => ({ grupo: o.grupo, nombre: o.nombre, precio: o.precio, cambia_de: o.cambia_de || '', cambia_a: o.cambia_a || '',
        ingredientes: o.ingredientes.map((x) => ({ insumo_id: x.insumo_id, cantidad: x.cantidad })) }));
    onChange([...opciones, ...nuevas]);
  }

  const bloque = (grupo, titulo, ayuda) => (
    <div className="space-y-2">
      <p className="font-bold">{titulo}</p>
      <p className="text-sm text-tenue">{ayuda}</p>
      {opciones.map((o, n) => (o.grupo === grupo
        ? <Opcion key={n} o={o} insumos={insumos} onCambiar={(c) => cambiar(n, c)} onQuitar={() => quitar(n)} />
        : null))}
      <button type="button" className={btnSecundario} onClick={() => agregar(grupo)}>
        <Plus size={18} aria-hidden="true" /> {grupo === 'tamano' ? 'Agregar tamaño' : 'Agregar extra'}
      </button>
    </div>
  );

  return (
    <fieldset className="rounded-xl border border-borde p-4 space-y-5">
      <legend className="px-2 font-extrabold">Tamaños y extras (opcional)</legend>
      {conOpciones.length > 0 && (
        <select className={campo} value="" onChange={(e) => copiarDe(e.target.value)} aria-label="Copiar tamaños y extras de otro plato">
          <option value="">Copiar tamaños y extras de otro plato...</option>
          {conOpciones.map((p) => <option key={p.id} value={p.id}>{p.nombre} ({p.opciones.map((o) => o.nombre).join(', ')})</option>)}
        </select>
      )}
      {bloque('tamano', 'Tamaños', 'Si agregas tamaños, al tomar el pedido hay que elegir uno. El precio del plato es el del tamaño más pequeño: pon +Q0 en ese tamaño y en los demás lo que suben. En "Agrega ingrediente" pon lo que lleva de más.')}
      {bloque('extra', 'Extras', 'Cosas que el cliente puede pedir aparte, como extra tocino o leche deslactosada. Un extra puede agregar ingredientes o cambiar uno por otro.')}
    </fieldset>
  );
}
