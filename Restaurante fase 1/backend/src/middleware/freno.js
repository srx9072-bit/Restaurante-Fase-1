// Freno contra quien intenta adivinar claves o PINs: después de varios intentos fallidos
// seguidos, esa clave (por ejemplo "IP + correo") queda bloqueada un rato.
export function crearFreno({ maxFallos, bloqueoMs }) {
  const fallos = new Map(); // clave -> { n, hasta }
  // Limpieza cada 10 minutos para que la lista no crezca sin fin
  setInterval(() => {
    const ahora = Date.now();
    for (const [k, f] of fallos) if (f.hasta < ahora && f.visto < ahora - bloqueoMs) fallos.delete(k);
  }, 600_000).unref();
  return {
    // segundos que faltan si está bloqueada, o 0
    espera(clave) {
      const f = fallos.get(clave);
      return f && f.hasta > Date.now() ? Math.ceil((f.hasta - Date.now()) / 1000) : 0;
    },
    fallo(clave) {
      const f = fallos.get(clave);
      const n = (f && f.hasta ? 0 : f?.n || 0) + 1; // si ya pasó un bloqueo, empieza a contar de nuevo
      fallos.set(clave, { n, hasta: n >= maxFallos ? Date.now() + bloqueoMs : 0, visto: Date.now() });
    },
    acierto(clave) { fallos.delete(clave); },
  };
}
