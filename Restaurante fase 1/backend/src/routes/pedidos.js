import { Router } from 'express';
import { pool, conTransaccion, insertarVarios } from '../db.js';
import { asyncH, auth, roles, falla, validarId } from '../middleware/auth.js';
import { cargarOpciones, armarLinea } from '../opciones.js';

const r = Router();
r.use(auth);
r.param('id', validarId);

const ZONA = process.env.ZONA_HORARIA || 'America/Guatemala'; // define qué es "hoy"
const EPS = 1e-9;
const r2 = (n) => Math.round(n * 100) / 100;
const METODOS = ['efectivo', 'tarjeta', 'transferencia'];
// Tarifa de envío a domicilio por zona (se puede cambiar con ENVIO_CENTRICA y ENVIO_RURAL)
const tarifa = (valor, porDefecto) => (Number.isFinite(Number(valor)) && valor !== undefined && valor !== '' ? Number(valor) : porDefecto);
const ENVIO = { centrica: tarifa(process.env.ENVIO_CENTRICA, 5), rural: tarifa(process.env.ENVIO_RURAL, 15) };
const SIGUIENTE = { pendiente: 'preparando', preparando: 'listo', listo: 'entregado' };
const QUIEN = { preparando: ['admin', 'cajero', 'cocina'], listo: ['admin', 'cajero', 'cocina'], entregado: ['admin', 'cajero'] };

// Revisa y actualiza el stock (falla si no alcanza). Se hace ANTES de crear el pedido,
// así un pedido rechazado no gasta un número. Devuelve los cambios para registrarlos después.
// signo -1: descuenta. signo +1: devuelve.
async function ajustarStock(db, necesario, signo) {
  const ids = [...necesario.keys()].sort((a, b) => a - b);
  if (!ids.length) return [];
  const { rows } = await db.query(
    'SELECT id, nombre, stock, activo FROM insumos WHERE id = ANY($1) ORDER BY id FOR UPDATE', [ids]);
  const faltan = [];
  const cambios = [];
  for (const ins of rows) {
    const cant = r2(necesario.get(ins.id));
    if (cant <= 0) continue;
    const actual = Number(ins.stock);
    if (signo < 0 && (!ins.activo || actual + EPS < cant)) {
      faltan.push(`${ins.nombre} (hay ${actual}, se necesita ${cant})`);
      continue;
    }
    cambios.push({ id: ins.id, cant, nuevo: r2(actual + signo * cant) });
  }
  if (faltan.length) throw falla(409, `No alcanza el stock de: ${faltan.join('; ')}.`);
  for (const c of cambios) await db.query('UPDATE insumos SET stock = $1 WHERE id = $2', [c.nuevo, c.id]);
  return cambios;
}

