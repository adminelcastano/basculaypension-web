import { ventanaTurno } from "./turno-tiempo.js";

// Registro independiente de caja. No contiene PIN, cookies ni importes.
export async function asegurarRegistroSesiones(env) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS turno_sesiones (
    id TEXT PRIMARY KEY, persona TEXT NOT NULL, dia TEXT NOT NULL, turno TEXT NOT NULL,
    desde INTEGER NOT NULL, vence INTEGER NOT NULL, fin INTEGER, motivo TEXT)`).run();
  await env.DB.prepare("CREATE INDEX IF NOT EXISTS turno_sesiones_pendientes ON turno_sesiones(fin, vence)").run();
}
export async function vencerSesiones(env, ahora=Date.now()) {
  await asegurarRegistroSesiones(env);
  await env.DB.prepare("UPDATE turno_sesiones SET fin=vence, motivo='seguridad' WHERE fin IS NULL AND vence<=?").bind(ahora).run();
}
export function cierreSesionSQL(env, id, motivo, ahora=Date.now()) {
  return env.DB.prepare("UPDATE turno_sesiones SET fin=CASE WHEN vence<=? THEN vence ELSE ? END, motivo=CASE WHEN vence<=? THEN 'seguridad' ELSE ? END WHERE id=? AND fin IS NULL")
    .bind(ahora,ahora,ahora,motivo,id);
}
export function cierrePersonaSQL(env, persona, motivo, ahora=Date.now()) {
  return env.DB.prepare("UPDATE turno_sesiones SET fin=CASE WHEN vence<=? THEN vence ELSE ? END, motivo=CASE WHEN vence<=? THEN 'seguridad' ELSE ? END WHERE persona=? AND fin IS NULL")
    .bind(ahora,ahora,ahora,motivo,persona);
}

// Sesiones firmadas de Turno; sin estado de usuario global ni divulgación de tokens.
// Las validaciones JWT/Cloudflare Access siguen a cargo del Worker antes de llegar aquí.
export function crearSesionesTurno({ crypto, enc, hex, b64u, deB64u, SESION_HORAS, igual, TURNOS, avatarValido, AVATARES, urlAvatar, leerPrefs }) {
let secretoCache = null;
async function secreto(env) {
  if (secretoCache) return secretoCache;
  let s = await env.FILES.get("turno:secreto");
  if (!s) { s = hex(crypto.getRandomValues(new Uint8Array(32))); await env.FILES.put("turno:secreto", s); }
  return (secretoCache = s);
}
async function firmar(env, datos) {
  const llave = await crypto.subtle.importKey("raw", enc.encode(await secreto(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", llave, enc.encode(datos)));
}
async function crearSesion(env, persona, turno, dia) {
  // La sal del PIN va en la sesión: si se cambia el PIN, las sesiones abiertas dejan de valer
  const ahora=Date.now(), v=ventanaTurno(dia,turno);
  if(!v || !TURNOS.includes(turno)) return null;
  const id=crypto.randomUUID(), vence=ahora+SESION_HORAS*3600e3;
  const datos = b64u(JSON.stringify({ p: persona.clave, t: turno, d: dia, s: persona.pin_sal.slice(0, 8), g: persona.ses_gen || 0, e: vence, id }));
  // Un turno operativo no bloquea otro. Evitar simultaneidad de dos encargados en el mismo corte.
  const apertura=await env.DB.prepare("INSERT INTO turno_sesiones(id,persona,dia,turno,desde,vence) SELECT ?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM turno_sesiones WHERE dia=? AND turno=? AND persona<>? AND fin IS NULL AND vence>?)").bind(id,persona.clave,dia,turno,ahora,vence,dia,turno,persona.clave,ahora).run();
  if(!(apertura.meta?.changes ?? apertura.changes)) return null;
  return datos + "." + await firmar(env, datos);
}
function leerCookie(cab, nombre) {
  for (const p of (cab || "").split(/;\s*/)) { const i = p.indexOf("="); if (i > 0 && p.slice(0, i) === nombre) return p.slice(i + 1); }
  return "";
}
async function sesionActual(request, env) {
  const token = leerCookie(request.headers.get("Cookie"), "turno_ses");
  const [datos, firma] = token.split(".");
  if (!datos || !firma || !igual(firma, await firmar(env, datos))) return null;
  let s; try { s = JSON.parse(deB64u(datos)); } catch { return null; }
  const ahora=Date.now(), v=ventanaTurno(s.d,s.t);
  // Las cookies del formato anterior necesitan un nuevo PIN una sola vez.
  if (!s.id || !s.e || !v || !TURNOS.includes(s.t)) return null;
  if (s.e<=ahora) {
    await cierreSesionSQL(env,s.id,"seguridad",ahora).run();
    return null;
  }
  const registro=await env.DB.prepare("SELECT persona,dia,turno,vence,fin FROM turno_sesiones WHERE id=?").bind(s.id).first();
  if(!registro || registro.fin!==null || registro.persona!==s.p || registro.dia!==s.d || registro.turno!==s.t || registro.vence!==s.e) return null;
  const persona = await env.DB.prepare("SELECT clave, nombre, pin_sal, activo, avatar, avatar_base, foto_ver, prefs, ses_gen FROM turno_personas WHERE clave = ?").bind(s.p).first();
  if (!persona || !persona.activo || !persona.pin_sal || persona.pin_sal.slice(0, 8) !== s.s) return null;
  if ((s.g || 0) !== (persona.ses_gen || 0)) return null;
  const resultado = { fin_turno:v.fin, vence_sesion:s.e, servidor_ahora:ahora, persona: persona.clave, nombre: persona.nombre || persona.clave, avatar: avatarValido(persona.avatar), avatar_base: Object.hasOwn(AVATARES, persona.avatar_base) ? persona.avatar_base : null, avatar_url: urlAvatar(persona), tiene_foto: !!persona.foto_ver, prefs: leerPrefs(persona.prefs), turno: s.t, dia: s.d };
  // El identificador interno no debe viajar en /estado ni en respuestas.
  Object.defineProperty(resultado,"sid",{value:s.id});
  return resultado;
}
const cookie = (valor, maxAge) => `turno_ses=${valor}; Path=/turno; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

  return { secreto, firmar, crearSesion, leerCookie, sesionActual, cookie };
}
