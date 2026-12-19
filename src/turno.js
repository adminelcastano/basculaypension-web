import { crearSesionesTurno, asegurarRegistroSesiones, vencerSesiones, cierreSesionSQL, cierrePersonaSQL } from "./turno-sesion.js";
import CSS_TURNO from "./turno-estilos.css";
import { crearPinTurno } from "./turno-pin.js";
import { TZ, local, sumaDias, turnoSugerido, turnoEnCurso, diaDeTurno, ventanaTurno, faseTurno } from "./turno-tiempo.js";
import { turnoPrevioSinCorte, cierreAnticipado, asegurarExcepcionesCorte, excepcionCortePrevio } from "./turno-cierre-prevencion.js";
import { asegurarContinuidad, liberarTurnoVencido, cortesPendientes } from "./turno-continuidad.js";
export { turnoSugerido, diaDeTurno };
import { guardarArchivo, leerArchivo, borrarArchivo } from "./fotos.js";
import { leerPerfilAdmin, servirFotoAdmin } from "./perfil-admin.js";
import AV1 from "./avatares/a1.webp";
import AV2 from "./avatares/a2.webp";
import AV3 from "./avatares/a3.webp";
import AV4 from "./avatares/a4.webp";
import AV5 from "./avatares/a5.webp";
// Tablet del encargado de turno (/turno).
// Doble candado: Cloudflare Access (cuenta entrada@ o la de administración) y, encima,
// cada encargado entra con su PIN de 4 dígitos. Todo lo que captura queda a su nombre.
//
// Secciones: inicio (resumen y acciones rápidas: gasto, ingreso extra, incidencia, aviso, corte),
// avisos y tareas (avisos de ida y vuelta con la administración y entre encargados; tareas con informe),
// incidencias abiertas de todos los turnos y corte ciego (el encargado no ve cuánto debería haber).

import { clavePublica, suscribir, desuscribir, notificar, swPush } from "./push.js";
import { repetirTarea, lugarSugerido, asegurarEsquemaAgenda, insertarItem, validarItem, ABIERTO, AREAS, normalizarPara, avisoParaEncargado, listaFotos, errorDestinatariosCastagram } from "./agenda.js";
import { idOperacionCastagram, asegurarEsquemaAvisos, fotoAvisoPermitida, resumenConversaciones, conversacion, marcarVisto, comentar, enterarComentario } from "./avisos.js";
import { permisoFotoTurno } from "./foto-acceso-turno.js";
// El intérprete de fechas en lenguaje natural es el mismo del panel (se toma de su código y se inserta en la página)
import AGENDA_JS from "./panel/cliente/07-agenda.js";
const INTERPRETAR = AGENDA_JS.slice(AGENDA_JS.indexOf("// <interpretar>"), AGENDA_JS.indexOf("// </interpretar>"));
import { asegurarEsquemaCategorias, resolverCategoria, adivinarCategoria, listaCategorias } from "./categorias.js";
import { asegurarEsquemaCaja, mesActual, TURNOS, unirConteos, calcularCortes, CONCEPTOS_EXTRA, cuentaComoIngreso, leerRetiros, turnoAnterior, idAumentoInicio, totalCambioInicio, guardarCambioInicio, guardarMovimientoAdminCaja, anularMovimientoAdminCaja } from "./caja.js";


const PERSONAS_INICIALES = ["JDOM", "JESC", "JOESC", "JURB", "ERI"];
const SESION_HORAS = 14;
const MAX_FALLAS = 5, BLOQUEO_MIN = 15;
// Fotos de la tablet: máximo 1.5 MB; pasan a Drive y viven lo mismo que su registro
const FOTO_MAX = 1_500_000;
// Avatares que la administración asigna a cada encargado (sección Turno del panel)
const AVATARES = { a1: AV1, a2: AV2, a3: AV3, a4: AV4, a5: AV5 };
const avatarValido = v => (Object.hasOwn(AVATARES, v) || v === "foto" ? v : null);
// Personalización que cada encargado elige en "Mi perfil" (se guarda en su registro y lo sigue en cualquier tablet)
export const ACENTOS = { amarillo: "#ffcc00", naranja: "#ff9f0a", rosa: "#ff8fc7", morado: "#b69cff", azul: "#64d2ff", turquesa: "#2dd4bf" };
const LETRAS = ["normal", "grande", "muy-grande"];
const FOTO_PERFIL_MAX = 200_000;
function leerPrefs(v) {
  let p = {}; try { p = JSON.parse(v || "{}") || {}; } catch {}
  return { acento: Object.hasOwn(ACENTOS, p.acento) ? p.acento : "amarillo", letra: LETRAS.includes(p.letra) ? p.letra : "normal", apodo: texto(p.apodo, 20) };
}
// Nombre visible de perfil para CASTAGRAM; conserva el alias elegido y normaliza
// la inicial sin alterar la clave, el PIN ni los datos guardados en D1.
function nombrePerfil(p) {
  const nombre = leerPrefs(p.prefs).apodo || p.nombre || p.clave;
  return nombre.charAt(0).toLocaleUpperCase("es-MX") + nombre.slice(1);
}
// Dirección de la imagen de perfil (galería o foto propia); base distinta para la tablet y el panel
function urlAvatar(p, panel) {
  const a = avatarValido(p.avatar);
  if (!a) return null;
  if (a === "foto") return p.foto_ver ? (panel ? `/panel/api/turno/avatar/p/${encodeURIComponent(p.clave)}/${p.foto_ver}` : `/turno/avatar/p/${encodeURIComponent(p.clave)}/${p.foto_ver}.jpg`) : null;
  return panel ? `/panel/api/turno/avatar/${a}` : `/turno/avatar/${a}.webp`;
}
// Imagen de perfil por clave (para acompañar avisos, incidencias, cortes...). "admin" usa el logo de la pensión;
// sin imagen asignada se dibuja un círculo con las iniciales.
async function servirAvatarDe(env, clave, urlBase) {
  clave = String(clave || "").toUpperCase();
  if (clave === "ADMIN") return servirFotoAdmin(env);
  if (!/^[A-ZÑ0-9]{1,12}$/.test(clave)) return new Response("No encontrado", { status: 404 });
  const p = await env.DB.prepare("SELECT clave, avatar, foto_ver FROM turno_personas WHERE clave = ?").bind(clave).first();
  const a = p && avatarValido(p.avatar);
  let r;
  if (a === "foto" && p.foto_ver) r = await servirFotoPerfil(env, clave);
  else if (a && a !== "foto") r = servirAvatar(a);
  if (r && r.ok) { const h = new Headers(r.headers); h.set("Cache-Control", "private, max-age=300"); return new Response(r.body, { headers: h }); }
  const ini = clave.slice(0, 2);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#2a2a2d"/><text x="32" y="40" text-anchor="middle" font-family="system-ui,sans-serif" font-size="22" font-weight="800" fill="#d2d2d7">${ini}</text></svg>`;
  return new Response(svg, { headers: { "Content-Type": "image/svg+xml", "Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff" } });
}
async function servirFotoPerfil(env, clave) {
  const v = await env.FILES.get("perfil:" + String(clave || "").toUpperCase(), { type: "arrayBuffer" });
  if (!v) return new Response("No encontrado", { status: 404 });
  return new Response(v, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=2592000, immutable", "X-Content-Type-Options": "nosniff" } });
}
export function servirAvatar(id) {
  const datos = Object.hasOwn(AVATARES, id) ? AVATARES[id] : null;
  if (!datos) return new Response("No encontrado", { status: 404 });
  return new Response(datos, { headers: { "Content-Type": "image/webp", "Cache-Control": "private, max-age=2592000, immutable", "X-Content-Type-Options": "nosniff" } });
}
const CONCEPTOS = ["Agua", "Limpieza", "Papelería", "Refacción", "Comida de turno", "Gasolina", "Otro"];

const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra } });
const texto = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
// Montos capturados: solo dígitos con hasta 2 decimales (no "1e4" ni negativos)
const numero = v => { const t = String(v ?? "").replace(/[$,\s]/g, ""); return /^\d{1,9}(\.\d{1,2})?$/.test(t) ? Number(t) : NaN; };
const enc = new TextEncoder();
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const b64u = s => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deB64u = s => atob(s.replace(/-/g, "+").replace(/_/g, "/"));


