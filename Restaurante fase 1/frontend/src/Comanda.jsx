import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';
import { Modal, btnPrimario, btnSecundario, hora, imprimirTicket } from './ui.jsx';

// Comanda para la cocina: lo que hay que preparar, sin precios, con tamaños, extras y notas bien visibles.
function Contenido({ p }) {
  const lugar = p.tipo === 'domicilio' ? 'A DOMICILIO' : p.tipo === 'llevar' ? 'PARA LLEVAR' : (p.mesa || 'MESA').toUpperCase();
  const linea = <div className="border-t border-dashed border-black my-2" />;
  const unidades = p.items.reduce((s, i) => s + i.cantidad, 0);
  return (
    <div className="w-full text-sm text-black">
      <div className="text-center">
        <p className="text-xl font-extrabold">COMANDA #{p.id}</p>
        <p className="text-base font-extrabold">{lugar}{p.referencia ? ` · ${p.referencia}` : ''}</p>
        <p>{hora(p.creado_en)}{p.atendio ? ` · ${p.atendio}` : ''}</p>
      </div>
      {linea}
      <div className="space-y-2">
        {p.items.map((i) => (
          <div key={i.id}>
            <p className="text-base font-extrabold">{i.cantidad} × {i.nombre}</p>
            {i.opciones && <p className="font-bold pl-3">{i.opciones}</p>}
            {i.nota && <p className="font-extrabold pl-3 uppercase">» {i.nota}</p>}
          </div>
        ))}
      </div>
      {linea}
      <p className="text-center">{unidades === 1 ? '1 producto' : `${unidades} productos`}</p>
    </div>
  );
}

// auto: imprime en cuanto se abre (al crear un pedido)
export default function Comanda({ pedido, onClose, auto = false }) {
  useEffect(() => {
    if (!auto) return;
    const t = setTimeout(imprimirTicket, 300); // espera a que el ticket esté dibujado para medir su largo
    return () => clearTimeout(t);
  }, [auto, pedido.id]);

  return (
    <>
      <Modal titulo={`Comanda del pedido #${pedido.id}`} onClose={onClose} ancho="max-w-sm">
        <div className="rounded-lg border border-borde bg-white p-3 mb-4"><Contenido p={pedido} /></div>
        <div className="flex gap-2 justify-end">
          <button className={btnSecundario} onClick={onClose}>Cerrar</button>
          <button className={btnPrimario} onClick={imprimirTicket}><Printer size={18} aria-hidden="true" /> Imprimir</button>
        </div>
      </Modal>
      {createPortal(<div className="solo-impresion"><Contenido p={pedido} /></div>, document.body)}
    </>
  );
}

