// Continuidad operativa: un bloqueo de tablet no es un corte contable.
import { ventanaTurno, local, sumaDias, turnoEnCurso, diaDeTurno } from "./turno-tiempo.js";
export async function asegurarContinuidad(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS turno_cierre_incidencias (
    dia TEXT NOT NULL, turno TEXT NOT NULL, persona TEXT NOT NULL, desde TEXT NOT NULL,
    detectado TEXT NOT NULL, motivo TEXT NOT NULL, PRIMARY KEY(dia,turno,persona,desde)
  )`).run();
}
// El horario no cierra turnos ni modifica sesiones; el registro histórico se conserva.
export async function liberarTurnoVencido(env, ahora=Date.now()) {
  return false;
}
export async function cortesPendientes(env, ahora=Date.now()) {
  const desde=sumaDias(local(new Date(ahora)).dia,-400);
  const fuentes=[
    ["caja_mov",""],["turno_inicio",""],["caja_gastos","AND COALESCE(origen,'caja')='caja'"],
    ["caja_extra",""],["caja_admin_movs","AND anulado=0"],["turno_cierre_incidencias",""]
  ];
  // D1 limita los términos UNION. Consultas independientes, sin alterar registros.
  const resultados=await Promise.all(fuentes.map(([tabla,extra])=>env.DB.prepare(
    `SELECT DISTINCT p.dia,p.turno FROM ${tabla} p WHERE p.dia>=? AND p.turno IN ('MAÑANA','TARDE','NOCHE') ${extra}
    AND NOT EXISTS(SELECT 1 FROM turno_cortes c WHERE c.dia=p.dia AND c.turno=p.turno)`
  ).bind(desde).all()));
  const unicos=new Map();
  for(const r of resultados) for(const p of r.results) unicos.set(p.dia+"|"+p.turno,p);
  const ordenTurnos=["MAÑANA","TARDE","NOCHE"];
  const r={results:[...unicos.values()].sort((a,b)=>b.dia.localeCompare(a.dia)||ordenTurnos.indexOf(b.turno)-ordenTurnos.indexOf(a.turno))};
  const fecha=new Date(ahora), turno=turnoEnCurso(fecha), dia=diaDeTurno(turno,fecha), orden=["MAÑANA","TARDE","NOCHE"];
  return r.results.filter(x=>x.dia<dia || x.dia===dia && orden.indexOf(x.turno)<orden.indexOf(turno));
}
