import { Router } from 'express';
import { pool, conTransaccion } from '../db.js';
import { asyncH, auth, roles, falla } from '../middleware/auth.js';

// Respaldo completo de la información en un archivo, y restauración desde ese archivo.
// Sirve para no depender del proveedor del servidor y para mudar el sistema a otro lugar.
const r = Router();
r.use(auth, roles('admin'));

// Orden en que se cargan (primero las tablas de las que dependen otras)
export const TABLAS = [
  'usuarios', 'proveedores', 'clientes', 'insumos', 'movimientos_inventario',
  'platos', 'plato_ingredientes', 'plato_opciones', 'opcion_ingredientes',
  'mesas', 'cajas', 'pedidos', 'pedido_items', 'caja_movimientos', 'compras', 'compra_items',
];
const VERSION = 1;

r.get('/', asyncH(async (req, res) => {
  const tablas = {};
  // Una sola transacción de lectura: todas las tablas quedan del mismo instante
  await conTransaccion(async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    for (const t of TABLAS) tablas[t] = (await db.query(`SELECT * FROM ${t}`)).rows;
  });
  const fecha = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Disposition', `attachment; filename="respaldo-${fecha}.json"`);
  res.json({ sistema: 'restaurante', version: VERSION, creado_en: new Date().toISOString(), tablas });
}));

r.post('/restaurar', asyncH(async (req, res) => {
  const { respaldo, confirmar } = req.body || {};
  if (confirmar !== 'RESTAURAR') throw falla(400, 'Escribe RESTAURAR para confirmar.');
  if (!respaldo || respaldo.sistema !== 'restaurante' || typeof respaldo.tablas !== 'object') {
    throw falla(400, 'Ese archivo no es un respaldo de este sistema.');
  }
  if (Number(respaldo.version) > VERSION) throw falla(400, 'El respaldo es de una versión más nueva del sistema. Actualiza el sistema primero.');
  const usuarios = respaldo.tablas.usuarios;
  if (!Array.isArray(usuarios) || !usuarios.some((u) => u.rol === 'admin' && u.activo !== false)) {
    throw falla(400, 'El respaldo no tiene ningún administrador activo. No se restauró nada.');
  }

  const conteo = await conTransaccion(async (db) => {
    await db.query(`TRUNCATE ${TABLAS.join(', ')} RESTART IDENTITY CASCADE`);
    const resumen = {};
    for (const t of TABLAS) {
      const filas = (Array.isArray(respaldo.tablas[t]) ? [...respaldo.tablas[t]] : [])
        .sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0)); // en orden, por las cuentas separadas que apuntan a su pedido original
      resumen[t] = filas.length;
      if (!filas.length) continue;
      // Solo las columnas que existen hoy en la tabla (por si el respaldo es de una versión anterior)
      const { rows: cols } = await db.query(
        "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1", [t]);
      const existentes = new Set(cols.map((c) => c.column_name));
      const columnas = Object.keys(filas[0]).filter((c) => existentes.has(c));
      const porLote = Math.max(1, Math.floor(30000 / columnas.length)); // PostgreSQL acepta hasta 65535 parámetros
      for (let i = 0; i < filas.length; i += porLote) {
        const params = [];
        const grupos = filas.slice(i, i + porLote).map((f) => `(${columnas.map((c) => {
          const v = f[c];
          params.push(v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
          return `$${params.length}`;
        }).join(', ')})`);
        await db.query(`INSERT INTO ${t} (${columnas.map((c) => `"${c}"`).join(', ')}) VALUES ${grupos.join(', ')}`, params);
      }
      // Que los próximos registros sigan numerándose después del último restaurado
      if (existentes.has('id')) {
        await db.query(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), COALESCE((SELECT MAX(id) FROM ${t}), 0) + 1, false)`);
      }
    }
    return resumen;
  });
  res.json({ ok: true, conteo });
}));

export default r;
