import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode, Html5QrcodeSupportedFormats as F } from 'html5-qrcode';

// QR y códigos de barras comunes (gafetes, etiquetas de repuestos, códigos de proveedor).
const FORMATOS = [F.QR_CODE, F.CODE_128, F.CODE_39, F.CODE_93, F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.ITF, F.CODABAR, F.DATA_MATRIX, F.PDF_417];

// Solo una cámara a la vez en toda la app: abrir un lector cierra el que estuviera abierto.
let cerrarActivo: (() => Promise<void>) | null = null;

export function IconoQR() {
  return (
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="currentColor">
      <path d="M3 3h7v7H3V3zm2 2v3h3V5H5zm9-2h7v7h-7V3zm2 2v3h3V5h-3zM3 14h7v7H3v-7zm2 2v3h3v-3H5zm9-2h3v3h-3v-3zm4 0h3v3h-3v-3zm-4 4h3v3h-3v-3zm4 0h3v3h-3v-3z" />
    </svg>
  );
}

/** Botón que abre la cámara y devuelve el texto leído (QR o código de barras). Con `icono` se muestra como botón cuadrado junto a un campo. */
export default function LectorQR({ onLeido, texto = 'Escanear QR', icono = false, disabled = false }:
  { onLeido: (t: string) => void; texto?: string; icono?: boolean; disabled?: boolean }) {
  const [abierto, setAbierto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useRef('qr-' + Math.random().toString(36).slice(2));
  // La función del padre cambia en cada render; se guarda en una referencia para que la cámara
  // NO se reinicie cada vez que la pantalla se vuelve a dibujar (eso dejaba el lector congelado sin leer).
  const alLeer = useRef(onLeido);
  alLeer.current = onLeido;

  useEffect(() => {
    if (!abierto) return;
    let vivo = true;
    let leido = false;
    let iniciado = false;
    setError(null);
    const lector = new Html5Qrcode(id.current, { verbose: false, formatsToSupport: FORMATOS,
      experimentalFeatures: { useBarCodeDetectorIfSupported: true } });
    const detener = async () => {
      try { if (iniciado && lector.isScanning) await lector.stop(); } catch { /* ignorar */ }
      try { lector.clear(); } catch { /* ignorar */ }
    };
    const cerrarEste = async () => { vivo = false; await detener(); setAbierto(false); };
    if (cerrarActivo) cerrarActivo();
    cerrarActivo = cerrarEste;

    // Recuadro ancho para que quepan los códigos de barras de los gafetes; sigue sirviendo para QR.
    const recuadro = (w: number, h: number) => ({ width: Math.max(200, Math.floor(w * 0.9)), height: Math.max(140, Math.floor(Math.min(h, w) * 0.6)) });
    const config = { fps: 15, qrbox: recuadro, disableFlip: false };
    const exito = (t: string) => {
      if (leido || !vivo) return;
      leido = true;
      if (navigator.vibrate) try { navigator.vibrate(80); } catch { /* ignorar */ }
      const valor = t.trim();
      cerrarEste().finally(() => alLeer.current(valor));
    };
    (async () => {
      try {
        await lector.start({ facingMode: 'environment' }, config, exito, () => {});
        iniciado = true;
      } catch (e1) {
        // Algunos equipos (laptops, tablets) no tienen cámara trasera: se usa la primera disponible.
        try {
          const camaras = await Html5Qrcode.getCameras();
          if (!camaras.length) throw e1;
          await lector.start(camaras[camaras.length - 1].id, config, exito, () => {});
          iniciado = true;
        } catch (e) {
          if (!vivo) return;
          const n = (e as { name?: string })?.name ?? String(e);
          setError(!window.isSecureContext ? 'La cámara requiere https. Escriba el código.'
            : /NotAllowed|Permission/i.test(n) ? 'Permiso de cámara denegado. Escriba el código o habilite la cámara en el navegador.'
            : /NotReadable|TrackStart/i.test(n) ? 'La cámara está ocupada por otra aplicación. Ciérrela y vuelva a intentar.'
            : 'No se pudo abrir la cámara. Escriba el código.');
          vivo = false; setAbierto(false);
          return;
        }
      }
      if (!vivo) await detener();   // se cerró mientras arrancaba
    })();

    return () => {
      vivo = false;
      if (cerrarActivo === cerrarEste) cerrarActivo = null;
      detener();
    };
  }, [abierto]);

  return (
    <>
      {icono
        ? <button type="button" className="btn-qr" disabled={disabled} aria-label={abierto ? 'Cerrar cámara' : texto}
            onClick={() => setAbierto(a => !a)}>{abierto ? '✕' : <IconoQR />}</button>
        : <button type="button" className="btn btn-sec" disabled={disabled} onClick={() => setAbierto(a => !a)}>{abierto ? 'Cerrar cámara' : texto}</button>}
      {abierto && <div id={id.current} className="lector activo" />}
      {abierto && <span className="nota lector-nota">Acerque el gafete o el código a la cámara, bien iluminado y dentro del recuadro.</span>}
      {error && <div className="aviso aviso-alerta">{error}</div>}
    </>
  );
}