// Deja constancia de cada cambio de stock en el historial de movimientos
async function registrarMovimientos(db, cambios, signo, nota, usuarioId) {
  for (const c of cambios) {
    await db.query(
      `INSERT INTO movimientos_inventario (insumo_id, tipo, cantidad, stock_resultante, nota, usuario_id)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [c.id, signo < 0 ? 'salida' : 'entrada', c.cant, c.nuevo, nota, usuarioId]);
  }
}

async function cargarPedidos(condicion, params, orden) {
  const { rows: pedidos } = await pool.query(
    `SELECT p.id, p.tipo, p.referencia, p.estado, p.total, p.pagado, p.metodo_pago, p.pagado_en, p.creado_en,
            p.zona_envio, p.costo_envio, p.direccion, p.telefono, p.recibido, p.cambio, p.cliente_id, c.nombre AS cliente, u.nombre AS atendio, p.mesa_id, m.nombre AS mesa, p.separado_de
     FROM pedidos p
     LEFT JOIN clientes c ON c.id = p.cliente_id
     LEFT JOIN usuarios u ON u.id = p.usuario_id
     LEFT JOIN mesas m ON m.id = p.mesa_id
     WHERE ${condicion} ORDER BY p.creado_en ${orden}`, params);
  if (!pedidos.length) return [];
  const { rows: items } = await pool.query(
    'SELECT id, pedido_id, plato_id, nombre, opciones, precio, cantidad, nota FROM pedido_items WHERE pedido_id = ANY($1) ORDER BY id',
    [pedidos.map((p) => p.id)]);
  return pedidos.map((p) => ({ ...p, items: items.filter((i) => i.pedido_id === p.id) }));
}

// Datos que la interfaz necesita para calcular el envío
r.get('/config', (req, res) => res.json({ envio: ENVIO }));

// vista: proceso (lo que sigue abierto), finalizados (entregados y pagados hoy), cancelados (hoy)
r.get('/', asyncH(async (req, res) => {
  const hoy = '(p.creado_en AT TIME ZONE $1)::date = (NOW() AT TIME ZONE $1)::date';
  switch (req.query.vista || 'proceso') {
    case 'finalizados':
      return res.json(await cargarPedidos(`p.estado = 'entregado' AND p.pagado AND ${hoy}`, [ZONA], 'DESC'));
    case 'cancelados':
      return res.json(await cargarPedidos(`p.estado = 'cancelado' AND ${hoy}`, [ZONA], 'DESC'));
    default:
      return res.json(await cargarPedidos(
        "p.estado <> 'cancelado' AND NOT (p.estado = 'entregado' AND p.pagado)", [], 'ASC'));
  }
}));

// Crea el pedido y descuenta del inventario los ingredientes de cada plato (todo o nada)
r.post('/', roles('admin', 'cajero'), asyncH(async (req, res) => {
  const b = req.body;
  const tipo = ['mesa', 'llevar', 'domicilio'].includes(b.tipo) ? b.tipo : 'mesa';
  const referencia = String(b.referencia || '').trim().slice(0, 60) || null;
  const clienteId = b.cliente_id ? Number(b.cliente_id) : null;
  if (clienteId !== null && !Number.isInteger(clienteId)) throw falla(400, 'El cliente no es válido.');
  const lineas = Array.isArray(b.items) ? b.items : [];
  if (!lineas.length) throw falla(400, 'Agrega al menos un plato al pedido.');
  const mesaId = tipo === 'mesa' && b.mesa_id ? Number(b.mesa_id) : null;
  if (mesaId !== null && !Number.isInteger(mesaId)) throw falla(400, 'La mesa no es válida.');
  let zona = null, costoEnvio = 0, direccion = null, telefono = null;
  if (tipo === 'domicilio') {
    if (!Object.hasOwn(ENVIO, b.zona)) throw falla(400, 'Elige la zona de entrega.');
    zona = b.zona;
    costoEnvio = ENVIO[zona];
    direccion = String(b.direccion || '').trim().slice(0, 255);
    if (!direccion) throw falla(400, 'Escribe la dirección de entrega.');
    telefono = String(b.telefono || '').trim().slice(0, 30) || null;
  }
  if (lineas.length > 100) throw falla(400, 'El pedido tiene demasiadas líneas.');
  const vistos = new Set();
  for (const l of lineas) {
    const cant = Number(l.cantidad);
    if (!Number.isInteger(Number(l.plato_id))) throw falla(400, 'Elige platos válidos.');
    if (!Number.isInteger(cant) || cant < 1 || cant > 99) throw falla(400, 'La cantidad de cada plato debe ser un número entre 1 y 99.');
    vistos.add(Number(l.plato_id)); // el mismo plato puede ir en varias líneas (p. ej. uno pequeño y uno grande)
  }

  const creado = await conTransaccion(async (db) => {
    const ids = [...vistos];
    const { rows: platos } = await db.query('SELECT id, nombre, precio FROM platos WHERE id = ANY($1) AND activo = TRUE', [ids]);
    if (platos.length !== ids.length) throw falla(400, 'Alguno de los platos ya no está en la carta. Actualiza e inténtalo de nuevo.');
    const porId = new Map(platos.map((p) => [p.id, p]));
    const { rows: rec } = await db.query(
      'SELECT plato_id, insumo_id, cantidad FROM plato_ingredientes WHERE plato_id = ANY($1)', [ids]);
    const opciones = await cargarOpciones(db, ids);

    // Cada línea: precio con sus opciones e ingredientes de una unidad
    const armadas = lineas.map((l) => {
      const p = porId.get(Number(l.plato_id));
      return { l, p, ...armarLinea(p, rec.filter((x) => x.plato_id === p.id), opciones.get(p.id) || [], l.opciones) };
    });
    const necesario = new Map();
    for (const a of armadas) {
      for (const [id, c] of a.consumo) necesario.set(id, (necesario.get(id) || 0) + c * Number(a.l.cantidad));
    }
    // Costo de ingredientes de una unidad, con los costos de hoy (así los reportes no cambian si después sube un insumo)
    const { rows: costos } = await db.query('SELECT id, costo FROM insumos WHERE id = ANY($1)', [[...necesario.keys()]]);
    const costoDe = new Map(costos.map((c) => [c.id, Number(c.costo)]));
    const costoUnidad = (consumo) => [...consumo].reduce((s, [id, c]) => s + c * (costoDe.get(id) || 0), 0);
    const subtotal = armadas.reduce((s, a) => s + a.precio * Number(a.l.cantidad), 0);
    const total = r2(subtotal + costoEnvio); // el envío ya va incluido en el total

    if (clienteId !== null) {
      const { rowCount } = await db.query('SELECT 1 FROM clientes WHERE id = $1 AND activo = TRUE', [clienteId]);
      if (!rowCount) throw falla(400, 'El cliente elegido ya no existe.');
    }
    if (mesaId !== null) {
      const { rowCount } = await db.query('SELECT 1 FROM mesas WHERE id = $1 AND activo = TRUE', [mesaId]);
      if (!rowCount) throw falla(400, 'La mesa elegida ya no existe.');
    }
    const cambios = await ajustarStock(db, necesario, -1);

    const { rows: [ped] } = await db.query(
      `INSERT INTO pedidos (tipo, referencia, cliente_id, total, usuario_id, zona_envio, costo_envio, direccion, telefono, mesa_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [tipo, referencia, clienteId, total, req.usuario.id, zona, costoEnvio, direccion, telefono, mesaId]);
    await insertarVarios(db, 'pedido_items', ['pedido_id', 'plato_id', 'nombre', 'opciones', 'precio', 'cantidad', 'nota', 'costo', 'consumo'],
      armadas.map((a) => [ped.id, a.p.id, a.p.nombre, a.texto, r2(a.precio), Number(a.l.cantidad),
        String(a.l.nota || '').trim().slice(0, 255) || null, costoUnidad(a.consumo),
        JSON.stringify(Object.fromEntries([...a.consumo].map(([id, c]) => [id, Math.round(c * 1000) / 1000])))]));
    await registrarMovimientos(db, cambios, -1, `Pedido #${ped.id}`, req.usuario.id);
    return { id: ped.id, total };
  });
  res.status(201).json(creado);
}));

