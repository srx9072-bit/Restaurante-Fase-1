import { insertarVarios } from './db.js';
import { falla } from './middleware/auth.js';

// Tamaños y extras de los platos (tablas plato_opciones y opcion_ingredientes)

// Map plato_id -> [{ id, grupo, nombre, precio, cambia_de, cambia_a, ingredientes: [{ insumo_id, cantidad }] }]
export async function cargarOpciones(db, platoIds) {
  const porPlato = new Map();
  if (!platoIds.length) return porPlato;
  const { rows: ops } = await db.query(
    `SELECT id, plato_id, grupo, nombre, precio, cambia_de, cambia_a FROM plato_opciones
     WHERE plato_id = ANY($1) ORDER BY plato_id, grupo DESC, orden, id`, [platoIds]); // 'tamano' antes que 'extra'
  const { rows: ing } = await db.query(
    'SELECT opcion_id, insumo_id, cantidad FROM opcion_ingredientes WHERE opcion_id = ANY($1)', [ops.map((o) => o.id)]);
  for (const o of ops) {
    const op = {
      id: o.id, grupo: o.grupo, nombre: o.nombre, precio: Number(o.precio), cambia_de: o.cambia_de, cambia_a: o.cambia_a,
      ingredientes: ing.filter((x) => x.opcion_id === o.id).map((x) => ({ insumo_id: x.insumo_id, cantidad: Number(x.cantidad) })),
    };
    if (!porPlato.has(o.plato_id)) porPlato.set(o.plato_id, []);
    porPlato.get(o.plato_id).push(op);
  }
  return porPlato;
}

// Valida lo que llega del formulario de platos
export function leerOpciones(lista) {
  const ops = Array.isArray(lista) ? lista : [];
  const nombres = new Set();
  return ops.map((o, n) => {
    const grupo = o.grupo === 'tamano' ? 'tamano' : 'extra';
    const nombre = String(o.nombre || '').trim().slice(0, 60);
    if (!nombre) throw falla(400, `Escribe el nombre de cada ${grupo === 'tamano' ? 'tamaño' : 'extra'}.`);
    const clave = `${grupo}:${nombre.toLowerCase()}`;
    if (nombres.has(clave)) throw falla(400, `"${nombre}" está repetido.`);
    nombres.add(clave);
    const precio = Number(o.precio || 0);
    if (!Number.isFinite(precio) || precio < 0) throw falla(400, `El precio de "${nombre}" no es válido.`);
    const cambiaDe = o.cambia_de ? Number(o.cambia_de) : null;
    const cambiaA = o.cambia_a ? Number(o.cambia_a) : null;
    if (Boolean(cambiaDe) !== Boolean(cambiaA)) throw falla(400, `En "${nombre}" elige qué ingrediente se cambia y por cuál.`);
    if (cambiaDe && cambiaDe === cambiaA) throw falla(400, `En "${nombre}" el ingrediente se cambia por sí mismo.`);
    const vistos = new Set();
    const ingredientes = (Array.isArray(o.ingredientes) ? o.ingredientes : []).map((x) => {
      const id = Number(x.insumo_id);
      if (!id) throw falla(400, `Elige el ingrediente en cada fila de "${nombre}".`);
      if (!(Number(x.cantidad) > 0)) throw falla(400, `Las cantidades de "${nombre}" deben ser mayores que 0.`);
      if (vistos.has(id)) throw falla(400, `Hay un ingrediente repetido en "${nombre}".`);
      vistos.add(id);
      return [id, Number(x.cantidad)];
    });
    return { grupo, nombre, precio, orden: n, cambiaDe, cambiaA, ingredientes };
  });
}

export async function guardarOpciones(db, platoId, opciones) {
  await db.query('DELETE FROM plato_opciones WHERE plato_id = $1', [platoId]); // borra también sus ingredientes
  for (const o of opciones) {
    const { rows: [n] } = await db.query(
      `INSERT INTO plato_opciones (plato_id, grupo, nombre, precio, orden, cambia_de, cambia_a)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [platoId, o.grupo, o.nombre, o.precio, o.orden, o.cambiaDe, o.cambiaA]);
    await insertarVarios(db, 'opcion_ingredientes', ['opcion_id', 'insumo_id', 'cantidad'],
      o.ingredientes.map(([insumo, cant]) => [n.id, insumo, cant]));
  }
}

// Revisa lo elegido para un plato y calcula precio, texto e ingredientes de UNA unidad.
// receta: [{ insumo_id, cantidad }]  opciones: las del plato  elegidas: [ids]
export function armarLinea(plato, receta, opciones, elegidas) {
  const ids = [...new Set((Array.isArray(elegidas) ? elegidas : []).map(Number))];
  const porId = new Map(opciones.map((o) => [o.id, o]));
  const sel = ids.map((id) => {
    const o = porId.get(id);
    if (!o) throw falla(400, `Una de las opciones de ${plato.nombre} ya no existe. Actualiza la página.`);
    return o;
  });
  const tamanos = sel.filter((o) => o.grupo === 'tamano');
  if (opciones.some((o) => o.grupo === 'tamano') && tamanos.length !== 1) throw falla(400, `Elige el tamaño de ${plato.nombre}.`);
  if (tamanos.length > 1) throw falla(400, `${plato.nombre} solo puede llevar un tamaño.`);
  sel.sort((a, b) => opciones.indexOf(a) - opciones.indexOf(b)); // mismo orden que en la carta

  const consumo = new Map();
  const sumar = (id, c) => consumo.set(id, (consumo.get(id) || 0) + c);
  for (const x of receta) sumar(x.insumo_id, Number(x.cantidad));
  for (const o of sel) for (const x of o.ingredientes) sumar(x.insumo_id, x.cantidad);
  // Los cambios van al final, así cambian también lo que agregó el tamaño
  for (const o of sel) {
    if (!o.cambia_de || !o.cambia_a || !consumo.has(o.cambia_de)) continue;
    sumar(o.cambia_a, consumo.get(o.cambia_de));
    consumo.delete(o.cambia_de);
  }
  return {
    precio: Number(plato.precio) + sel.reduce((s, o) => s + o.precio, 0),
    texto: sel.map((o) => o.nombre).join(' · ') || null,
    clave: sel.map((o) => o.id).join(','),
    consumo,
  };
}