// ---------------------------------------------------------------------------
// Esquema
// ---------------------------------------------------------------------------
let listo = false;
export async function asegurarEsquemaTurno(env) {
  if (listo) return;
  await asegurarEsquemaAgenda(env);
  await asegurarEsquemaCaja(env);
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS turno_personas (
    clave TEXT PRIMARY KEY, nombre TEXT, pin_hash TEXT, pin_sal TEXT, activo INTEGER NOT NULL DEFAULT 1,
    fallas INTEGER NOT NULL DEFAULT 0, bloqueado_hasta TEXT, ultimo_acceso TEXT, creado TEXT NOT NULL)`).run();
  const colsP = new Set((await env.DB.prepare("PRAGMA table_info(turno_personas)").all()).results.map(c => c.name));
  for (const col of ["avatar", "avatar_base", "foto_ver", "prefs", "colaborador"]) if (!colsP.has(col)) await env.DB.prepare(`ALTER TABLE turno_personas ADD COLUMN ${col} TEXT`).run();
  // Generación de sesión: la administración la sube para cerrar la sesión abierta de alguien
  if (!colsP.has("ses_gen")) await env.DB.prepare("ALTER TABLE turno_personas ADD COLUMN ses_gen INTEGER NOT NULL DEFAULT 0").run();
  // Avatares asignados antes de existir el "avatar base"
  await env.DB.prepare("UPDATE turno_personas SET avatar_base = avatar WHERE avatar_base IS NULL AND avatar IN ('a1','a2','a3','a4','a5')").run();
  // Turno abierto sin corte: mientras exista, nadie más puede entrar a otro turno (una sola fila)
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS turno_abierto (id INTEGER PRIMARY KEY CHECK (id = 1), persona TEXT NOT NULL, dia TEXT NOT NULL, turno TEXT NOT NULL, desde TEXT NOT NULL)").run();
  const n = (await env.DB.prepare("SELECT COUNT(*) n FROM turno_personas").first()).n;
  if (!n) {
    const ahora = new Date().toISOString();
    await env.DB.batch(PERSONAS_INICIALES.map(c => env.DB.prepare("INSERT OR IGNORE INTO turno_personas (clave, nombre, creado) VALUES (?, ?, ?)").bind(c, c, ahora)));
  }
  await asegurarRegistroSesiones(env);
  await asegurarExcepcionesCorte(env);
  await asegurarContinuidad(env);
  listo = true;
}

// ---------------------------------------------------------------------------
// PIN y sesión
// ---------------------------------------------------------------------------
export async function mantenerTurnos(env) {
  await asegurarEsquemaTurno(env);
  await vencerSesiones(env);
  await liberarTurnoVencido(env);
}
// Con el plan Workers Paid hay hasta 30 s de CPU por petición, así que el PIN se deriva con
// 100 000 iteraciones de PBKDF2 (el máximo que admite Workers).
// Formatos guardados: "v3$" (100 000, actual), "v2$" (2 000, plan gratuito) y sin prefijo (20 000).
// Los v2 y sin prefijo se siguen aceptando y se convierten a v3 al entrar con el PIN correcto.
// Las sesiones reutilizan exactamente el mismo comprobador de PIN.
const { hashPin, pinViejo, pinCorrecto, igual } = crearPinTurno({ enc, hex, crypto });
// Sesión con el mismo HMAC, sal, generación de PIN, cookie y límites previos.
const { secreto, firmar, crearSesion, leerCookie, sesionActual, cookie } = crearSesionesTurno({ crypto, enc, hex, b64u, deB64u, SESION_HORAS, igual, TURNOS, avatarValido, AVATARES, urlAvatar, leerPrefs });

// ---------------------------------------------------------------------------
// Fotos (llegan como data URL JPEG ya comprimido en la tablet)
// ---------------------------------------------------------------------------
async function guardarFoto(env, dataUrl, prefijo) {
  if (!dataUrl) return null;
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  if (!m) throw new Error("foto");
  const bin = atob(m[2]);
  if (bin.length > FOTO_MAX || bin.length < 500) throw new Error("foto");
  const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const llave = `tf:${prefijo}:${crypto.randomUUID()}`;
  // Sin vencimiento: la foto vive lo mismo que su registro (incidencia, tarea, gasto) y se borra con él
  await guardarArchivo(env, llave, bytes, { tipo: "image/" + m[1], soloKV: true });
  return llave;
}
export async function servirFoto(env, llave) {
  try { llave = decodeURIComponent(llave || ""); } catch { llave = ""; }
  if (!/^tf:[a-z]+:[0-9a-f-]{36}$/.test(llave || "")) return new Response("No encontrado", { status: 404 });
  const r = await leerArchivo(env, llave);
  if (!r || !r.value) return new Response("La foto ya no está disponible.", { status: 404 });
  return new Response(r.value, { headers: { "Content-Type": (r.metadata && r.metadata.tipo) || "image/jpeg", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
}


async function paginaAvisosTurno(env, s, hoy, cursor = "", limite = 50) {
  // Primero se aplica autorización de destinatarios, después el límite.
  const m = /^(\d{4}-\d\d-\d\dT[^|]{8,28})\|([A-Za-z0-9_-]{8,80})$/.exec(cursor);
  let creado = m ? m[1] : "", id = m ? m[2] : "";
  const visibles = [], lote = 120;
  let mas = false, ultimo = "", consultas = 0;
  while (visibles.length < limite && consultas++ < 100) {
    const filtro = creado ? " AND (creado < ? OR (creado = ? AND id < ?))" : "";
    const args = [hoy,...(creado ? [creado, creado, id] : []),lote];
    const filas = (await env.DB.prepare(
      "SELECT id, titulo, detalle, fecha, prioridad, creado, autor, para, foto, fotos FROM agenda_items WHERE tipo = 'aviso' AND estado = 'activo' AND (fecha IS NULL OR fecha <= ?)"+filtro+" ORDER BY creado DESC, id DESC LIMIT ?"
    ).bind(...args).all()).results;
    for(const a of filas) {
      creado=a.creado; id=a.id;ultimo=creado+"|"+id;
      if(avisoParaEncargado(a,s.persona,s.turno))visibles.push(a);
      if(visibles.length===limite)break;
    }
    if(visibles.length===limite){mas=true;break;}
    if(filas.length<lote){mas=false;break;}
    mas=true;
  }
  const leidos = visibles.length ? new Set((await env.DB.prepare(
    "SELECT item_id FROM agenda_lecturas WHERE persona = ? AND item_id IN ("+visibles.map(()=>"?").join(",")+")"
  ).bind(s.persona,...visibles.map(a=>a.id)).all()).results.map(x=>x.item_id)) : new Set();
  const conv = await resumenConversaciones(env,visibles,s.persona);
  const avisos = visibles.map(a=>({...a,fotos:listaFotos(a),foto:undefined,autor:a.autor||"admin",
    para:normalizarPara(a.para),propio:a.autor===s.persona,
    leido:a.autor===s.persona||leidos.has(a.id),conv:conv[a.id]}))
    .sort((a,b)=>String(b.conv?.actividad||b.creado).localeCompare(String(a.conv?.actividad||a.creado)));
  return { avisos, cursor:ultimo, mas:mas && !!ultimo };
}

// ---------------------------------------------------------------------------
// Datos que ve el encargado
// ---------------------------------------------------------------------------
async function estado(env, s) {
  const hoy = local().dia;
  const personas = (await env.DB.prepare("SELECT clave, nombre, avatar, foto_ver, prefs FROM turno_personas WHERE activo = 1 ORDER BY clave").all()).results.map(p => ({ clave: p.clave, nombre: p.nombre || p.clave, perfil: nombrePerfil(p), avatar_url: urlAvatar(p) }));
  const pagina = await paginaAvisosTurno(env, s, hoy);
  const { avisos } = pagina;
  // Tareas del turno, urgentes primero, con los informes que ya se mandaron
  const tareas = (await env.DB.prepare(`SELECT id, titulo, detalle, fecha, hora, prioridad, turno, repetir, reporto, creado FROM agenda_items
    WHERE tipo = 'tarea' AND para_turno = 1 AND ${ABIERTO} AND (turno IS NULL OR turno = ?) AND (fecha IS NULL OR fecha <= ?)
    ORDER BY CASE prioridad WHEN 'alta' THEN 0 ELSE 1 END, COALESCE(fecha, '9999'), creado LIMIT 50`).bind(s.turno, hoy).all()).results;
  if (tareas.length) {
    const q = tareas.map(() => "?").join(",");
    const reps = (await env.DB.prepare(`SELECT item_id, persona, turno, resultado, nota, creado FROM agenda_reportes WHERE item_id IN (${q}) ORDER BY creado DESC`).bind(...tareas.map(t => t.id)).all()).results;
    for (const t of tareas) t.reportes = reps.filter(r => r.item_id === t.id).slice(0, 3);
  }
  const hechas = (await env.DB.prepare(`SELECT id, titulo, hecho_por, nota_cierre, cerrado FROM agenda_items WHERE tipo = 'tarea' AND para_turno = 1 AND estado = 'hecho' AND cerrado >= ? ORDER BY cerrado DESC LIMIT 10`)
    .bind(new Date(Date.now() - 864e5).toISOString()).all()).results;
  // Incidencias abiertas de todos los turnos, hasta que la administración las resuelva
  const incidencias = (await env.DB.prepare(`SELECT id, titulo, detalle, area, gravedad, estado, fecha, reporto, quien, turno, creado, foto FROM agenda_items
    WHERE tipo = 'incidencia' AND ${ABIERTO} ORDER BY CASE gravedad WHEN 'grave' THEN 0 WHEN 'media' THEN 1 ELSE 2 END, creado DESC LIMIT 100`).all()).results;
  const gastos = (await env.DB.prepare("SELECT id, concepto, monto, persona, creado, foto IS NOT NULL AS con_foto FROM caja_gastos WHERE dia = ? AND turno = ? AND COALESCE(origen, 'caja') = 'caja' ORDER BY creado").bind(s.dia, s.turno).all()).results;
  const extras = (await env.DB.prepare("SELECT id, concepto, detalle, monto, ingreso, persona, creado, foto IS NOT NULL AS con_foto FROM caja_extra WHERE dia = ? AND turno = ? ORDER BY creado").bind(s.dia, s.turno).all()).results;
  const admin_movs = (await env.DB.prepare("SELECT id, tipo, monto, detalle, persona, creado, anulado FROM caja_admin_movs WHERE dia = ? AND turno = ? ORDER BY creado").bind(s.dia, s.turno).all()).results;
  const corte = await env.DB.prepare("SELECT persona, efectivo, tarjeta, notas, actualizado, veces, con_cambio, sobre, cambio_sig, retiros FROM turno_cortes WHERE dia = ? AND turno = ?").bind(s.dia, s.turno).first();
  const inicio = await env.DB.prepare("SELECT cambio, persona, actualizado FROM turno_inicio WHERE dia = ? AND turno = ?").bind(s.dia, s.turno).first();
  // Referencia del turno cronológicamente anterior, también al corregir el inicio.
  // No usar el último corte actualizado: una corrección histórica podría referir otro día.
  const prev = turnoAnterior(s.dia, s.turno);
  const anterior = prev ? await env.DB.prepare("SELECT persona, dia, turno, cambio_sig FROM turno_cortes WHERE dia = ? AND turno = ? AND cambio_sig IS NOT NULL").bind(prev.dia, prev.turno).first() : null;
  const auto = extras.find(x => x.id === idAumentoInicio(s.dia, s.turno));
  const inicioCompleto = inicio ? { ...inicio, aumento: auto ? Number(auto.monto) : 0,
    total: totalCambioInicio(inicio.cambio, auto ? auto.monto : 0) } : null;
  if (corte) {
    corte.retiros = leerRetiros(corte.retiros);
    // Gastos o ingresos capturados después de entregar el corte: hay que volver a entregarlo
    corte.cambios_despues = [...gastos, ...extras].filter(x => x.creado > corte.actualizado).length;
  }
  // El aviso es operativo: indica turno y fecha pendientes, nunca importes esperados.
  const previo = corte ? null : await turnoPrevioSinCorte(env, s.dia, s.turno);
  const corte_previo_autorizado=await excepcionCortePrevio(env,s.dia,s.turno,previo);
  // Compatibilidad con tablet anterior: el aviso antiguo bloqueaba el envío.
  const corte_previo_pendiente=null;
  const corte_previo_aviso=previo;
  // Calendario de la tablet: tareas programadas para los encargados (de todos los turnos) de 5 semanas atrás a 10 adelante
  const desde = new Date(Date.parse(hoy + "T12:00:00Z") - 35 * 864e5).toISOString().slice(0, 10), hasta = new Date(Date.parse(hoy + "T12:00:00Z") + 70 * 864e5).toISOString().slice(0, 10);
  const calendario = (await env.DB.prepare(`SELECT id, titulo, detalle, fecha, hora, prioridad, turno, estado, hecho_por, cerrado, repetir, reporto FROM agenda_items
    WHERE tipo = 'tarea' AND para_turno = 1 AND fecha BETWEEN ? AND ? AND estado != 'archivado' ORDER BY fecha, COALESCE(hora, '99'), creado LIMIT 300`).bind(desde, hasta).all()).results;
  // Compras que pidieron los encargados (NUNCA las que agrega la administración): las pendientes, para no pedir dos veces lo mismo, y las compradas en los últimos 3 días
  const compras = (await env.DB.prepare(`SELECT id, titulo, cantidad, detalle, prioridad, estado, reporto, turno, creado, cerrado FROM agenda_items WHERE tipo = 'compra' AND reporto IS NOT NULL
    AND (${ABIERTO} OR (estado = 'comprado' AND cerrado >= ?)) ORDER BY CASE WHEN estado = 'comprado' THEN 1 ELSE 0 END, CASE prioridad WHEN 'alta' THEN 0 ELSE 1 END, creado DESC LIMIT 60`)
    .bind(new Date(Date.now() - 3 * 864e5).toISOString()).all()).results;
  let categorias = [];
  try { categorias = (await listaCategorias(env)).map(c => c.etiqueta || c.nombre); } catch {}
  return { ...s, hoy, personas, admin_perfil: await leerPerfilAdmin(env), acentos: ACENTOS, inicio: inicioCompleto, cambio_anterior: anterior || null, avisos, avisos_cursor: pagina.cursor, avisos_mas: pagina.mas, tareas, hechas, incidencias, compras, calendario, gastos, extras, admin_movs, corte: corte || null, corte_previo_pendiente, corte_previo_autorizado, corte_previo_aviso, areas: AREAS, conceptos: CONCEPTOS, conceptos_extra: CONCEPTOS_EXTRA, turnos: TURNOS, categorias };
}

// Versión de la página: si la tablet tiene abierta una versión vieja, se recarga sola
let versionHtml = null, htmlArmado = null;
const armar = html => htmlArmado || (htmlArmado = html.replace("/*__INTERPRETAR__*/", INTERPRETAR).replace("/*__TURNO_CSS__*/", CSS_TURNO));
function versionDe(html) {
  if (versionHtml) return versionHtml;
  html = armar(html);
  let h = 2166136261;
  for (let i = 0; i < html.length; i++) { h ^= html.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (versionHtml = (h >>> 0).toString(36));
}
const htmlConVersion = html => armar(html).replace("__TURNO_VER__", versionDe(html));

// ---------------------------------------------------------------------------
// Rutas de la tablet: /turno y /turno/api/...
// ---------------------------------------------------------------------------
export async function turnoRuta(request, env, url, h) {
  const acceso = await h.verificarAcceso(request, env, "turno");
  if (acceso.error) return new Response(h.paginaBloqueada(acceso.error), { status: acceso.status, headers: { "Content-Type": "text/html; charset=utf-8", ...h.cabeceras() } });

  const ruta = url.pathname.replace(/\/+$/, "") || "/turno";
  if (ruta === "/turno" && request.method === "GET") return new Response(htmlConVersion(h.html), { headers: { "Content-Type": "text/html; charset=utf-8", ...h.cabeceras() } });
  if (ruta === "/turno/manifest.webmanifest") return new Response(JSON.stringify(MANIFIESTO), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "no-store" } });
  // Service worker: abre la tablet aunque no haya internet (la página y el logo quedan guardados)
  if (ruta === "/turno/sw.js") return new Response(SW, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "Service-Worker-Allowed": "/turno" } });
  const av = /^\/turno\/avatar\/(a\d)\.webp$/.exec(ruta);
  if (av && request.method === "GET") return servirAvatar(av[1]);
  const ac = /^\/turno\/avatar\/c\/([^/]{1,40})$/.exec(ruta);
  if (ac && request.method === "GET") { let cl = ""; try { cl = decodeURIComponent(ac[1]); } catch {} return servirAvatarDe(env, cl, url); }
  const fp = /^\/turno\/avatar\/p\/([A-ZÑ0-9%]{2,40})\/[a-z0-9]{4,16}\.jpg$/.exec(ruta);
  if (fp && request.method === "GET") { let cl = ""; try { cl = decodeURIComponent(fp[1]); } catch {} return servirFotoPerfil(env, cl); }
  if (!ruta.startsWith("/turno/api/")) return new Response("No encontrado", { status: 404, headers: h.cabeceras() });

  if (request.method !== "GET") {
    const origin = request.headers.get("Origin");
    if ((origin && origin !== url.origin) || request.headers.get("X-Turno") !== "1") return json({ ok: false, error: "Solicitud no permitida." }, 403);
  }
  await asegurarEsquemaTurno(env);
  const partes = ruta.split("/").slice(3);

  if (partes[0] === "personas" && request.method === "GET") {
    const filas = (await env.DB.prepare("SELECT clave, nombre, avatar, foto_ver, pin_hash IS NOT NULL AS tiene_pin FROM turno_personas WHERE activo = 1 ORDER BY clave").all()).results;
    await liberarTurnoVencido(env);
    let ab = await env.DB.prepare("SELECT persona, dia, turno FROM turno_abierto WHERE id = 1").first();
    if (ab && await env.DB.prepare("SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?").bind(ab.dia, ab.turno).first()) ab = null;
    const sugerido = turnoEnCurso();
    const pendiente = await turnoPrevioSinCorte(env, diaDeTurno(sugerido), sugerido);
    return json({ ok: true, personas: filas.map(p => ({ clave: p.clave, nombre: p.nombre || p.clave, avatar_url: urlAvatar(p), tiene_pin: !!p.tiene_pin })), turnos: TURNOS, sugerido, abierto: ab || null, corte_previo_pendiente: pendiente });
  }

  if (partes[0] === "entrar" && request.method === "POST") {
    let c; try { c = await request.json(); } catch { return json({ ok: false, error: "Datos inválidos." }, 400); }
    const clave = String(c.clave || ""), pin = String(c.pin || ""), turno = String(c.turno || "");
    if (!TURNOS.includes(turno)) return json({ ok: false, error: "Elige tu turno." }, 422);
    const p = await env.DB.prepare("SELECT * FROM turno_personas WHERE clave = ? AND activo = 1").bind(clave).first();
    if (!p) return json({ ok: false, error: "Elige tu nombre." }, 422);
    if (!p.pin_hash) return json({ ok: false, error: "Todavía no tienes PIN. Pídeselo a la administración." }, 422);
    const ahora = new Date();
    if (p.bloqueado_hasta && p.bloqueado_hasta > ahora.toISOString()) {
      const min = Math.ceil((Date.parse(p.bloqueado_hasta) - ahora) / 60000);
      return json({ ok: false, error: `Demasiados intentos. Espera ${min} min o pide ayuda a la administración.`, bloqueado: true }, 429);
    }
    if (!/^\d{4}$/.test(pin) || !(await pinCorrecto(pin, p.pin_sal, p.pin_hash))) {
      const fallas = (p.fallas || 0) + 1;
      const bloquear = fallas >= MAX_FALLAS;
      await env.DB.prepare("UPDATE turno_personas SET fallas = ?, bloqueado_hasta = ? WHERE clave = ?")
        .bind(bloquear ? 0 : fallas, bloquear ? new Date(ahora.getTime() + BLOQUEO_MIN * 60000).toISOString() : null, clave).run();
      return json({ ok: false, error: bloquear ? `PIN incorrecto. Se bloqueó ${BLOQUEO_MIN} minutos.` : `PIN incorrecto. Te quedan ${MAX_FALLAS - fallas} intentos.`, bloqueado: bloquear }, 401);
    }
    await env.DB.prepare("UPDATE turno_personas SET fallas = 0, bloqueado_hasta = NULL, ultimo_acceso = ? WHERE clave = ?").bind(ahora.toISOString(), clave).run();
    // PIN guardado con el formato anterior: se vuelve a guardar con 100 000 iteraciones (misma sal, la sesión no cambia)
    if (pinViejo(p.pin_hash)) await env.DB.prepare("UPDATE turno_personas SET pin_hash = ? WHERE clave = ?").bind(await hashPin(pin, p.pin_sal), clave).run();
    const diaNuevo = diaDeTurno(turno, ahora);
    const ventana=ventanaTurno(diaNuevo,turno), fase=faseTurno(diaNuevo,turno,ahora.getTime());
    if (!ventana || fase==="fuera" || ahora.getTime()<ventana.inicio+30*60e3)
      return json({ok:false,error:"Tu PIN es correcto. Selecciona el turno en horario. Los cortes atrasados se regularizan en administración."},409);
    await liberarTurnoVencido(env,ahora.getTime());
    // Durante la entrega, solo quien ya inició ese turno puede volver a entrar.
    // No vuelve a crear el bloqueo ni interfiere con el turno siguiente.
    if(fase==="entrega"){
      const previo=await env.DB.prepare("SELECT 1 FROM turno_sesiones WHERE persona=? AND dia=? AND turno=? LIMIT 1").bind(clave,diaNuevo,turno).first();
      if(!previo) return json({ok:false,error:"Ese turno terminó. Solo su encargado previo puede entregar el corte durante la tolerancia."},409);
    }
    const ab = await env.DB.prepare("SELECT * FROM turno_abierto WHERE id = 1").first();
    if (ab && fase!=="entrega") {
      const cerrado = await env.DB.prepare("SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?").bind(ab.dia, ab.turno).first();
      if (cerrado) await env.DB.prepare("DELETE FROM turno_abierto WHERE id = 1 AND persona=? AND dia=? AND turno=?").bind(ab.persona,ab.dia,ab.turno).run();
      else if (ab.persona !== clave || ab.dia !== diaNuevo || ab.turno !== turno) {
        const cual = `del turno de la ${String(ab.turno).toLowerCase()} del ${ab.dia.slice(8, 10)}/${ab.dia.slice(5, 7)}`;
        return json({ ok: false, error: ab.persona === clave
          ? `Ya tienes un turno en curso ${cual}. Selecciona el turno correcto o pide ayuda a administración.`
          : `El turno en curso pertenece a ${ab.persona}. Si hay un relevo dentro del mismo turno, administración puede liberar el acceso.`, turno_abierto: { persona: ab.persona, dia: ab.dia, turno: ab.turno } }, 409);
      }
    }
    const corteExistente = await env.DB.prepare("SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?").bind(diaNuevo, turno).first();
    // El corte anterior nunca bloquea el PIN. Su omisión se muestra en /estado.
    if (!corteExistente && fase!=="entrega") {
      const apertura=await env.DB.prepare("INSERT INTO turno_abierto (id, persona, dia, turno, desde) VALUES (1, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET desde=turno_abierto.desde WHERE turno_abierto.persona=excluded.persona AND turno_abierto.dia=excluded.dia AND turno_abierto.turno=excluded.turno")
        .bind(clave, diaNuevo, turno, ahora.toISOString()).run();
      if(!apertura.meta.changes) return json({ok:false,error:"Otro encargado abrió un turno. Actualiza y revisa el corte pendiente."},409);
    }
    const anteriorSesion=await sesionActual(request,env);
    const ses = await crearSesion(env, p, turno, diaNuevo);
    if(!ses) return json({ok:false,error:"Terminó el horario de acceso. Pide apoyo a administración."},409);
    if(anteriorSesion) await cierreSesionSQL(env,anteriorSesion.sid,"nuevo_acceso").run();
    return json({ ok: true }, 200, { "Set-Cookie": cookie(ses, Math.max(1,Math.ceil((ventanaTurno(diaNuevo,turno).vence-Date.now())/1000))) });
  }

  // Notificaciones push de la tablet: son del aparato, no de la persona (sirven aunque nadie haya entrado)
  if (partes[0] === "push") {
    if (partes.length === 1 && request.method === "GET") return json({ ok: true, clave: await clavePublica(env) });
    const c = request.method === "POST" ? await request.json().catch(() => ({})) : {};
    if (partes.length === 1 && request.method === "POST") {
      try { await suscribir(env, "tablet", c.sub, c.aparato || "Tablet del turno"); } catch (e) { return json({ ok: false, error: e.message }, 422); }
      return json({ ok: true });
    }
    if (partes[1] === "quitar" && request.method === "POST") { await desuscribir(env, c.endpoint); return json({ ok: true }); }
  }

  const s = await sesionActual(request, env);
  if (partes[0] === "salir" && request.method === "POST") {
    const datos=await request.json().catch(()=>({}));
    if(s) await cierreSesionSQL(env,s.sid,datos.motivo==="inactividad"?"inactividad":"manual").run();
    return json({ok:true},200,{"Set-Cookie":cookie("",0)});
  }
  if (!s) return json({ ok: false, error: "Tu sesión terminó. Vuelve a entrar con tu PIN.", sesion: false }, 401, { "Set-Cookie": cookie("", 0) });

  const contexto=request.headers.get("X-Turno-Contexto");
  if(contexto){
    let identidad;try{identidad=JSON.parse(decodeURIComponent(contexto));}catch{}
    if(!identidad || identidad.persona!==s.persona || identidad.dia!==s.dia || identidad.turno!==s.turno)
      return json({ok:false,error:"Cambió la identidad de la tablet. Identifícate de nuevo.",sesion:false},409);
  }
  if (partes[0] === "sesion" && request.method === "GET") return json({ok:true,persona:s.persona,dia:s.dia,turno:s.turno,fin_turno:s.fin_turno,vence_sesion:s.vence_sesion,servidor_ahora:Date.now()});
  if (partes[0] === "estado" && request.method === "GET") return json({ ok: true, ver: versionDe(h.html), ...(await estado(env, s)) });
  if (partes[0] === "avisos" && partes[1] === "pagina" && request.method === "GET")
    return json({ ok: true, ...(await paginaAvisosTurno(env, s, local().dia, url.searchParams.get("cursor") || "", 25)) });

  if (partes[0] === "foto" && request.method === "GET") {
    let esFotoCastagram = false;
    let llave = "";
    try { llave = decodeURIComponent(partes[1] || ""); } catch {}
    if (/^tf:(aviso|inc):[0-9a-f-]{36}$/.test(llave)) {
      await asegurarEsquemaAvisos(env);
      const decision = await permisoFotoTurno(env, llave, s);
      if (!decision.permitido) return new Response("No encontrado", { status: 404, headers: { "Cache-Control": "private, no-store" } });
      esFotoCastagram = decision.castagram;
    }
    const respuesta = await servirFoto(env, llave);
    if (esFotoCastagram) respuesta.headers.set("Cache-Control", "private, no-store");
    return respuesta;
  }

  let c = {};
  if (request.method === "POST") { try { c = await request.json(); } catch { return json({ ok: false, error: "Datos inválidos." }, 400); } }
  const ahora = new Date().toISOString();
  if(request.method==="POST" && c.contexto_turno &&
      (c.contexto_turno.persona!==s.persona || c.contexto_turno.dia!==s.dia || c.contexto_turno.turno!==s.turno))
    return json({ok:false,error:"Cambió la identidad del turno. El registro no se guardó."},409);

  // Envíos repetidos (modo sin conexión o red inestable): el mismo uid devuelve la misma respuesta
  let llaveUid = null;
  if (request.method === "POST" && /^[a-z0-9-]{8,40}$/i.test(String(c.uid || ""))) {
    llaveUid = `uid:${s.persona}:${c.uid}`;
    const previo = await env.FILES.get(llaveUid);
    if (previo) {
      if(partes[0]==="corte" && JSON.parse(previo).sesion_cerrada) {
        await cierreSesionSQL(env,s.sid,"corte").run();
        return json({ok:true,sesion_cerrada:true},200,{"Set-Cookie":cookie("",0)});
      }
      return new Response(previo, { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
    }
  }
  const fase=faseTurno(s.dia,s.turno,Date.now());
  if(fase==="fuera") {
    await cierreSesionSQL(env,s.sid,"horario").run();
    return json({ok:false,error:"Terminó tu sesión. Vuelve a entrar con tu PIN.",sesion:false},401,{"Set-Cookie":cookie("",0)});
  }
  if(request.method==="POST" && fase!=="normal" && partes[0]!=="corte")
    return json({ok:false,error:"Terminó tu horario. Solo puedes entregar el corte; los envíos pendientes deben revisarse."},409);
  const recordar = async r => { if (llaveUid && r.status < 300) await env.FILES.put(llaveUid, await r.clone().text(), { expirationTtl: 3 * 86400 }); return r; };
  const sinCorte = async () => !(await env.DB.prepare("SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?").bind(s.dia, s.turno).first());
  const errFoto = () => json({ ok: false, error: "La foto no es válida. Tómala otra vez.", errores: { foto: "Foto inválida." } }, 422);

  // ---- Mi perfil: imagen (avatar de la galería o foto propia) y personalización ----
  if (partes[0] === "perfil" && request.method === "POST") {
    const p = c.prefs || {};
    if (p.acento && !Object.hasOwn(ACENTOS, p.acento)) return json({ ok: false, error: "Color no válido." }, 422);
    if (p.letra && !LETRAS.includes(p.letra)) return json({ ok: false, error: "Tamaño no válido." }, 422);
    const prefs = leerPrefs(JSON.stringify(p));
    const fila = await env.DB.prepare("SELECT foto_ver FROM turno_personas WHERE clave = ?").bind(s.persona).first();
    let avatar = c.avatar === "" || c.avatar == null ? null : avatarValido(String(c.avatar));
    // Cada quien solo puede usar su avatar base (el que le asignó la administración), su foto o sus iniciales
    if (c.avatar && (!avatar || (avatar !== "foto" && avatar !== s.avatar_base))) return json({ ok: false, error: "Imagen no válida." }, 422);
    let fotoVer = fila && fila.foto_ver;
    if (c.foto) {
      const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(c.foto));
      if (!m) return errFoto();
      const bin = atob(m[1]);
      if (bin.length > FOTO_PERFIL_MAX || bin.length < 500) return errFoto();
      const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      await env.FILES.put("perfil:" + s.persona, bytes);
      fotoVer = Date.now().toString(36);
      avatar = "foto";
    } else if (avatar === "foto" && !fotoVer) return json({ ok: false, error: "Primero sube tu foto." }, 422);
    if (avatar !== "foto" && fotoVer) { await env.FILES.delete("perfil:" + s.persona); fotoVer = null; }
    await env.DB.prepare("UPDATE turno_personas SET avatar = ?, foto_ver = ?, prefs = ? WHERE clave = ?").bind(avatar, fotoVer, JSON.stringify(prefs), s.persona).run();
    return json({ ok: true, avatar, avatar_url: urlAvatar({ clave: s.persona, avatar, foto_ver: fotoVer }), prefs });
  }

  // ---- Avisos ----
  if (partes[0] === "avisos" && partes.length === 1 && request.method === "POST") {
    if (Object.hasOwn(c, "uid") && c.uid != null && c.uid !== "" && !/^[a-z0-9-]{8,40}$/i.test(String(c.uid))) return json({ ok:false, error:"Identificador de publicación inválido." },422);
    const { d, e } = validarItem("aviso", { titulo: c.titulo, detalle: c.detalle, prioridad: c.prioridad === "alta" ? "alta" : "normal", para: c.para });
    const errorAudiencia = await errorDestinatariosCastagram(env, c.para);
    if (errorAudiencia) e.para = errorAudiencia;
    if (Object.keys(e).length) return json({ ok: false, error: "Escribe el aviso.", errores: e }, 422);
    const id = await idOperacionCastagram("publicar", c.uid, s.persona);
    if (c.uid) {
      const previo = await env.DB.prepare("SELECT id, autor FROM agenda_items WHERE id = ? AND tipo = 'aviso'").bind(id).first();
      if (previo) return previo.autor === s.persona ? recordar(json({ok:true,id,repetido:true})) : json({ok:false,error:"Identificador de publicación reutilizado."},409);
    }
    // Foto opcional (llega ya comprimida desde la tablet)
    let foto = null;
    try { foto = await guardarFoto(env, c.foto, "aviso"); } catch { return errFoto(); }
    await insertarItem(env, id, "aviso", d, `tablet:${s.persona}`, ahora, { autor: s.persona, ...(foto ? { foto } : {}) });
    await notificar(env, "admin", { titulo: d.prioridad === "alta" ? "Publicación importante en Castagram" : "Nueva publicación en Castagram", cuerpo: "Abre Castagram para ver la publicación.", sec: "aviso", url: "/panel?abrir=aviso", etiqueta: "aviso-" + id, grave: d.prioridad === "alta" });
    return recordar(json({ ok: true, id }));
  }
  // Conversación de un aviso: solo la ven la administración, quien lo publicó y los etiquetados
  if (partes[0] === "avisos" && partes[2]) {
    const a = await env.DB.prepare("SELECT * FROM agenda_items WHERE id = ? AND tipo = 'aviso'").bind(partes[1]).first();
    if (!a || a.estado !== "activo" || !avisoParaEncargado(a, s.persona, s.turno)) return json({ ok: false, error: "Ese aviso ya no está disponible." }, 404);
    if (partes[2] === "conversacion" && request.method === "GET") {
      const r = await conversacion(env, a, s.persona);
      await marcarVisto(env, a.id, s.persona, ahora);
      return json({ ok: true, ...r });
    }
    if (partes[2] === "enterado" && request.method === "POST") {
      await env.DB.prepare("INSERT OR IGNORE INTO agenda_lecturas (item_id, persona, at) VALUES (?, ?, ?)").bind(a.id, s.persona, ahora).run();
      return json({ ok: true });
    }
    if (partes[2] === "comentarios" && partes[3] && partes[4] === "enterado" && request.method === "POST") {
      try {
        const recibido = await enterarComentario(env, a, partes[3], s.persona, ahora, c.activo ?? true);
        return recordar(json({ok:true,...recibido}));
      } catch (er) { return json({ok:false,error:er.message},422); }
    }
    if (partes[2] === "comentar" && request.method === "POST") {
      if (Object.hasOwn(c, "uid") && c.uid != null && c.uid !== "" && !/^[a-z0-9-]{8,40}$/i.test(String(c.uid))) return json({ ok:false, error:"Identificador de comentario inválido." },422);
      if (c.uid) {
        const uidId = await idOperacionCastagram("comentar", c.uid, s.persona, a.id);
        const previo = await env.DB.prepare("SELECT * FROM aviso_comentarios WHERE id = ?").bind(uidId).first();
        if(previo){
          if(previo.item_id!==a.id||previo.autor!==s.persona) return json({ok:false,error:"Identificador reutilizado."},409);
          return recordar(json({ok:true,repetido:true,comentario:{...previo,etiquetas:(()=>{try{return JSON.parse(previo.etiquetas||"[]");}catch{return [];}})()},etiquetadas:[],post_enterado:!!(await env.DB.prepare("SELECT 1 FROM agenda_lecturas WHERE item_id = ? AND persona = ?").bind(a.id,s.persona).first())}));
        }
      }
      let foto = null;
      try { foto = await guardarFoto(env, c.foto, "aviso"); } catch { return errFoto(); }
      const claves = (await env.DB.prepare("SELECT clave FROM turno_personas WHERE activo = 1").all()).results.map(r => r.clave);
      let r; try { r = await comentar(env, a, s.persona, { texto: c.texto, foto, etiquetas: c.etiquetas, confirmar_ampliacion: c.confirmar_ampliacion === true, uid: c.uid }, claves, ahora); }
      catch (er) { if (foto) await borrarArchivo(env, foto).catch(() => {}); return json({ ok: false, error: er.message }, 422); }
      if (r.notificar.admin) await notificar(env, "admin", { titulo: "Nuevo comentario en Castagram", cuerpo: "Abre Castagram para consultar la conversación.", sec: "aviso", url: "/panel?abrir=aviso", etiqueta: "aviso-" + a.id });
      // Los demás encargados lo ven marcado como nuevo en la tablet (no se manda push a la misma tablet)
      return recordar(json({ ok: true, comentario: r.comentario, etiquetadas: r.etiquetadas, post_enterado:true }));
    }
  }

  // ---- Informe de una tarea: cumplida (se cierra), parcial o no se pudo (sigue abierta) ----
  // ---- Pendiente que deja un encargado para un turno (con fecha, hora, urgencia y repetición en lenguaje natural) ----
  if (partes[0] === "tareas" && partes.length === 1 && request.method === "POST") {
    const turno = TURNOS.includes(c.turno) ? c.turno : "";
    const { d, e } = validarItem("tarea", { titulo: c.titulo, detalle: c.detalle, fecha: c.fecha, hora: c.hora, prioridad: c.prioridad === "alta" ? "alta" : "normal", para_turno: 1, turno, repetir: c.repetir });
    if (d.fecha && d.fecha < local().dia) e.fecha = "La fecha ya pasó.";
    if (d.hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.hora)) e.hora = "Hora inválida.";
    if (Object.keys(e).length) return json({ ok: false, error: Object.values(e).join(" "), errores: e }, 422);
    const id = crypto.randomUUID();
    await insertarItem(env, id, "tarea", d, `tablet:${s.persona}`, ahora, { reporto: s.persona });
    if (d.repetir) await env.DB.prepare("UPDATE agenda_items SET repetir = ? WHERE id = ?").bind(d.repetir, id).run();
    await notificar(env, "admin", { titulo: `${s.nombre} dejó una tarea${d.turno ? " para el turno de la " + String(d.turno).toLowerCase() : ""}`, cuerpo: d.titulo + (d.fecha ? ` · ${d.fecha.slice(8, 10)}/${d.fecha.slice(5, 7)}` : "") + (d.hora ? " " + d.hora : ""), sec: "tarea", url: "/panel?abrir=tarea", etiqueta: "tarea-" + id });
    return recordar(json({ ok: true, id }));
  }
  // Deshacer: quien la dejó la puede quitar mientras nadie la haya informado (hasta 1 hora después)
  if (partes[0] === "tareas" && partes[2] === "quitar" && request.method === "POST") {
    const t = await env.DB.prepare("SELECT id, reporto, creado, estado FROM agenda_items WHERE id = ? AND tipo = 'tarea'").bind(partes[1]).first();
    if (!t || t.reporto !== s.persona) return json({ ok: false, error: "Solo puedes quitar las tareas que dejaste tú." }, 403);
    const rep = await env.DB.prepare("SELECT 1 FROM agenda_reportes WHERE item_id = ? LIMIT 1").bind(t.id).first();
    if (rep || t.estado !== "pendiente" || Date.now() - Date.parse(t.creado) > 36e5) return json({ ok: false, error: "Ya no se puede quitar; pídeselo a la administración." }, 409);
    await env.DB.batch([env.DB.prepare("DELETE FROM agenda_lecturas WHERE item_id = ?").bind(t.id), env.DB.prepare("DELETE FROM agenda_items WHERE id = ?").bind(t.id)]);
    return json({ ok: true });
  }
  if (partes[0] === "tareas" && partes[2] === "reporte" && request.method === "POST") {
    const t = await env.DB.prepare(`SELECT id, titulo, turno FROM agenda_items WHERE id = ? AND tipo = 'tarea' AND para_turno = 1 AND ${ABIERTO}`).bind(partes[1]).first();
    if (!t) return json({ ok: false, error: "Esa tarea ya no está pendiente." }, 404);
    if (t.turno && t.turno !== s.turno) return json({ ok: false, error: "Esa tarea es de otro turno." }, 403);
    const resultado = ["cumplida", "parcial", "no"].includes(c.resultado) ? c.resultado : "";
    const nota = texto(c.nota, 800);
    const errores = {};
    if (!resultado) errores.resultado = "Elige cómo quedó la tarea.";
    if (resultado && resultado !== "cumplida" && nota.length < 3) errores.nota = "Explica qué faltó o por qué no se pudo.";
    if (Object.keys(errores).length) return json({ ok: false, error: "Revisa el informe.", errores }, 422);
    let foto = null;
    try { foto = await guardarFoto(env, c.foto, "tarea"); } catch { return errFoto(); }
    await env.DB.prepare("INSERT INTO agenda_reportes (id, item_id, persona, turno, dia, resultado, nota, foto, creado) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(crypto.randomUUID(), t.id, s.persona, s.turno, s.dia, resultado, nota || null, foto, ahora).run();
    if (resultado === "cumplida")
      await env.DB.prepare("UPDATE agenda_items SET estado = 'hecho', cerrado = ?, actualizado = ?, hecho_por = ?, nota_cierre = ?, foto = COALESCE(?, foto) WHERE id = ?")
        .bind(ahora, ahora, s.persona, nota || null, foto, t.id).run();
    if (resultado === "cumplida") await repetirTarea(env, t.id, ahora).catch(e => console.error("repetir tarea", e && e.message));
    else await env.DB.prepare("UPDATE agenda_items SET actualizado = ? WHERE id = ?").bind(ahora, t.id).run();
    const RES = { cumplida: "cumplida", parcial: "a medias", no: "no se pudo" };
    await notificar(env, "admin", { titulo: `Tarea ${RES[resultado]}: ${t.titulo}`, cuerpo: `${s.nombre} · turno ${String(s.turno).toLowerCase()}${nota ? "\n" + nota : ""}`, sec: "tarea", url: "/panel?abrir=tarea", etiqueta: "tarea-" + t.id });
    let avisado = false;
    if (h.llamarScript && env.AVISO_URL && env.AVISO_TOKEN) {
      try { await h.llamarScript(env, correoTarea(t, resultado, nota, !!foto, s)); avisado = true; } catch (err) { console.error("informe tarea: correo", err && err.message); }
    }
    return recordar(json({ ok: true, avisado }));
  }

  // ---- Compra que tiene que hacer la administración (llega a Pagos y compras → Compras con quién la pidió) ----
  if (partes[0] === "compras" && partes.length === 1 && request.method === "POST") {
    const { d, e } = validarItem("compra", { titulo: c.titulo, cantidad: c.cantidad, detalle: c.detalle, prioridad: c.prioridad === "alta" ? "alta" : "normal", turno: s.turno });
    if (Object.keys(e).length) return json({ ok: false, error: "Escribe qué hay que comprar.", errores: e }, 422);
    const id = crypto.randomUUID();
    await insertarItem(env, id, "compra", d, `tablet:${s.persona}`, ahora, { reporto: s.persona });
    // La tablet no elige dónde se compra: si ya se compró antes, va al mismo lugar; si no, la administración lo asigna
    await env.DB.prepare("UPDATE agenda_items SET categoria = ?, lugar = ? WHERE id = ?").bind(adivinarCategoria(d.titulo), await lugarSugerido(env, d.titulo).catch(() => null), id).run();
    await notificar(env, "admin", { titulo: `${d.prioridad === "alta" ? "Compra urgente" : "Compra"} pedida por ${s.nombre}`, cuerpo: d.titulo + (d.cantidad ? " · " + d.cantidad : "") + (d.detalle ? "\n" + d.detalle : ""), sec: "compra", url: "/panel?abrir=compra", etiqueta: "compra-" + id, grave: d.prioridad === "alta" });
    return recordar(json({ ok: true, id }));
  }

  // ---- Incidencia nueva ----
  if (partes[0] === "incidencias" && partes.length === 1 && request.method === "POST") {
    const area = AREAS.includes(c.area) ? c.area : null;
    const quien = texto(c.quien, 60) || s.nombre;
    const { d, e } = validarItem("incidencia", { titulo: c.titulo, detalle: c.detalle, gravedad: c.gravedad, turno: s.turno, area, quien });
    if (!area) e.area = "Elige dónde pasó.";
    if (Object.keys(e).length) return json({ ok: false, error: "Revisa los datos.", errores: e }, 422);
    d.fecha = local().dia;
    let foto = null;
    try { foto = await guardarFoto(env, c.foto, "incid"); } catch { return errFoto(); }
    const id = crypto.randomUUID();
    await insertarItem(env, id, "incidencia", d, `tablet:${s.persona}`, ahora, { reporto: s.persona, foto });
    const grave = d.gravedad === "grave";
    await notificar(env, "admin", { titulo: `${grave ? "🚨 Incidencia GRAVE" : d.gravedad === "media" ? "Incidencia" : "Incidencia leve"} · ${area}`, cuerpo: d.titulo + (d.detalle ? "\n" + d.detalle : "") + `\nReportó ${s.nombre}${quien && quien !== s.nombre ? " · " + quien : ""}`, sec: "incidencia", url: "/panel?abrir=incidencia", etiqueta: "inc-" + id, grave });
    let avisado = false;
    // Toda incidencia (leve, media o grave) manda correo a la administración
    if (h.llamarScript && env.AVISO_URL && env.AVISO_TOKEN) {
      try { await h.llamarScript(env, correoIncidencia(d, s)); avisado = true; } catch (err) { console.error("incidencia: correo", err && err.message); }
    }
    return recordar(json({ ok: true, id, avisado }));
  }

  // Traspaso caja ↔ administración: azul en la interfaz, no se contabiliza
  // como ingreso del negocio ni como gasto. Se guarda sólo antes del corte.
  if (partes[0] === "admin-movimientos" && partes.length === 1 && request.method === "POST") {
    const tipo = String(c.tipo || ""), monto = numero(c.monto), detalle = texto(c.detalle, 120);
    if (!["entrada", "salida"].includes(tipo) || !(monto > 0) || monto > 200000 ||
        !/^\d{1,9}(\.\d{1,2})?$/.test(String(c.monto || "").replace(/[$,\s]/g, "")) ||
        String(c.detalle || "").length > 120)
      return json({ ok: false, error: "Revisa la entrada o salida de administración y su importe." }, 422);
    try {
      const resultado = await guardarMovimientoAdminCaja(env, { dia: s.dia, turno: s.turno, tipo,
        monto, detalle, persona: s.persona, quien: "tablet:" + s.persona, uid: c.uid }, ahora);
      return recordar(json({ ok: true, ...resultado }));
    } catch (e) {
      if (e.code === "MOV_ADMIN_CERRADO" || e.code === "MOV_ADMIN_CONFLICTO")
        return json({ ok: false, error: e.message }, 409);
      if (e.code === "MOV_ADMIN_INVALIDO") return json({ ok: false, error: e.message }, 422);
      throw e;
    }
  }
  if (partes[0] === "admin-movimientos" && partes[2] === "anular" && request.method === "POST") {
    try {
      const resultado = await anularMovimientoAdminCaja(env, { id: partes[1], dia: s.dia,
        turno: s.turno, persona: s.persona, quien: "tablet:" + s.persona }, ahora);
      return json({ ok: true, ...resultado });
    } catch (e) {
      if (e.code === "MOV_ADMIN_CERRADO" || e.code === "MOV_ADMIN_CONFLICTO")
        return json({ ok: false, error: e.message }, 409);
      if (e.code === "MOV_ADMIN_NO_ENCONTRADO") return json({ ok: false, error: e.message }, 404);
      if (e.code === "MOV_ADMIN_INVALIDO") return json({ ok: false, error: e.message }, 422);
      throw e;
    }
  }

  // ---- Gasto de caja (en efectivo; la foto del comprobante es opcional) ----
  if (partes[0] === "gastos" && partes.length === 1 && request.method === "POST") {
    const concepto = texto(c.concepto, 120), monto = numero(c.monto);
    const errores = {};
    if (concepto.length < 2) errores.concepto = "Escribe en qué se gastó.";
    if (!(monto > 0) || monto > 20000) errores.monto = "Escribe un monto válido.";
    if (Object.keys(errores).length) return json({ ok: false, error: "Revisa los datos del gasto.", errores }, 422);
    let foto = null;
    try { foto = await guardarFoto(env, c.foto, "gasto"); } catch { return errFoto(); }
    const id = crypto.randomUUID();
    await asegurarEsquemaCategorias(env);
    const cat = (await resolverCategoria(env, c.categoria)) || adivinarCategoria(concepto);
    let guardado;
    try {
      guardado = await env.DB.prepare(`INSERT INTO caja_gastos
        (id, mes, dia, turno, concepto, monto, forma, creado, creado_por, foto, persona, categoria)
        SELECT ?, ?, ?, ?, ?, ?, 'EFECTIVO', ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?)`)
        .bind(id, s.dia.slice(0, 7), s.dia, s.turno, concepto, monto, ahora,
          `tablet:${s.persona}`, foto, s.persona, cat, s.dia, s.turno).run();
    } catch (e) {
      if (foto) await borrarArchivo(env, foto).catch(() => {});
      throw e;
    }
    if (!guardado.meta?.changes) {
      if (foto) await borrarArchivo(env, foto).catch(() => {});
      return json({ok:false,error:"El corte ya fue entregado. No se registró el gasto; pide una corrección a la administración."},409);
    }
    return recordar(json({ ok: true, id }));
  }
  // ---- Ingreso extra (renta, aumento de cambio, otro) ----
  if (partes[0] === "extras" && partes.length === 1 && request.method === "POST") {
    const concepto = CONCEPTOS_EXTRA.includes(c.concepto) ? c.concepto : "", detalle = texto(c.detalle, 120), monto = numero(c.monto);
    const errores = {};
    if (!concepto) errores.concepto = "Elige qué tipo de ingreso es.";
    if (concepto === "Aumento de cambio") errores.concepto = "Los ingresos de administración se registran en la sección azul. No se duplicó este movimiento.";
    if (concepto !== "Aumento de cambio" && detalle.length < 2) errores.detalle = "Escribe de quién o de qué es.";
    if (!(monto > 0) || monto > 200000) errores.monto = "Escribe un monto válido.";
    if (Object.keys(errores).length) return json({ ok: false, error: "Revisa los datos del ingreso.", errores }, 422);
    let foto = null;
    try { foto = await guardarFoto(env, c.foto, "extra"); } catch { return errFoto(); }
    const id = crypto.randomUUID();
    let guardado;
    try {
      guardado = await env.DB.prepare(`INSERT INTO caja_extra
        (id, mes, dia, turno, concepto, detalle, monto, ingreso, foto, persona, creado, creado_por)
        SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?)`)
        .bind(id, s.dia.slice(0, 7), s.dia, s.turno, concepto, detalle || null,
          monto, cuentaComoIngreso(concepto) ? 1 : 0, foto, s.persona, ahora,
          `tablet:${s.persona}`, s.dia, s.turno).run();
    } catch (e) {
      if (foto) await borrarArchivo(env, foto).catch(() => {});
      throw e;
    }
    if (!guardado.meta?.changes) {
      if (foto) await borrarArchivo(env, foto).catch(() => {});
      return json({ok:false,error:"El corte ya fue entregado. No se registró el ingreso; pide una corrección a la administración."},409);
    }
    return recordar(json({ ok: true, id }));
  }
  // Borrar un gasto o ingreso propio mientras el turno sigue abierto (antes del corte)
  if ((partes[0] === "gastos" || partes[0] === "extras") && partes[2] === "eliminar" && request.method === "POST") {
    if (!(await sinCorte())) return json({ ok: false, error: "El corte ya se entregó. Pide a la administración que lo corrija." }, 409);
    const tabla = partes[0] === "gastos" ? "caja_gastos" : "caja_extra";
    const g = await env.DB.prepare(`SELECT id, foto FROM ${tabla} WHERE id = ? AND persona = ? AND dia = ? AND turno = ?`).bind(partes[1], s.persona, s.dia, s.turno).first();
    if (!g) return json({ ok: false, error: "Solo puedes borrar lo que tú capturaste en este turno." }, 404);
    if (tabla === "caja_extra" && g.id === idAumentoInicio(s.dia, s.turno))
      return json({ ok: false, error: "Corrige este aporte desde Corte → Corregir cambio inicial." }, 409);
    const borrado = await env.DB.prepare(`DELETE FROM ${tabla}
      WHERE id = ? AND persona = ? AND dia = ? AND turno = ?
      AND NOT EXISTS (SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?)`)
      .bind(g.id, s.persona, s.dia, s.turno, s.dia, s.turno).run();
    if (!borrado.meta?.changes)
      return json({ok:false,error:"El corte fue entregado o este movimiento ya cambió. No se borró nada."},409);
    if (g.foto) await borrarArchivo(env, g.foto).catch(() => {});
    return json({ ok: true });
  }

  // ---- Corte ciego: efectivo físico de la caja, incluido el cambio inicial ----
  // ---- Inicio: recibido del turno anterior + aporte administrativo opcional ----
  if (partes[0] === "inicio" && request.method === "POST") {
    const cambio = numero(c.cambio); // recibido físicamente; NO incluye el aporte
    const aumento = c.aumento == null || c.aumento === "" ? 0 : numero(c.aumento);
    const errores = {};
    if (!(cambio >= 0) || cambio > 1000000) errores.cambio = "Escribe cuánto recibiste del turno anterior (puede ser 0).";
    if (!(aumento >= 0) || aumento > 1000000) errores.aumento = "Monto de aporte inválido.";
    if (!Object.keys(errores).length && totalCambioInicio(cambio, aumento) > 1000000)
      errores.aumento = "El cambio total no puede superar $1,000,000.";
    if (Object.keys(errores).length) return json({ ok: false, error: "Revisa el cambio inicial.", errores }, 422);
    if (!(await sinCorte())) return json({ ok: false, error: "El corte de este turno ya se entregó; el cambio inicial ya no se puede cambiar." }, 409);
    // Una página antigua enviaba un único total. Impedir que sobreescriba un
    // inicio nuevo con aporte automático y produzca un doble conteo.
    if (c.aumento === undefined && await env.DB.prepare("SELECT 1 FROM caja_extra WHERE id = ?")
      .bind(idAumentoInicio(s.dia, s.turno)).first())
      return json({ ok: false, error: "Actualiza la tablet para corregir el cambio inicial con sus dos importes." }, 409);
    let inicio;
    try {
      inicio = await guardarCambioInicio(env,
        { dia: s.dia, turno: s.turno, persona: s.persona, recibido: cambio, aumento }, ahora);
    } catch (e) {
      if (e?.code === "INICIO_OBSOLETO") return json({ok:false,error:e.message},409);
      throw e;
    }
    return recordar(json({ ok: true, inicio }));
  }

  if (partes[0] === "corte" && request.method === "POST") {
    const corteExistente = await env.DB.prepare("SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?").bind(s.dia, s.turno).first();
    let anteriorAutorizado=null, anteriorPendiente=null;
    if (!corteExistente) {
      // Una sesión iniciada antes de sincronizar la hoja también debe comprobar
      // el turno anterior al cerrar. Nunca mezclar el efectivo de dos turnos.
      anteriorPendiente = await turnoPrevioSinCorte(env, s.dia, s.turno);
      anteriorAutorizado=await excepcionCortePrevio(env,s.dia,s.turno,anteriorPendiente);
      // Advertencia auditada, nunca una condición para guardar el corte actual.
      if (cierreAnticipado(s.turno, new Date(ahora)) && c.confirmar_cierre_anticipado !== true)
        return json({ ok: false, requiere_confirmacion_anticipada: true,
          error: "Estás intentando cerrar un turno antes de su horario de salida. Confirma que realmente corresponde a este turno." }, 409);
    }
    const efectivo = numero(c.efectivo), tarjeta = c.tarjeta === "" || c.tarjeta == null ? null : numero(c.tarjeta);
    const opcional = v => v === "" || v == null ? 0 : numero(v);
    const sobre = opcional(c.sobre), cambioSig = opcional(c.cambio_sig);
    const sinRecortar = Array.isArray(c.retiros) ? c.retiros : [];
    const retiros = sinRecortar.slice(0, 20).map(r => ({ id: r && r.id != null ? String(r.id) : crypto.randomUUID(), concepto: texto(r && r.concepto, 80), monto: numero(r && r.monto) }));
    const errores = {};
    if (!(efectivo >= 0) || efectivo > 1000000) errores.efectivo = "Escribe el efectivo que contaste.";
    if (tarjeta !== null && (!(tarjeta >= 0) || tarjeta > 1000000)) errores.tarjeta = "Monto inválido.";
    if (!(sobre >= 0) || sobre > 1000000) errores.sobre = "Monto del sobre inválido.";
    if (!(cambioSig >= 0) || cambioSig > 1000000) errores.cambio_sig = "Monto del cambio inválido.";
    const retiroIDs = retiros.map(r => r.id);
    if (retiroIDs.some(x => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(x)) || new Set(retiroIDs).size !== retiroIDs.length) errores.retiros = "Los retiros del corte tienen identificadores inválidos o repetidos. Actualiza antes de guardar.";
    if (sinRecortar.length > 20) errores.retiros = "Máximo 20 retiros en un corte; no se omitirá ninguno silenciosamente.";
    else if (retiros.some(r => r.concepto.length < 2 || !(r.monto > 0) || r.monto > 1000000))
      errores.retiros = "Cada retiro necesita concepto y monto válido.";
    const repartido = sobre + cambioSig + retiros.reduce((a, r) => a + (r.monto || 0), 0);
    // Todo el efectivo contado tiene que quedar repartido: en el sobre, en retiros o como cambio para el siguiente turno
    const difRep = Math.round((efectivo - repartido) * 100) / 100;
    if (!errores.efectivo && difRep < -0.009) errores.sobre = `Repartiste $${(-difRep).toFixed(2)} más de lo que contaste. Revisa el sobre, los retiros y el cambio.`;
    else if (!errores.efectivo && difRep > 0.009) errores.sobre = `Faltan $${difRep.toFixed(2)} por repartir. Todo el efectivo contado va en el sobre, en un retiro o como cambio para el siguiente turno.`;
    if (Object.keys(errores).length) return json({ ok: false, error: "Revisa el corte.", errores }, 422);
    // Protección en servidor: un retiro final podría corresponder al mismo
    // gasto pagado antes del conteo. Nunca asumir duplicidad ni borrar datos.
    const gastosPrevios = (await env.DB.prepare(
      "SELECT concepto, monto FROM caja_gastos WHERE dia = ? AND turno = ? AND COALESCE(origen, 'caja') = 'caja' AND forma = 'EFECTIVO' AND creado <= ?"
    ).bind(s.dia, s.turno, ahora).all()).results;
    const normal = v => String(v || "").trim().toUpperCase().normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
    const coinciden = retiros.filter(x => gastosPrevios.some(g =>
      normal(g.concepto) === normal(x.concepto) &&
      Math.round(Number(g.monto) * 100) === Math.round(x.monto * 100)));
    if (coinciden.length && c.pagos_distintos_confirmados !== true)
      return json({ ok: false, error: "Hay un retiro con el mismo concepto e importe que un gasto de este turno. Corrige la captura duplicada o confirma que son pagos diferentes.", errores: { retiros: "Posible gasto duplicado al repartir." } }, 409);
    // Corte, su historial y el cierre del turno en una sola operación (o se guarda todo o nada)
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO turno_cortes (dia, turno, mes, persona, efectivo, tarjeta, notas, creado, actualizado, veces, con_cambio, sobre, cambio_sig, retiros) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)
      ON CONFLICT (dia, turno) DO UPDATE SET persona = excluded.persona, efectivo = excluded.efectivo, tarjeta = excluded.tarjeta, notas = excluded.notas, actualizado = excluded.actualizado, veces = turno_cortes.veces + 1, con_cambio = 1,
        sobre = excluded.sobre, cambio_sig = excluded.cambio_sig, retiros = excluded.retiros`)
        .bind(s.dia, s.turno, s.dia.slice(0, 7), s.persona, efectivo, tarjeta, texto(c.notas, 500) || null, ahora, ahora, sobre, cambioSig, JSON.stringify(retiros)),
      env.DB.prepare("INSERT INTO turno_cortes_hist (dia, turno, mes, persona, datos, creado) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(s.dia, s.turno, s.dia.slice(0, 7), s.persona, JSON.stringify({ efectivo, tarjeta, sobre, cambio_sig: cambioSig, retiros, notas: texto(c.notas, 500) || null, cierre_anticipado_confirmado: !corteExistente && cierreAnticipado(s.turno, new Date(ahora)), corte_anterior_autorizado: anteriorAutorizado, corte_anterior_pendiente: anteriorPendiente }), ahora),
      env.DB.prepare("DELETE FROM turno_abierto WHERE dia = ? AND turno = ?").bind(s.dia, s.turno),
      env.DB.prepare("UPDATE turno_sesiones SET fin=?,motivo='corte' WHERE dia=? AND turno=? AND fin IS NULL").bind(Date.now(),s.dia,s.turno)
    ]);
    // Al celular de la administración: cómo se repartió el efectivo del turno
    try {
      const gastos = (await env.DB.prepare("SELECT concepto, monto FROM caja_gastos WHERE dia = ? AND turno = ? AND COALESCE(origen, 'caja') = 'caja' ORDER BY creado").bind(s.dia, s.turno).all()).results;
      const extras = (await env.DB.prepare("SELECT concepto, detalle, monto FROM caja_extra WHERE dia = ? AND turno = ? ORDER BY creado").bind(s.dia, s.turno).all()).results;
      const veces = (await env.DB.prepare("SELECT veces FROM turno_cortes WHERE dia = ? AND turno = ?").bind(s.dia, s.turno).first() || {}).veces || 1;
      await notificar(env, "admin", pushCorte({ dia: s.dia, turno: s.turno, nombre: s.nombre, efectivo, tarjeta, sobre, cambioSig, retiros, gastos, extras, corregido: veces > 1 }));
    } catch (err) { console.error("corte: push", err && err.message); }
    const respuesta=json({ok:true,sesion_cerrada:true},200,{"Set-Cookie":cookie("",0)});
    // El corte ya está confirmado en D1; un fallo de KV no debe simular un corte fallido.
    try { return await recordar(respuesta); } catch { return respuesta; }
  }

  return json({ ok: false, error: "Ruta no encontrada." }, 404);
}

