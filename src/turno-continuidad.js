// Continuidad operativa: un bloqueo de tablet no es un corte contable.
import { ventanaTurno, local, sumaDias, turnoEnCurso, diaDeTurno } from "./turno-tiempo.js";
export async function asegurarContinuidad(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS turno_cierre_incidencias (
    dia TEXT NOT NULL, turno TEXT NOT NULL, persona TEXT NOT NULL, desde TEXT NOT NULL,
    detectado TEXT NOT NULL, motivo TEXT NOT NULL, PRIMARY KEY(dia,turno,persona,desde)
  )`).run();
}
// Liberar al fin del horario ordinario, sin revocar la ventana de entrega de 15 min.
// La condición exacta protege un turno nuevo abierto concurrentemente.
export async function liberarTurnoVencido(env, ahora=Date.now()) {
  const ab=await env.DB.prepare("SELECT persona,dia,turno,desde FROM turno_abierto WHERE id=1").first();
  if(!ab)return false;
  const v=ventanaTurno(ab.dia,ab.turno);
  if(!v || ahora<v.fin)return false;
  const args=[ab.persona,ab.dia,ab.turno,ab.desde];
  const exacto="id=1 AND persona=? AND dia=? AND turno=? AND desde=?";
  const r=await env.DB.batch([
    env.DB.prepare(`INSERT OR IGNORE INTO turno_cierre_incidencias(dia,turno,persona,desde,detectado,motivo)
      SELECT dia,turno,persona,desde,?,'fin_horario_sin_corte' FROM turno_abierto WHERE ${exacto}
      AND NOT EXISTS(SELECT 1 FROM turno_cortes c WHERE c.dia=turno_abierto.dia AND c.turno=turno_abierto.turno)`).bind(new Date(ahora).toISOString(),...args),
    env.DB.prepare(`DELETE FROM turno_abierto WHERE ${exacto}`).bind(...args)
  ]);
  return (r[1]?.meta?.changes||0)>0;
}
export async function cortesPendientes(env, ahora=Date.now()) {
  const desde=sumaDias(local(new Date(ahora)).dia,-400);
  const fuentes=[
    ["caja_mov",""],["turno_inicio",""],["caja_gastos","AND COALESCE(origen,'caja')='caja'"],
    ["caja_extra",""],["caja_admin_movs","AND anulado=0"],["turno_cierre_incidencias",""]
  ];
  const sql=fuentes.map(([tabla,extra])=>`SELECT dia,turno FROM ${tabla} WHERE dia>=? AND turno IN ('MAÑANA','TARDE','NOCHE') ${extra}`).join(" UNION ");
  const r=await env.DB.prepare(`SELECT p.dia,p.turno FROM (${sql}) p WHERE NOT EXISTS(SELECT 1 FROM turno_cortes c WHERE c.dia=p.dia AND c.turno=p.turno)
    ORDER BY p.dia DESC, CASE p.turno WHEN 'NOCHE' THEN 3 WHEN 'TARDE' THEN 2 ELSE 1 END DESC`).bind(...fuentes.map(()=>desde)).all();
  const fecha=new Date(ahora), turno=turnoEnCurso(fecha), dia=diaDeTurno(turno,fecha), orden=["MAÑANA","TARDE","NOCHE"];
  return r.results.filter(x=>x.dia<dia || x.dia===dia && orden.indexOf(x.turno)<orden.indexOf(turno));
}
