// Prevención de cierres asociados al turno equivocado.
// Consulta únicamente existencia de registros; nunca devuelve ingresos ni datos personales.
import { turnoAnterior } from "./caja.js";
import { local } from "./turno-tiempo.js";

const FUENTES = [
  ["caja_mov", ""],
  ["turno_inicio", ""],
  ["caja_gastos", "AND COALESCE(origen, 'caja') = 'caja'"],
  ["caja_extra", ""],
  ["caja_admin_movs", "AND anulado = 0"]
];

// Un turno anterior con movimientos, sin corte de tablet ni de administración,
// no puede ignorarse silenciosamente al entregar el siguiente.
export async function turnoPrevioSinCorte(env, dia, turno) {
  const anterior = turnoAnterior(dia, turno);
  if (!anterior) return null;
  const partes = [
    "EXISTS (SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?)"
  ];
  const binds = [anterior.dia, anterior.turno];
  const alguna = FUENTES.map(([tabla, extra]) => {
    binds.push(anterior.dia, anterior.turno);
    return `EXISTS (SELECT 1 FROM ${tabla} WHERE dia = ? AND turno = ? ${extra})`;
  });
  const sql = `SELECT CASE WHEN ${partes[0]} THEN 0 WHEN (${alguna.join(" OR ")}) THEN 1 ELSE 0 END AS falta`;
  const r = await env.DB.prepare(sql).bind(...binds).first();
  return Number(r?.falta) === 1 ? anterior : null;
}

// Si el turno recién comenzó, exigir una segunda confirmación explícita.
// No impide corregir cortes ya entregados, y no interpreta cuánto "debería haber".
export function cierreAnticipado(turno, ahora = new Date()) {
  const limites = { "MAÑANA": [6, 14], "TARDE": [14, 22], "NOCHE": [22, 30] };
  const rango = limites[turno];
  if (!rango) return false;
  let h = local(ahora).h;
  if (turno === "NOCHE" && h < 12) h += 24;
  return h >= rango[0] - 0.5 && h < rango[1] - 1;
}

// Autorización administrativa puntual: no sustituye el corte anterior ni sus datos.
// La pareja de turnos debe coincidir exactamente; ninguna autorización es global.
export async function asegurarExcepcionesCorte(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS turno_corte_excepciones (
    dia TEXT NOT NULL, turno TEXT NOT NULL, anterior_dia TEXT NOT NULL, anterior_turno TEXT NOT NULL,
    motivo TEXT NOT NULL, autorizado TEXT NOT NULL,
    PRIMARY KEY(dia,turno,anterior_dia,anterior_turno)
  )`).run();
}
export async function excepcionCortePrevio(env,dia,turno,pendiente) {
  if(!pendiente) return null;
  const anterior=turnoAnterior(dia,turno);
  if(!anterior || anterior.dia!==pendiente.dia || anterior.turno!==pendiente.turno) return null;
  const r=await env.DB.prepare("SELECT motivo,autorizado FROM turno_corte_excepciones WHERE dia=? AND turno=? AND anterior_dia=? AND anterior_turno=?")
    .bind(dia,turno,pendiente.dia,pendiente.turno).first();
  return r ? {...pendiente,motivo:r.motivo,autorizado:r.autorizado} : null;
}