// Notificación del corte: sobre, cambio, retiros, gastos e ingresos extra del turno
const pesos = v => "$" + (Number(v) || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const TURNO_NOM = { "MAÑANA": "Mañana", TARDE: "Tarde", NOCHE: "Noche" };
export function pushCorte({ dia, turno, nombre, efectivo, tarjeta, sobre, cambioSig, retiros = [], gastos = [], extras = [], corregido }) {
  const suma = l => l.reduce((a, x) => a + (Number(x.monto) || 0), 0);
  const cuales = (l, f) => { const n = l.map(f).filter(Boolean); return n.length ? ` (${n.slice(0, 3).join(", ")}${n.length > 3 ? ` y ${n.length - 3} más` : ""})` : ""; };
  const lineas = [`Sobre ${pesos(sobre)} · Cambio ${pesos(cambioSig)}`];
  if (retiros.length) lineas.push(`Retiros ${pesos(suma(retiros))}${cuales(retiros, r => r.concepto)}`);
  lineas.push(gastos.length ? `Gastos ${pesos(suma(gastos))}${cuales(gastos, g => g.concepto)}` : "Sin gastos");
  if (extras.length) lineas.push(`Ingresos extra ${pesos(suma(extras))}${cuales(extras, x => x.detalle ? `${x.concepto} ${x.detalle}` : x.concepto)}`);
  lineas.push(`Contó ${pesos(efectivo)}${tarjeta != null ? ` · Vouchers ${pesos(tarjeta)}` : ""}`);
  const k = `${dia}|${turno}`;
  return {
    titulo: `${corregido ? "Corte corregido" : "Corte entregado"} · ${TURNO_NOM[turno] || turno} ${dia.slice(8, 10)}/${dia.slice(5, 7)} · ${nombre}`,
    cuerpo: lineas.join("\n"), sec: "corte:" + k, url: "/panel?abrir=" + encodeURIComponent("corte:" + k), etiqueta: "corte-" + k
  };
}

const escHtml = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
function correoIncidencia(d, s) {
  const g = { leve: ["Leve", "#1d7a3a"], media: ["Media", "#b26b00"], grave: ["Grave", "#b42318"] }[d.gravedad] || ["Media", "#b26b00"];
  return {
    asunto: `Incidencia ${g[0].toLowerCase()}: ${d.titulo}`.slice(0, 180),
    texto: `Incidencia ${g[0].toLowerCase()} reportada desde la tablet.\n\n${d.titulo}\nGravedad: ${g[0]}\nDónde: ${d.area}\nReportó: ${d.quien || s.nombre} (capturó ${s.nombre}) · turno ${s.turno}${d.detalle ? "\n\n" + d.detalle : ""}\n\nAgenda: https://basculaypension.com/panel#agenda`,
    html: `<div style="font-family:system-ui,sans-serif;font-size:15px"><p style="color:${g[1]};margin:0;font-weight:600">Incidencia ${escHtml(g[0].toLowerCase())} · tablet de turno</p><h2 style="margin:4px 0 8px">${escHtml(d.titulo)}</h2><p style="margin:0 0 4px"><b>Gravedad:</b> ${escHtml(g[0])}</p><p style="margin:0 0 4px"><b>Dónde:</b> ${escHtml(d.area)}</p><p style="margin:0 0 12px"><b>Reportó:</b> ${escHtml(d.quien || s.nombre)} · capturó ${escHtml(s.nombre)} · turno ${escHtml(s.turno)}</p>${d.detalle ? `<p>${escHtml(d.detalle)}</p>` : ""}<p><a href="https://basculaypension.com/panel#agenda">Abrir la agenda</a></p></div>`
  };
}

const RES_TXT = { cumplida: "Cumplida", parcial: "Cumplida en parte", no: "No se pudo" };
function correoTarea(t, resultado, nota, conFoto, s) {
  const r = RES_TXT[resultado];
  return {
    asunto: `Tarea ${r.toLowerCase()}: ${t.titulo}`.slice(0, 180),
    texto: `Informe de tarea desde la tablet.\n\n${t.titulo}\nResultado: ${r}\nEncargado: ${s.nombre} · turno ${s.turno}${nota ? "\nObservaciones: " + nota : ""}${conFoto ? "\nCon foto de evidencia (en el panel)." : ""}\n\nAgenda: https://basculaypension.com/panel#agenda`,
    html: `<div style="font-family:system-ui,sans-serif;font-size:15px"><p style="color:${resultado === "cumplida" ? "#1a7f37" : "#9a6700"};margin:0;font-weight:600">Tarea · ${escHtml(r)}</p><h2 style="margin:4px 0 8px">${escHtml(t.titulo)}</h2><p style="margin:0 0 12px"><b>Encargado:</b> ${escHtml(s.nombre)} · turno ${escHtml(s.turno)}</p>${nota ? `<p><b>Observaciones:</b> ${escHtml(nota)}</p>` : ""}${conFoto ? "<p>Con foto de evidencia (en el panel).</p>" : ""}<p><a href="https://basculaypension.com/panel#agenda">Abrir la agenda</a></p></div>`
  };
}

const SW = `const C = "turno-v2";${swPush("/turno")}
self.addEventListener("install", e => { e.waitUntil(caches.open(C).then(c => c.addAll(["/turno", "/img/logo.png", "/img/turno-192.png"])).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C).map(x => caches.delete(x))))); self.clients.claim(); });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  // La página: primero internet; sin conexión, la copia guardada
  if (e.request.mode === "navigate" && u.pathname === "/turno") {
    e.respondWith(fetch(e.request).then(r => { if (r.ok && r.type === "basic") { const c = r.clone(); caches.open(C).then(x => x.put("/turno", c)); } return r; }).catch(() => caches.match("/turno")));
  } else if (u.pathname.startsWith("/img/") || u.pathname.startsWith("/turno/avatar/")) {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
  }
});`;

const MANIFIESTO = {
  name: "Turno · El Castaño", short_name: "Turno", start_url: "/turno", scope: "/turno", display: "standalone",
  background_color: "#111214", theme_color: "#111214", orientation: "any",
  icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }]
};

