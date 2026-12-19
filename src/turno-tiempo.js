// Cálculo del día operativo y turno, sin sesión ni acceso a base de datos.
export const TZ = "America/Mexico_City";
// Hora local en México (sin horario de verano)
export function local(ahora = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    .formatToParts(ahora).map(x => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, h: Number(p.hour) + Number(p.minute) / 60 };
}
export const sumaDias = (dia, n) => { const d = new Date(dia + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// Turno sugerido al entrar: el que empieza en los próximos 30 minutos ya cuenta
export function turnoSugerido(ahora = new Date()) {
  const { h } = local(ahora);
  const x = (h + 0.5) % 24;
  return x >= 6 && x < 14 ? "MAÑANA" : x >= 14 && x < 22 ? "TARDE" : "NOCHE";
}
// Día del corte para el turno elegido (la noche que pasa de medianoche es del día anterior)
export function diaDeTurno(turno, ahora = new Date()) {
  const { dia, h } = local(ahora);
  if (turno === "NOCHE" && h < 12) return sumaDias(dia, -1);
  return dia;
}


// Horarios operativos de Tapachula. La noche pertenece al día en que comienza.
// Se admiten entradas 30 minutos antes y solo corte durante los 15 minutos de entrega.
export function ventanaTurno(dia, turno) {
  const horas = {"MAÑANA":[6,14],"TARDE":[14,22],"NOCHE":[22,30]}[turno];
  if (!horas || !/^\d{4}-\d{2}-\d{2}$/.test(dia)) return null;
  const base = Date.parse(dia+"T00:00:00Z");
  if (!Number.isFinite(base) || new Date(base).toISOString().slice(0,10)!==dia) return null;
  // Convertir hora civil local a instante UTC usando la zona del proyecto.
  const instante = h => {
    const objetivo = base + h*3600e3;
    let n = objetivo;
    for(let i=0;i<3;i++){
      const x = local(new Date(n));
      n += objetivo - (Date.parse(x.dia+"T00:00:00Z")+x.h*3600e3);
    }
    return n;
  };
  const inicio = instante(horas[0]), fin = instante(horas[1]);
  return {inicio:inicio-30*60e3, aviso:fin-15*60e3, fin, vence:fin+15*60e3};
}
export function faseTurno(dia, turno, ahora=Date.now()) {
  const v=ventanaTurno(dia,turno);
  return !v || ahora < v.inicio || ahora >= v.vence ? "fuera" : ahora >= v.fin ? "entrega" : "normal";
}

// Sugerencia de la tablet: turno que realmente está trabajando, no el siguiente anticipado.
export function turnoEnCurso(ahora=new Date()) {
  const {h}=local(ahora);
  return h>=6 && h<14?"MAÑANA":h>=14 && h<22?"TARDE":"NOCHE";
}
