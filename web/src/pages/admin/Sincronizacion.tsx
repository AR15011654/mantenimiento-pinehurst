import { useCallback, useEffect, useState } from 'react';
import { fechaHora, supabase } from '../../lib';
import { Aviso } from '../../ui';

type Corrida = { id: number; creado_en: string; estado: 'aplicada' | 'detenida'; mensaje: string | null; resumen: Record<string, number> };
type Fila = { id: number; accion: 'revision' | 'error'; asset_id: string | null; serie: string | null; mensaje: string | null };

// Corre a diario a las 2:17 a. m.; más de 26 horas sin correr significa que falló.
const HORAS_MAX = 26;

// El servidor guarda «Detenida: habría 40 bajas y el máximo permitido es 25. No se cambió nada…»; se muestra solo la causa.
function motivo(m: string | null) {
  const t = (m ?? '').replace(/^Detenida: /, '').split(/[.;] /)[0].replace(/\.$/, '');
  return t ? t[0].toUpperCase() + t.slice(1) + '.' : '';
}

/** Estado de la actualización diaria de máquinas desde el Módulo 2 (Pinehurst Maquinaria). Solo lectura. */
export default function Sincronizacion() {
  const [corridas, setCorridas] = useState<Corrida[] | null>(null);
  const [ultimaBuena, setUltimaBuena] = useState<Corrida | null>(null);
  const [filas, setFilas] = useState<Fila[]>([]);
  const [fallo, setFallo] = useState(false);

  const cargar = useCallback(async () => {
    setFallo(false);
    const campos = 'id, creado_en, estado, mensaje, resumen';
    const [c, b] = await Promise.all([
      supabase.from('sincronizaciones').select(campos).neq('estado', 'simulada').order('id', { ascending: false }).limit(7),
      supabase.from('sincronizaciones').select(campos).eq('estado', 'aplicada').order('id', { ascending: false }).limit(1),
    ]);
    if (c.error || b.error) { setFallo(true); return; }
    const buena = ((b.data ?? []) as Corrida[])[0] ?? null;
    if (buena) {
      const f = await supabase.from('sincronizacion_filas').select('id, accion, asset_id, serie, mensaje')
        .eq('sincronizacion_id', buena.id).in('accion', ['error', 'revision']).order('accion').order('asset_id').limit(200);
      if (f.error) { setFallo(true); return; }
      setFilas((f.data ?? []) as Fila[]);
    }
    setUltimaBuena(buena);
    setCorridas((c.data ?? []) as Corrida[]);
  }, []);
  useEffect(() => { cargar(); }, [cargar]);

  const ultima = corridas?.[0];
  const atrasada = !ultima || Date.now() - new Date(ultima.creado_en).getTime() > HORAS_MAX * 3600_000;
  const r = ultimaBuena?.resumen ?? {};

  return (
    <section className="tarjeta">
      <h2>Actualización de máquinas desde el Módulo 2</h2>
      {fallo && <Aviso tipo="error" onReintentar={cargar}>No se pudo leer el estado de la actualización.</Aviso>}
      {!fallo && !corridas && <p className="nota">Cargando…</p>}
      {!fallo && corridas && <>
        {atrasada
          ? <Aviso tipo="error"><b>No corrió anoche.</b> <span>Las máquinas pueden estar desactualizadas. Avise a quien administra el sistema.</span></Aviso>
          : ultima.estado === 'detenida'
            ? <Aviso tipo="error"><b>Se detuvo y no aplicó ningún cambio.</b> <span>{motivo(ultima.mensaje)}</span> <span>Se repetirá cada noche hasta que alguien lo revise.</span></Aviso>
            : (r.error ?? 0) > 0
              ? <Aviso tipo="alerta"><b>Se actualizó, pero hubo máquinas con error.</b></Aviso>
              : <Aviso tipo="ok"><b>Al día.</b></Aviso>}
        <p className="nota"><span>Última actualización aplicada:</span> <b>{ultimaBuena ? fechaHora(ultimaBuena.creado_en) : '—'}</b></p>
        {ultimaBuena && <p className="nota">
          <span>Cambiadas</span> {r.cambio ?? 0} · <span>Nuevas</span> {r.nueva ?? 0} · <span>Bajas</span> {r.baja ?? 0} · <span>Por revisar</span> {r.revision ?? 0} · <span>Con error</span> {r.error ?? 0}
        </p>}
        {filas.length > 0 && <details>
          <summary><span>Máquinas que no se actualizaron</span> ({filas.length})</summary>
          <p className="nota">Corrija el código en el Módulo 2; se aplican en la siguiente actualización.</p>
          <div className="tabla-scroll alto"><table className="tabla">
            <thead><tr><th>Asset ID</th><th>Serie</th><th>Motivo</th></tr></thead>
            <tbody>{filas.map(f => <tr key={f.id}><td data-sin-traducir>{f.asset_id ?? '—'}</td><td data-sin-traducir>{f.serie ?? '—'}</td><td>{f.mensaje}</td></tr>)}</tbody>
          </table></div>
        </details>}
        {corridas.length > 0 && <details>
          <summary>Últimas corridas</summary>
          <ul className="lista-simple">{corridas.map(c => <li key={c.id}>{fechaHora(c.creado_en)} · <b>{c.estado === 'aplicada' ? 'Aplicada' : 'Detenida'}</b></li>)}</ul>
        </details>}
      </>}
    </section>
  );
}
