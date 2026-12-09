import jwt from 'jsonwebtoken';
import { pool } from '../db.js';

export const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const falla = (status, mensaje) => Object.assign(new Error(mensaje), { status });

// Evita errores si alguien escribe una dirección con un id que no es número
export const validarId = (req, res, next, id) =>
  /^\d+$/.test(id) ? next() : res.status(404).json({ error: 'No se encontró el registro.' });

// Exige sesión. Además del token, revisa en la base que el usuario siga activo y toma su rol de ahí:
// si el administrador desactiva a alguien o le cambia el rol, vale desde el siguiente clic, no cuando venza la sesión.
export async function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Inicia sesión para continuar.' });
  let datos;
  try {
    datos = jwt.verify(token, process.env.JWT_SECRET);
    if (!datos.id) throw new Error('no es una sesión de usuario'); // p. ej. el permiso de un dispositivo
  } catch {
    return res.status(401).json({ error: 'Tu sesión venció. Inicia sesión de nuevo.' });
  }
  try {
    const { rows } = await pool.query('SELECT id, nombre, email, rol FROM usuarios WHERE id = $1 AND activo = TRUE', [datos.id]);
    if (!rows[0]) return res.status(401).json({ error: 'Tu usuario ya no tiene acceso. Habla con el administrador.' });
    req.usuario = rows[0];
    next();
  } catch (e) { next(e); }
}

export const roles = (...permitidos) => (req, res, next) =>
  permitidos.includes(req.usuario.rol)
    ? next()
    : res.status(403).json({ error: 'No tienes permiso para hacer esto.' });