// ---------------------------------------------------------------------------
// Administración desde el panel: /panel/api/turno/...
// ---------------------------------------------------------------------------
export async function turnoAdmin(request, env, url, partes) {
  await asegurarEsquemaTurno(env);

  if (partes.length === 1 && request.method === "GET") {
    await liberarTurnoVencido(env);
    const ahora = new Date().toISOString();
    const personas = (await env.DB.prepare("SELECT clave, nombre, activo, avatar, avatar_base, foto_ver, prefs, colaborador, pin_hash IS NOT NULL AS tiene_pin, bloqueado_hasta, ultimo_acceso FROM turno_personas ORDER BY activo DESC, clave").all()).results
      .map(p => ({ clave: p.clave, nombre: p.nombre || p.clave, perfil: nombrePerfil(p), activo: !!p.activo, colaborador: p.colaborador || null, avatar: avatarValido(p.avatar), avatar_base: p.avatar_base || null, avatar_url: urlAvatar(p, true), foto_url: p.foto_ver ? urlAvatar({ ...p, avatar: "foto" }, true) : null, tiene_pin: !!p.tiene_pin, bloqueado: !!(p.bloqueado_hasta && p.bloqueado_hasta > ahora), ultimo_acceso: p.ultimo_acceso }));
    // Últimos cortes entregados con su comparación
    const conteos = (await env.DB.prepare("SELECT * FROM turno_cortes WHERE COALESCE(admin, 0) = 0 ORDER BY dia DESC, actualizado DESC LIMIT 12").all()).results;
    let cortes = [];
    if (conteos.length) {
      const dias = [...new Set(conteos.map(x => x.dia))];
      const q = dias.map(() => "?").join(",");
      const movs = (await env.DB.prepare(`SELECT * FROM caja_mov WHERE dia IN (${q})`).bind(...dias).all()).results;
      const gastos = (await env.DB.prepare(`SELECT * FROM caja_gastos WHERE dia IN (${q}) AND COALESCE(origen, 'caja') = 'caja'`).bind(...dias).all()).results;
      const extras = (await env.DB.prepare(`SELECT * FROM caja_extra WHERE dia IN (${q})`).bind(...dias).all()).results;
      const inicios = (await env.DB.prepare(`SELECT * FROM turno_inicio WHERE dia IN (${q})`).bind(...dias).all()).results;
      const claves = new Set(conteos.map(x => x.dia + "|" + x.turno));
      cortes = unirConteos(calcularCortes(movs, gastos, extras, inicios), conteos).filter(c => claves.has(c.dia + "|" + c.turno));
    }
    let abierto = await env.DB.prepare("SELECT persona, dia, turno, desde FROM turno_abierto WHERE id = 1").first();
    if (abierto && await env.DB.prepare("SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?").bind(abierto.dia, abierto.turno).first()) abierto = null;
    await vencerSesiones(env);
    const historial_sesiones=(await env.DB.prepare("SELECT persona,dia,turno,desde,vence,fin,motivo FROM turno_sesiones ORDER BY desde DESC LIMIT 30").all()).results;
    const referencia=abierto || {dia:diaDeTurno(turnoEnCurso()),turno:turnoEnCurso()};
    const corte_previo_pendiente=await turnoPrevioSinCorte(env,referencia.dia,referencia.turno);
    const corte_previo_autorizado=await excepcionCortePrevio(env,referencia.dia,referencia.turno,corte_previo_pendiente);
    return json({ ok: true, personas, cortes, abierto: abierto || null, avatares: Object.keys(AVATARES),historial_sesiones,corte_previo_pendiente,corte_previo_autorizado,cortes_pendientes:await cortesPendientes(env) });
  }

  // Revocar el acceso personal sin liberar ni modificar la caja.
  if(partes[1]==="sesiones" && partes[2]==="cerrar" && request.method==="POST"){
    const datos=await request.json().catch(()=>({}));
    const clave=String(datos.clave||"");
    if(!await env.DB.prepare("SELECT 1 FROM turno_personas WHERE clave=?").bind(clave).first()) return json({ok:false,error:"Encargado no encontrado."},404);
    await env.DB.batch([
      env.DB.prepare("UPDATE turno_personas SET ses_gen=COALESCE(ses_gen,0)+1 WHERE clave=?").bind(clave),
      cierrePersonaSQL(env,clave,"administracion")
    ]);
    return json({ok:true});
  }
  // La administración libera la tablet cuando un turno quedó sin corte (por ejemplo, el encargado ya no regresa)
  // Cerrar el turno abierto sin corte: termina la sesión de esa persona y libera la tablet
  if ((partes[1] === "liberar" || partes[1] === "cerrar") && request.method === "POST") {
    const ab = await env.DB.prepare("SELECT persona,dia,turno FROM turno_abierto WHERE id = 1").first();
    const datos=await request.json().catch(()=>({}));
    if(!ab || datos.persona!==ab.persona || datos.dia!==ab.dia || datos.turno!==ab.turno)
      return json({ok:false,error:"El turno abierto cambió o la pantalla es anterior. Actualiza antes de liberar."},409);
    await env.DB.batch([
      env.DB.prepare("UPDATE turno_personas SET ses_gen=COALESCE(ses_gen,0)+1 WHERE clave=? AND EXISTS(SELECT 1 FROM turno_abierto WHERE id=1 AND persona=? AND dia=? AND turno=?)").bind(ab.persona,ab.persona,ab.dia,ab.turno),
      env.DB.prepare("UPDATE turno_sesiones SET fin=?,motivo='liberacion' WHERE persona=? AND dia=? AND turno=? AND fin IS NULL AND EXISTS(SELECT 1 FROM turno_abierto WHERE id=1 AND persona=? AND dia=? AND turno=?)").bind(Date.now(),ab.persona,ab.dia,ab.turno,ab.persona,ab.dia,ab.turno),
      env.DB.prepare("DELETE FROM turno_abierto WHERE id=1 AND persona=? AND dia=? AND turno=?").bind(ab.persona,ab.dia,ab.turno)
    ]);
    return json({ ok: true });
  }

  // Turno activo (para el Inicio del panel): quién está, desde cuándo y con cuánto cambio empezó
  if (partes[1] === "activo" && request.method === "GET") {
    await liberarTurnoVencido(env);
    const ab = await env.DB.prepare("SELECT a.persona, a.dia, a.turno, a.desde, p.nombre FROM turno_abierto a LEFT JOIN turno_personas p ON p.clave = a.persona WHERE a.id = 1").first();
    if (!ab || await env.DB.prepare("SELECT 1 FROM turno_cortes WHERE dia = ? AND turno = ?").bind(ab.dia, ab.turno).first()) return json({ ok: true, activo: null });
    const ini = await env.DB.prepare("SELECT cambio FROM turno_inicio WHERE dia = ? AND turno = ?").bind(ab.dia, ab.turno).first();
    return json({ ok: true, activo: { ...ab, nombre: ab.nombre || ab.persona, cambio_inicial: ini ? ini.cambio : null } });
  }

  if (partes[1] === "avatar" && partes[2] === "c" && request.method === "GET") return servirAvatarDe(env, partes[3], url);
  if (partes[1] === "vinculos" && request.method === "GET") {
    const filas = (await env.DB.prepare("SELECT clave, colaborador FROM turno_personas WHERE colaborador IS NOT NULL").all()).results;
    return json({ ok: true, vinculos: Object.fromEntries(filas.map(f => [f.colaborador, f.clave])) });
  }
  if (partes[1] === "avatar" && partes[2] === "p" && request.method === "GET") return servirFotoPerfil(env, partes[3]);
  if (partes[1] === "avatar" && request.method === "GET") return servirAvatar(partes[2]);

  if (partes[1] === "foto" && request.method === "GET") {
    const respuesta = await servirFoto(env, partes[2]);
    let clave = ""; try { clave = decodeURIComponent(partes[2] || ""); } catch {}
    if (/^tf:(aviso|inc):/.test(clave)) respuesta.headers.set("Cache-Control", "private, no-store");
    return respuesta;
  }

  if (partes[1] === "personas" && partes[3] === "eliminar" && request.method === "POST") {
    await env.DB.batch([cierrePersonaSQL(env,partes[2],"baja"),env.DB.prepare("DELETE FROM turno_personas WHERE clave = ?").bind(partes[2])]);
    await env.FILES.delete("perfil:" + String(partes[2] || "").toUpperCase());
    return json({ ok: true });
  }

  if (partes[1] === "personas" && partes.length <= 3 && request.method === "POST") {
    let c; try { c = await request.json(); } catch { return json({ ok: false, error: "Datos inválidos." }, 400); }
    const clave = texto(partes[2] || c.clave, 12).toUpperCase();
    if (!/^[A-ZÑ0-9]{2,12}$/.test(clave)) return json({ ok: false, error: "La clave debe tener de 2 a 12 letras o números.", errores: { clave: "Clave inválida." } }, 422);
    const previa = await env.DB.prepare("SELECT * FROM turno_personas WHERE clave = ?").bind(clave).first();
    if (!partes[2] && previa) return json({ ok: false, error: "Ya existe esa clave.", errores: { clave: "Ya existe." } }, 409);
    if (partes[2] && !previa) return json({ ok: false, error: "No existe esa persona." }, 404);
    const nombre = "nombre" in c ? texto(c.nombre, 60) || clave : previa ? previa.nombre : clave;
    const activo = "activo" in c ? (c.activo ? 1 : 0) : previa ? previa.activo : 1;
    // Avatar base: el de la galería que asigna la administración. La persona elige en la tablet entre ese,
    // su foto o sus iniciales; si no usa foto, al cambiar el base se le muestra el nuevo.
    if (c.avatar_base && !Object.hasOwn(AVATARES, c.avatar_base)) return json({ ok: false, error: "Avatar no válido." }, 422);
    const baseAntes = previa && Object.hasOwn(AVATARES, previa.avatar_base) ? previa.avatar_base : null;
    const avatarBase = "avatar_base" in c ? (c.avatar_base || null) : baseAntes;
    let avatar = previa ? avatarValido(previa.avatar) : avatarBase;
    if ("avatar_base" in c && avatar !== "foto" && (avatar === baseAntes || !avatar)) avatar = avatarBase;
    if (c.quitar_foto && avatar === "foto") avatar = avatarBase;
    let fotoVer = previa ? previa.foto_ver : null;
    let colaborador = previa ? previa.colaborador : null;
    if ("colaborador" in c) {
      colaborador = c.colaborador ? String(c.colaborador).slice(0, 60) : null;
      if (colaborador && !(await env.DB.prepare("SELECT 1 FROM colaboradores WHERE id = ?").bind(colaborador).first().catch(() => null))) return json({ ok: false, error: "Ese expediente no existe." }, 422);
      if (colaborador) await env.DB.prepare("UPDATE turno_personas SET colaborador = NULL WHERE colaborador = ? AND clave != ?").bind(colaborador, clave).run();
    }
    if (avatar === "foto" && !fotoVer) avatar = null;
    if (avatar !== "foto" && fotoVer) { await env.FILES.delete("perfil:" + clave); fotoVer = null; }
    let pinHash = previa ? previa.pin_hash : null, sal = previa ? previa.pin_sal : null;
    if (c.pin != null && c.pin !== "") {
      const pin = String(c.pin);
      if (!/^\d{4}$/.test(pin)) return json({ ok: false, error: "El PIN debe ser de 4 números.", errores: { pin: "4 números." } }, 422);
      if (/^(\d)\1{3}$/.test(pin) || "0123456789".includes(pin) || "9876543210".includes(pin)) return json({ ok: false, error: "Ese PIN es muy fácil de adivinar. Usa otro.", errores: { pin: "Muy fácil." } }, 422);
      // Que no se repita entre encargados
      const otros = (await env.DB.prepare("SELECT clave, pin_hash, pin_sal FROM turno_personas WHERE clave != ? AND pin_hash IS NOT NULL").bind(clave).all()).results;
      for (const o of otros) if (await pinCorrecto(pin, o.pin_sal, o.pin_hash)) return json({ ok: false, error: `Ese PIN ya lo usa ${o.clave}. Elige otro.`, errores: { pin: "Repetido." } }, 422);
      sal = hex(crypto.getRandomValues(new Uint8Array(16)));
      pinHash = await hashPin(pin, sal);
    }
    const ahora = new Date().toISOString();
    if (previa) {
      const actualizar=env.DB.prepare("UPDATE turno_personas SET nombre = ?, activo = ?, avatar = ?, avatar_base = ?, foto_ver = ?, colaborador = ?, pin_hash = ?, pin_sal = ?, fallas = CASE WHEN ? THEN 0 ELSE fallas END, bloqueado_hasta = CASE WHEN ? THEN NULL ELSE bloqueado_hasta END, ses_gen=COALESCE(ses_gen,0)+? WHERE clave = ?")
        .bind(nombre, activo, avatar, avatarBase, fotoVer, colaborador, pinHash, sal, c.desbloquear || c.pin ? 1 : 0, c.desbloquear || c.pin ? 1 : 0, (!activo || sal!==previa.pin_sal)?1:0, clave);
      if(!activo || sal!==previa.pin_sal) await env.DB.batch([actualizar,cierrePersonaSQL(env,clave,!activo?"desactivacion":"cambio_pin")]);
      else await actualizar.run();
    } else {
      await env.DB.prepare("INSERT INTO turno_personas (clave, nombre, activo, avatar, avatar_base, colaborador, pin_hash, pin_sal, creado) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(clave, nombre, activo, avatarBase, avatarBase, colaborador, pinHash, sal, ahora).run();
    }
    return json({ ok: true, clave });
  }

  return json({ ok: false, error: "Ruta no encontrada." }, 404);
}