// Separa la cuenta: los productos elegidos pasan a un pedido nuevo de la misma mesa, que se cobra aparte
// (otro método de pago, otro recibo). El inventario no cambia: lo ya descontado viaja con cada producto.
// items: [{ id: id de la línea, cantidad: cuántas unidades pasan a la cuenta nueva }]
r.post('/:id/separar', roles('admin', 'cajero'), asyncH(async (req, res) => {
  const lista = Array.isArray(req.body.items) ? req.body.items : [];
  const mover = new Map();
  for (const x of lista) {
    const id = Number(x.id), cant = Number(x.cantidad);
    if (!Number.isInteger(id) || !Number.isInteger(cant) || cant < 0) throw falla(400, 'Las cantidades no son válidas.');
    if (cant > 0) mover.set(id, (mover.get(id) || 0) + cant);
  }
  if (!mover.size) throw falla(400, 'Elige al menos un producto para la cuenta nueva.');

  const nueva = await conTransaccion(async (db) => {
    const { rows: [p] } = await db.query('SELECT * FROM pedidos WHERE id = $1 FOR UPDATE', [req.params.id]);
    if (!p) throw falla(404, 'No se encontró el pedido.');
    if (p.estado === 'cancelado') throw falla(400, 'El pedido está cancelado.');
    if (p.pagado) throw falla(400, 'Este pedido ya está pagado. Actualiza la lista.');
    const { rows: items } = await db.query('SELECT * FROM pedido_items WHERE pedido_id = $1 ORDER BY id FOR UPDATE', [p.id]);
    const porId = new Map(items.map((i) => [i.id, i]));
    let quedan = items.reduce((s, i) => s + i.cantidad, 0);
    for (const [id, cant] of mover) {
      const it = porId.get(id);
      if (!it) throw falla(409, 'El pedido cambió mientras separabas la cuenta. Actualiza e inténtalo de nuevo.');
      if (cant > it.cantidad) throw falla(400, `De ${it.nombre} solo hay ${it.cantidad}.`);
      quedan -= cant;
    }
    if (quedan <= 0) throw falla(400, 'Deja al menos un producto en la cuenta original.');

    const { rows: [n] } = await db.query(
      `INSERT INTO pedidos (tipo, referencia, cliente_id, estado, total, usuario_id, creado_en, direccion, telefono, mesa_id, separado_de)
       VALUES ($1, $2, $3, $4, 0, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [p.tipo, p.referencia, p.cliente_id, p.estado, p.usuario_id, p.creado_en, p.direccion, p.telefono, p.mesa_id, p.id]);
    for (const [id, cant] of mover) {
      const it = porId.get(id);
      if (cant === it.cantidad) {
        await db.query('UPDATE pedido_items SET pedido_id = $1 WHERE id = $2', [n.id, id]); // pasa la línea completa
      } else {
        await db.query('UPDATE pedido_items SET cantidad = cantidad - $1 WHERE id = $2', [cant, id]);
        await db.query(
          `INSERT INTO pedido_items (pedido_id, plato_id, nombre, opciones, precio, cantidad, nota, costo, consumo)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [n.id, it.plato_id, it.nombre, it.opciones, it.precio, cant, it.nota, it.costo, it.consumo ? JSON.stringify(it.consumo) : null]);
      }
    }
    // Totales de las dos cuentas. El envío (si lo hay) se queda en la original.
    const totalDe = async (id) => Number((await db.query(
      'SELECT COALESCE(SUM(precio * cantidad), 0) AS t FROM pedido_items WHERE pedido_id = $1', [id])).rows[0].t);
    await db.query('UPDATE pedidos SET total = $1 WHERE id = $2', [r2(await totalDe(p.id) + Number(p.costo_envio)), p.id]);
    const totalNueva = r2(await totalDe(n.id));
    await db.query('UPDATE pedidos SET total = $1 WHERE id = $2', [totalNueva, n.id]);
    return { id: n.id, total: totalNueva };
  });
  res.status(201).json(nueva);
}));

