import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { pool } from '../db.js';
import { asyncH, auth } from '../middleware/auth.js';
import { crearFreno } from '../middleware/freno.js';

const r = Router();
const datos = (u) => ({ id: u.id, nombre: u.nombre, email: u.email, rol: u.rol });
const sesion = (u) => jwt.sign(datos(u), process.env.JWT_SECRET, { expiresIn: '12h' });

r.post('/login', asyncH(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const claveCorreo = `${req.ip}|${email}`;
  const espera = Math.max(frenoCorreo.espera(claveCorreo), frenoEquipo.espera(req.ip));
  if (espera) return demasiados(res, espera);
  const { rows } = await pool.query('SELECT * FROM usuarios WHERE email = $1 AND activo = TRUE', [email]);
  const u = rows[0];
  if (!u || !(await bcrypt.compare(password, u.password_hash))) {
    frenoCorreo.fallo(claveCorreo); frenoEquipo.fallo(req.ip);
    return res.status(401).json({ error: 'Correo o contraseña incorrectos.' });
  }
  frenoCorreo.acierto(claveCorreo);
  const respuesta = { token: sesion(u), usuario: datos(u) };
  // Cuando el administrador entra con contraseña, ese navegador queda autorizado para entrar con PIN
  if (u.rol === 'admin') {
    respuesta.dispositivo = jwt.sign({ tipo: 'dispositivo', por: u.id }, process.env.JWT_SECRET, { expiresIn: '180d' });
  }
  res.json(respuesta);
}));

// Frenos contra quien intente adivinar: por correo (5 fallos: 5 minutos), por equipo (30 fallos: 15 minutos)
// y por PIN (5 fallos: 1 minuto)
const frenoCorreo = crearFreno({ maxFallos: 5, bloqueoMs: 5 * 60_000 });
const frenoEquipo = crearFreno({ maxFallos: 30, bloqueoMs: 15 * 60_000 });
const frenoPin = crearFreno({ maxFallos: 5, bloqueoMs: 60_000 });
const demasiados = (res, seg) => res.status(429).json({ error: `Demasiados intentos. Espera ${seg > 90 ? `${Math.ceil(seg / 60)} minutos` : `${seg} segundos`}.` });

r.post('/pin', asyncH(async (req, res) => {
  const pin = String(req.body.pin || '');
  let disp;
  try {
    disp = jwt.verify(String(req.body.dispositivo || ''), process.env.JWT_SECRET);
    if (disp.tipo !== 'dispositivo') throw new Error();
  } catch {
    return res.status(401).json({ error: 'Este equipo ya no está autorizado. El administrador debe entrar con su contraseña.', dispositivo_invalido: true });
  }
  // El permiso del equipo deja de valer si el administrador que lo dio ya no está activo
  const { rowCount: adminActivo } = await pool.query("SELECT 1 FROM usuarios WHERE id = $1 AND activo = TRUE AND rol = 'admin'", [disp.por]);
  if (!adminActivo) {
    return res.status(401).json({ error: 'Este equipo ya no está autorizado. El administrador debe entrar con su contraseña.', dispositivo_invalido: true });
  }
  const clave = `${req.ip}|${disp.por}`;
  const espera = frenoPin.espera(clave);
  if (espera) return demasiados(res, espera);
  if (!/^\d{4}$/.test(pin)) return res.status(400).json({ error: 'El PIN tiene 4 números.' });

  const { rows } = await pool.query('SELECT * FROM usuarios WHERE activo = TRUE AND pin_hash IS NOT NULL');
  let u = null;
  for (const x of rows) if (await bcrypt.compare(pin, x.pin_hash)) { u = x; break; }
  if (!u) {
    frenoPin.fallo(clave);
    return res.status(401).json({ error: 'PIN incorrecto.' });
  }
  frenoPin.acierto(clave);
  res.json({ token: sesion(u), usuario: datos(u) });
}));

r.get('/me', auth, (req, res) => res.json({ usuario: req.usuario }));

export default r;
