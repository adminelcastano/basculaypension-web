import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {asegurarContinuidad,liberarTurnoVencido,cortesPendientes} from "../src/turno-continuidad.js";
import {turnoEnCurso,ventanaTurno,faseTurno,diaDeTurno,local} from "../src/turno-tiempo.js";
import {crearPinTurno} from "../src/turno-pin.js";
import {crearSesionesTurno,asegurarRegistroSesiones,cierreSesionSQL} from "../src/turno-sesion.js";
import {turnoPrevioSinCorte,excepcionCortePrevio,asegurarExcepcionesCorte,cierreAnticipado} from "../src/turno-cierre-prevencion.js";
import {readFileSync} from "node:fs";
function ensayo(){
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE turno_abierto(id INTEGER PRIMARY KEY,persona TEXT,dia TEXT,turno TEXT,desde TEXT);CREATE TABLE turno_cortes(dia TEXT,turno TEXT);CREATE TABLE caja_mov(dia TEXT,turno TEXT,monto REAL);CREATE TABLE turno_inicio(dia TEXT,turno TEXT);CREATE TABLE caja_gastos(dia TEXT,turno TEXT,origen TEXT);CREATE TABLE caja_extra(dia TEXT,turno TEXT);CREATE TABLE caja_admin_movs(dia TEXT,turno TEXT,anulado INTEGER);");
 const env={DB:{prepare(sql){let args=[];return{bind(...v){args=v;return this},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:{changes:db.prepare(sql).run(...args).changes}}}}},async batch(stmts){db.exec("BEGIN");try{const r=[];for(const s of stmts)r.push(await s.run());db.exec("COMMIT");return r}catch(e){db.exec("ROLLBACK");throw e}}}};
 return {db,env};
}
test("El horario no cierra Noche ni altera los movimientos",async()=>{
 const {db,env}=ensayo();try{
 await asegurarContinuidad(env);
 db.exec("INSERT INTO turno_abierto VALUES(1,'A','2026-12-18','NOCHE','inicio');INSERT INTO caja_mov VALUES('2026-12-18','NOCHE',42);");
 const fin=Date.parse("2026-12-19T12:00:00Z");
 assert.equal(await liberarTurnoVencido(env,fin-1),false);
 assert.equal(await liberarTurnoVencido(env,fin),false);
 assert.equal(await liberarTurnoVencido(env,fin+1),false);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM turno_cierre_incidencias").get().n,0);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM turno_cortes").get().n,0);
 assert.equal(db.prepare("SELECT monto FROM caja_mov").get().monto,42);
 db.exec("INSERT OR REPLACE INTO turno_abierto VALUES(1,'B','2026-12-19','MAÑANA','nuevo');");
 assert.equal(await liberarTurnoVencido(env,fin+1),false);
 assert.equal(db.prepare("SELECT persona FROM turno_abierto").get().persona,"B");
 assert.deepEqual((await cortesPendientes(env,fin+1)).map(x=>[x.dia,x.turno]),[["2026-12-18","NOCHE"]]);
 db.exec("INSERT INTO turno_cortes VALUES('2026-12-18','NOCHE');");
 assert.equal((await cortesPendientes(env,fin+1)).length,0);
 }finally{db.close()}
});
test("Sugerencia no salta prematuramente a Tarde ni a Mañana",()=>{
 assert.equal(turnoEnCurso(new Date("2026-12-19T19:45:00Z")),"MAÑANA");
 assert.equal(turnoEnCurso(new Date("2026-12-19T20:00:00Z")),"TARDE");
 assert.equal(turnoEnCurso(new Date("2026-12-19T11:45:00Z")),"NOCHE");
});
test("Se acumulan pendientes de varios turnos sin fabricar cortes",async()=>{
 const {db,env}=ensayo();try{
 await asegurarContinuidad(env);
 db.exec("INSERT INTO caja_mov VALUES('2026-12-18','MAÑANA',1),('2026-12-18','TARDE',2),('2026-12-18','NOCHE',3),('2026-12-19','MAÑANA',4);");
 assert.deepEqual((await cortesPendientes(env,Date.parse("2026-12-19T18:00:00Z"))).map(x=>x.turno),["NOCHE","TARDE","MAÑANA"]);
 }finally{db.close()}
});