// Pasa el pedido al siguiente estado: pendiente > preparando > listo > entregado
r.post('/:id/avanzar', asyncH(async (req, res) => {
  const { rows } = await pool.query('SELECT estado FROM pedidos WHERE id = $1', [req.params.id]);
  if (!rows[0]) throw falla(404, 'No se encontró el pedido.');
  const actual = rows[0].estado;
  const nuevo = SIGUIENTE[actual];
  if (!nuevo) throw falla(400, actual === 'cancelado' ? 'El pedido está cancelado.' : 'El pedido ya fue entregado.');
  if (!QUIEN[nuevo].includes(req.usuario.rol)) throw falla(403, 'No tienes permiso para hacer esto.');
  const rs = await pool.query('UPDATE pedidos SET estado = $1 WHERE id = $2 AND estado = $3', [nuevo, req.params.id, actual]);
  if (!rs.rowCount) throw falla(409, 'Otra persona ya cambió este pedido. Actualiza la lista.');
  res.json({ estado: nuevo });
}));

// En efectivo se puede indicar con cuánto paga el cliente: se calcula y guarda el cambio.
// Si no se indica, se toma como pago exacto.
r.post('/:id/pago', roles('admin', 'cajero'), asyncH(async (req, res) => {
  const { metodo } = req.body;
  if (!METODOS.includes(metodo)) throw falla(400, 'Elige cómo pagó el cliente.');
  const { rows } = await pool.query('SELECT total FROM pedidos WHERE id = $1', [req.params.id]);
  if (!rows[0]) throw falla(404, 'No se encontró el pedido.');
  const total = Number(rows[0].total);
  const { rows: cajas } = await pool.query("SELECT id FROM cajas WHERE estado = 'abierta'");
  if (!cajas[0]) throw falla(409, 'La caja está cerrada. Ábrela para poder cobrar.');

  let recibido = null, cambio = null;
  if (metodo === 'efectivo') {
    const dado = req.body.recibido;
    recibido = dado === undefined || dado === null || dado === '' ? total : Number(dado);
    if (!Number.isFinite(recibido) || recibido > 1000000) throw falla(400, 'El dinero recibido no es válido.');
    if (recibido + EPS < total) throw falla(400, `El dinero recibido no alcanza: el total es ${r2(total)}.`);
    recibido = r2(recibido);
    cambio = r2(recibido - total);
  }
  const rs = await pool.query(
    `UPDATE pedidos SET pagado = TRUE, metodo_pago = $1, pagado_en = NOW(), recibido = $2, cambio = $3, caja_id = $5
     WHERE id = $4 AND pagado = FALSE AND estado <> 'cancelado'`, [metodo, recibido, cambio, req.params.id, cajas[0].id]);
  if (!rs.rowCount) throw falla(409, 'Este pedido ya está pagado o fue cancelado.');
  const [pedido] = await cargarPedidos('p.id = $1', [req.params.id], 'ASC');
  res.json({ ok: true, pedido });
}));

