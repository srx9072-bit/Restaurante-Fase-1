import { useState } from 'react';
import { Download, Upload } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../auth.jsx';
import { Aviso, Campo, Modal, btnPeligro, btnPrimario, btnSecundario, campo, fechaHora, num } from '../ui.jsx';

const NOMBRES = {
  usuarios: 'Usuarios', proveedores: 'Proveedores', clientes: 'Clientes', insumos: 'Ingredientes',
  platos: 'Platos', mesas: 'Mesas', pedidos: 'Pedidos', cajas: 'Turnos de caja', compras: 'Compras',
};
const CLAVE_ULTIMO = 'ultimo_respaldo';

function leerUltimo() {
  try { return localStorage.getItem(CLAVE_ULTIMO); } catch { return null; }
}

export default function Respaldo() {
  const { salir, olvidarEquipo } = useAuth();
  const [ultimo, setUltimo] = useState(leerUltimo);
  const [descargando, setDescargando] = useState(false);
  const [error, setError] = useState('');
  const [archivo, setArchivo] = useState(null); // { nombre, datos }
  const [confirmar, setConfirmar] = useState('');
  const [restaurando, setRestaurando] = useState(false);

  async function descargar() {
    setDescargando(true); setError('');
    try {
      const datos = await api('/respaldo');
      const blob = new Blob([JSON.stringify(datos)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `respaldo-coffee-lovers-${datos.creado_en.slice(0, 10)}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      try { localStorage.setItem(CLAVE_ULTIMO, datos.creado_en); } catch { /* el navegador no guarda datos */ }
      setUltimo(datos.creado_en);
    } catch (e) { setError(e.message); } finally { setDescargando(false); }
  }

  async function elegirArchivo(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setError('');
    try {
      const datos = JSON.parse(await f.text());
      if (datos?.sistema !== 'restaurante' || typeof datos.tablas !== 'object') throw new Error();
      setConfirmar(''); setArchivo({ nombre: f.name, datos });
    } catch {
      setError('Ese archivo no es un respaldo de este sistema.');
    }
  }

  async function restaurar() {
    setRestaurando(true); setError('');
    try {
      await api('/respaldo/restaurar', { method: 'POST', body: { respaldo: archivo.datos, confirmar } });
      // Los usuarios pudieron cambiar: hay que entrar de nuevo con correo y contraseña
      olvidarEquipo(); salir();
    } catch (e) { setError(e.message); setArchivo(null); } finally { setRestaurando(false); }
  }

  const diasDesde = ultimo ? Math.floor((Date.now() - new Date(ultimo).getTime()) / 86400000) : null;

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h2 className="text-3xl font-bold">Respaldo</h2>
        <p className="text-tenue text-lg">Una copia de toda la información en un archivo, por si el servidor falla o cuando se mude el sistema a otro lugar.</p>
      </div>
      <Aviso tipo="error">{error}</Aviso>

      <section className="bg-white border border-borde rounded-xl p-5 space-y-3">
        <h3 className="text-xl font-extrabold">Descargar respaldo</h3>
        <p className="text-tenue">Incluye carta, inventario, pedidos, cajas, compras, clientes, proveedores y usuarios. Guárdalo en un lugar seguro (USB, Google Drive) y no lo compartas: tiene los datos del negocio.</p>
        <p className={diasDesde === null || diasDesde >= 7 ? 'font-bold text-aji' : 'text-tenue'}>
          {ultimo
            ? `Último respaldo desde este navegador: ${fechaHora(ultimo)}${diasDesde >= 7 ? `, hace ${diasDesde} días` : ''}.`
            : 'Todavía no has descargado un respaldo desde este navegador.'}
          {' '}Lo recomendable es uno por semana.
        </p>
        <button className={btnPrimario} onClick={descargar} disabled={descargando}>
          <Download size={20} aria-hidden="true" /> {descargando ? 'Preparando...' : 'Descargar respaldo'}
        </button>
      </section>

      <section className="bg-white border border-borde rounded-xl p-5 space-y-3">
        <h3 className="text-xl font-extrabold">Restaurar desde un respaldo</h3>
        <p className="text-tenue">Reemplaza <b className="text-tinta">toda</b> la información actual por la del archivo. Lo que se haya hecho después de ese respaldo se pierde. Úsalo solo para recuperar el sistema o al mudarlo a otro servidor.</p>
        <label className={`${btnSecundario} cursor-pointer w-fit`}>
          <Upload size={20} aria-hidden="true" /> Elegir archivo de respaldo
          <input type="file" accept=".json,application/json" className="sr-only" onChange={elegirArchivo} />
        </label>
      </section>

      {archivo && (
        <Modal titulo="¿Restaurar este respaldo?" onClose={() => setArchivo(null)}>
          <div className="space-y-4">
            <p><b>{archivo.nombre}</b>{archivo.datos.creado_en && <>, creado el {fechaHora(archivo.datos.creado_en)}</>}.</p>
            <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              {Object.entries(NOMBRES).map(([t, n]) => (
                <li key={t} className="flex justify-between border-b border-borde py-1"><span>{n}</span><b>{num(archivo.datos.tablas[t]?.length || 0)}</b></li>
              ))}
            </ul>
            <Aviso tipo="error">Se borrará todo lo que hay ahora en el sistema y se reemplazará por esto. Después tendrás que entrar de nuevo con correo y contraseña.</Aviso>
            <Campo etiqueta='Para confirmar, escribe RESTAURAR'>
              <input className={campo} value={confirmar} onChange={(e) => setConfirmar(e.target.value.toUpperCase())} autoFocus />
            </Campo>
            <div className="flex justify-end gap-2">
              <button className={btnSecundario} onClick={() => setArchivo(null)}>Cancelar</button>
              <button className={btnPeligro} disabled={confirmar !== 'RESTAURAR' || restaurando} onClick={restaurar}>
                {restaurando ? 'Restaurando...' : 'Restaurar'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
