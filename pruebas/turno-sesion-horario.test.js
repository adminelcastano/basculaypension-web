import test from "node:test";
import assert from "node:assert/strict";
import {ventanaTurno,faseTurno} from "../src/turno-tiempo.js";
import {crearSesionesTurno,cierreSesionSQL,cierrePersonaSQL,vencerSesiones} from "../src/turno-sesion.js";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
const iso=n=>new Date(n).toISOString();
test("Noche cruza medianoche y cierra a las 06:15 del siguiente día",()=>{
 const v=ventanaTurno("2026-12-17","NOCHE");
 assert.equal(iso(v.inicio),"2026-12-18T03:30:00.000Z");
 assert.equal(iso(v.aviso),"2026-12-18T11:45:00.000Z");
 assert.equal(iso(v.fin),"2026-12-18T12:00:00.000Z");
 assert.equal(iso(v.vence),"2026-12-18T12:15:00.000Z");
 assert.equal(faseTurno("2026-12-17","NOCHE",v.fin-1),"normal");
 assert.equal(faseTurno("2026-12-17","NOCHE",v.fin),"entrega");
 assert.equal(faseTurno("2026-12-17","NOCHE",v.vence),"fuera");
});
test("Mañana y tarde: límites y cambio de mes",()=>{
 for(const [turno,fin] of [["MAÑANA","2026-12-31T20:00:00.000Z"],["TARDE","2027-01-01T04:00:00.000Z"],["NOCHE","2027-01-01T12:00:00.000Z"]]){
  const v=ventanaTurno("2026-12-31",turno);
  assert.equal(iso(v.fin),fin);
  assert.equal(v.vence-v.fin,15*60e3);
  assert.equal(faseTurno("2026-12-31",turno,v.inicio-1),"fuera");
  assert.equal(faseTurno("2026-12-31",turno,v.inicio),"normal");
 }
 assert.equal(ventanaTurno("2026-02-30","NOCHE"),null);
});
test("La revocación y el vencimiento no cambian cortes ni turno abierto",async()=>{
 const db=new DatabaseSync(":memory:");
 const env={DB:{prepare(sql){const q=db.prepare(sql);let args=[];return {bind(...v){args=v;return this;},async run(){return q.run(...args)},async first(){return q.get(...args)||null}}}}};
 try{
  await vencerSesiones(env,1000);
  db.exec("CREATE TABLE turno_abierto(persona TEXT); INSERT INTO turno_abierto VALUES('A'); CREATE TABLE turno_cortes(efectivo INTEGER); INSERT INTO turno_cortes VALUES(42);");
  const add=db.prepare("INSERT INTO turno_sesiones(id,persona,dia,turno,desde,vence) VALUES(?,?,?,?,?,?)");
  add.run("1","A","2026-12-17","NOCHE",1,100);
  add.run("2","A","2026-12-18","MAÑANA",1,10000);
  add.run("3","B","2026-12-18","MAÑANA",1,10000);
  await vencerSesiones(env,500);
  await cierrePersonaSQL(env,"A","administracion",600).run();
  await cierreSesionSQL(env,"3","manual",700).run();
  assert.deepEqual(db.prepare("SELECT fin,motivo FROM turno_sesiones ORDER BY id").all().map(x=>[x.fin,x.motivo]),[[100,"seguridad"],[600,"administracion"],[700,"manual"]]);
  assert.equal(db.prepare("SELECT efectivo FROM turno_cortes").get().efectivo,42);
  assert.equal(db.prepare("SELECT persona FROM turno_abierto").get().persona,"A");
 }finally{db.close()}
});
test("Servidor y tablet no bloquean por horario; mantienen PIN y contexto",()=>{
 const js=readFileSync(new URL("../src/turno.js",import.meta.url),"utf8");
 const html=readFileSync(new URL("../src/turno.html",import.meta.url),"utf8");
 assert.doesNotMatch(js,/fase!=="normal" && partes\[0\]!=="corte"/);
 assert.match(js,/sesion_cerrada:true/);
 assert.match(html,/turno:requiere-pin/);
 assert.match(html,/visibilitychange/);
 assert.match(html,/resultado.sesion_cerrada/);
 assert.match(html,/contexto_turno:actor/);
});

test("La cookie vence por seguridad y no por horario; la revocación invalida el acceso",async t=>{
 const db=new DatabaseSync(":memory:");
 const kv=new Map();
 const env={FILES:{async get(k){return kv.get(k)},async put(k,v){kv.set(k,v)}},DB:{prepare(sql){const q=db.prepare(sql);let args=[];return {bind(...v){args=v;return this;},async run(){return q.run(...args)},async first(){return q.get(...args)||null}}}}};
 try{
  const v=ventanaTurno("2026-12-17","NOCHE");
  let reloj=v.fin-60000;t.mock.method(Date,"now",()=>reloj);
  await vencerSesiones(env,reloj);
  db.exec("CREATE TABLE turno_personas(clave TEXT,nombre TEXT,pin_sal TEXT,activo INTEGER,avatar TEXT,avatar_base TEXT,foto_ver TEXT,prefs TEXT,ses_gen INTEGER); INSERT INTO turno_personas VALUES('A','A','123456789abcdef',1,NULL,NULL,NULL,NULL,0);");
  const persona=db.prepare("SELECT * FROM turno_personas").get();
  const sesiones=crearSesionesTurno({crypto:globalThis.crypto,enc:new TextEncoder(),hex:b=>Buffer.from(b).toString("hex"),b64u:s=>Buffer.from(s).toString("base64url"),deB64u:s=>Buffer.from(s,"base64url").toString(),SESION_HORAS:14,igual:(a,b)=>a===b,TURNOS:["NOCHE","MAÑANA","TARDE"],avatarValido:v=>v,AVATARES:{},urlAvatar:()=>null,leerPrefs:()=>({})});
  const token=await sesiones.crearSesion(env,persona,"NOCHE","2026-12-17");
  const req=new Request("https://example.test/turno/api/estado",{headers:{Cookie:"turno_ses="+token}});
  const acceso=await sesiones.sesionActual(req,env);
  assert.equal(acceso.vence_sesion,reloj+14*3600e3);
  assert.ok(acceso.sid);assert.ok(!JSON.stringify(acceso).includes(acceso.sid));
  reloj=v.fin+60000;assert.ok(await sesiones.sesionActual(req,env));
  await cierrePersonaSQL(env,"A","administracion",reloj).run();
  assert.equal(await sesiones.sesionActual(req,env),null);
  const segundo=await sesiones.crearSesion(env,persona,"NOCHE","2026-12-17");
  const req2=new Request("https://example.test/turno/api/estado",{headers:{Cookie:"turno_ses="+segundo}});
  reloj=v.vence+3600e3;assert.ok(await sesiones.sesionActual(req2,env));
  reloj=v.fin+16*3600e3;assert.equal(await sesiones.sesionActual(req2,env),null);
  assert.ok(await sesiones.crearSesion(env,persona,"NOCHE","2026-12-17"),"PIN renovable para un corte atrasado");
 }finally{db.close()}
});