// Si el pedido sigue pendiente, los ingredientes vuelven al inventario. Si ya se empezó a preparar, no.
r.post('/:id/cancelar', roles('admin', 'cajero'), asyncH(async (req, res) => {
  const stockDevuelto = await conTransaccion(async (db) => {
    const { rows } = await db.query('SELECT estado, pagado FROM pedidos WHERE id = $1 FOR UPDATE', [req.params.id]);
    const p = rows[0];
    if (!p) throw falla(404, 'No se encontró el pedido.');
    if (p.estado === 'cancelado') throw falla(409, 'El pedido ya estaba cancelado.');
    if (p.pagado) throw falla(400, 'Un pedido pagado no se puede cancelar.');
    if (p.estado === 'entregado') throw falla(400, 'Un pedido entregado no se puede cancelar.');
    const devolver = p.estado === 'pendiente';
    if (devolver) {
      // Devuelve lo que se descontó al crear el pedido (guardado en "consumo").
      // Pedidos anteriores a esta versión no lo tienen: para ellos se usa la receta actual.
      const { rows: items } = await db.query('SELECT plato_id, cantidad, consumo FROM pedido_items WHERE pedido_id = $1', [req.params.id]);
      const { rows: rec } = await db.query(
        'SELECT plato_id, insumo_id, cantidad FROM plato_ingredientes WHERE plato_id = ANY($1)', [items.map((i) => i.plato_id).filter(Boolean)]);
      const devolverMap = new Map();
      const sumar = (id, c) => devolverMap.set(Number(id), (devolverMap.get(Number(id)) || 0) + c);
      for (const it of items) {
        if (it.consumo) for (const [id, c] of Object.entries(it.consumo)) sumar(id, Number(c) * it.cantidad);
        else for (const x of rec.filter((x) => x.plato_id === it.plato_id)) sumar(x.insumo_id, Number(x.cantidad) * it.cantidad);
      }
      const cambios = await ajustarStock(db, devolverMap, +1);
      await registrarMovimientos(db, cambios, +1, `Pedido #${req.params.id} cancelado`, req.usuario.id);
    }
    await db.query("UPDATE pedidos SET estado = 'cancelado' WHERE id = $1", [req.params.id]);
    return devolver;
  });
  res.json({ stockDevuelto });
}));

export default r;