test("PIN real sintético: Noche omitida, Mañana entra a las 06:00, entrega su corte y Tarde entra sin excepciones",async t=>{
 const {db,env}=ensayo();try{
  await asegurarContinuidad(env);await asegurarRegistroSesiones(env);await asegurarExcepcionesCorte(env);
  db.exec(`DROP TABLE turno_cortes;CREATE TABLE turno_cortes(dia TEXT,turno TEXT,mes TEXT,persona TEXT,efectivo REAL,tarjeta REAL,notas TEXT,creado TEXT,actualizado TEXT,veces INTEGER,con_cambio INTEGER,sobre REAL,cambio_sig REAL,retiros TEXT,PRIMARY KEY(dia,turno));
  CREATE TABLE turno_cortes_hist(dia TEXT,turno TEXT,mes TEXT,persona TEXT,datos TEXT,creado TEXT);
  ALTER TABLE caja_gastos ADD COLUMN concepto TEXT;ALTER TABLE caja_gastos ADD COLUMN monto REAL;ALTER TABLE caja_gastos ADD COLUMN forma TEXT;ALTER TABLE caja_gastos ADD COLUMN creado TEXT;
  ALTER TABLE caja_extra ADD COLUMN concepto TEXT;ALTER TABLE caja_extra ADD COLUMN detalle TEXT;ALTER TABLE caja_extra ADD COLUMN monto REAL;ALTER TABLE caja_extra ADD COLUMN creado TEXT;
  CREATE TABLE turno_personas(clave TEXT PRIMARY KEY,nombre TEXT,pin_sal TEXT,pin_hash TEXT,activo INTEGER,avatar TEXT,avatar_base TEXT,foto_ver TEXT,prefs TEXT,ses_gen INTEGER,fallas INTEGER,bloqueado_hasta TEXT,ultimo_acceso TEXT);
  INSERT INTO turno_abierto VALUES(1,'A','2026-12-18','NOCHE','inicio');INSERT INTO caja_mov VALUES('2026-12-18','NOCHE',42);`);
  const kv=new Map();env.FILES={async get(k){return kv.get(k)},async put(k,v){kv.set(k,v)}};
  const hex=b=>Buffer.from(b).toString("hex"),enc=new TextEncoder(),crypto=globalThis.crypto;
  const {hashPin,pinCorrecto,pinViejo,igual}=crearPinTurno({enc,hex,crypto});
  for(const [clave,pin] of [["A","1234"],["B","2345"],["C","3456"]]){
    const sal="sal-sintetica-"+clave;
    db.prepare("INSERT INTO turno_personas(clave,nombre,pin_sal,pin_hash,activo,ses_gen,fallas) VALUES(?,?,?,?,1,0,0)").run(clave,clave,sal,await hashPin(pin,sal));
  }
  let reloj=Date.parse("2026-12-19T11:59:00Z");t.mock.method(Date,"now",()=>reloj);
  const RealDate=Date;
  class Reloj extends RealDate {constructor(...a){super(...(a.length?a:[reloj]));}static now(){return reloj;}}
  const TURNOS=["MAÑANA","TARDE","NOCHE"];
  const {crearSesion,sesionActual,cookie}=crearSesionesTurno({crypto,enc,hex,b64u:s=>Buffer.from(s).toString("base64url"),deB64u:s=>Buffer.from(s,"base64url").toString(),SESION_HORAS:14,igual,TURNOS,avatarValido:v=>v,AVATARES:{},urlAvatar:()=>null,leerPrefs:()=>({})});
  const viejo=await crearSesion(env,db.prepare("SELECT * FROM turno_personas WHERE clave='A'").get(),"NOCHE","2026-12-18");
  const src=readFileSync(new URL("../src/turno.js",import.meta.url),"utf8");
  const entrada=src.slice(src.indexOf('  if (partes[0] === "entrar" && request.method === "POST")'),src.indexOf("  // Notificaciones push de la tablet"));
  const corte=src.slice(src.indexOf('  if (partes[0] === "corte" && request.method === "POST")'),src.indexOf('  return json({ ok: false, error: "Ruta no encontrada." }, 404);',src.indexOf('  if (partes[0] === "corte" && request.method === "POST")')));
  const json=(o,status=200,headers={})=>new Response(JSON.stringify(o),{status,headers});
  const vars={env,Date:Reloj,TURNOS,MAX_FALLAS:5,BLOQUEO_MIN:15,pinCorrecto,pinViejo,hashPin,ventanaTurno,faseTurno,diaDeTurno,local,SESION_HORAS:14,liberarTurnoVencido,sesionActual,crearSesion,cookie,cierreSesionSQL,json,turnoPrevioSinCorte,excepcionCortePrevio,cierreAnticipado,crypto,numero:v=>Number(v),texto:(v,n)=>String(v??"").slice(0,n),notificar:async()=>{},pushCorte:o=>o,recordar:async r=>r};
  const ejecutar=new Function(...Object.keys(vars),"return async(request,partes,s,c,ahora)=>{"+entrada+"\n"+corte+"}");const ruta=ejecutar(...Object.values(vars));
  const entrar=(clave,pin,turno,dia)=>ruta(new Request("https://test.invalid/turno/api/entrar",{method:"POST",body:JSON.stringify({clave,pin,turno,dia})}),["entrar"]);
  reloj=Date.parse("2026-12-19T12:00:00Z");
  assert.equal((await entrar("B","0000","MAÑANA")).status,401,"PIN falso no libera el turno");
  assert.equal(db.prepare("SELECT persona FROM turno_abierto").get().persona,"A");
  const res=await entrar("B","2345","MAÑANA");assert.equal(res.status,200,await res.clone().text());
  const req=new Request("https://test.invalid",{headers:{Cookie:res.headers.get("Set-Cookie").split(";")[0]}});
  const s=await sesionActual(req,env);assert.equal(s.persona,"B");assert.equal(s.dia,"2026-12-19");
  assert.equal(db.prepare("SELECT persona FROM turno_abierto").get().persona,"B");
  assert.equal((await entrar("C","3456","MAÑANA")).status,409,"No sustituye a un encargado del mismo turno");
  assert.ok(await sesionActual(new Request("https://test.invalid",{headers:{Cookie:"turno_ses="+viejo}}),env),"Noche sigue autenticada sin depender del horario");
  const re=await entrar("A","1234","NOCHE","2026-12-18");assert.equal(re.status,200);assert.equal(db.prepare("SELECT persona FROM turno_abierto").get().persona,"A");
  reloj=Date.parse("2026-12-19T20:05:00Z");
  assert.equal((await entrar("C","3456","TARDE")).status,200,"Tarde entra mientras Mañana continúa");
  assert.ok(await sesionActual(req,env),"Mañana conserva sesión a las 14:05");
  const rc=await ruta(new Request("https://test.invalid",{method:"POST"}),["corte"],await sesionActual(req,env),{efectivo:2850,sobre:100,cambio_sig:50,retiros:[{id:crypto.randomUUID(),concepto:"Retiro de administración",monto:2700}]},new Reloj().toISOString());
  assert.equal(rc.status,200,await rc.clone().text());
  assert.equal(db.prepare("SELECT COUNT(*) n FROM turno_cortes WHERE turno='NOCHE'").get().n,0);
  assert.equal(db.prepare("SELECT efectivo FROM turno_cortes WHERE turno='MAÑANA'").get().efectivo,2850);
  assert.deepEqual(JSON.parse(db.prepare("SELECT datos FROM turno_cortes_hist").get().datos).corte_anterior_pendiente,{dia:"2026-12-18",turno:"NOCHE"});
  assert.equal(await sesionActual(req,env),null,"Corte cierra sesión");
  assert.equal(db.prepare("SELECT monto FROM caja_mov").get().monto,42);
  reloj=Date.parse("2026-12-19T20:35:00Z");
  assert.equal((await entrar("C","3456","TARDE")).status,200);
 }finally{db.close()}
});
