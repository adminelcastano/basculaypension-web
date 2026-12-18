import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import {webcrypto} from "node:crypto";
import {crearSesionesTurno,asegurarRegistroSesiones} from "../src/turno-sesion.js";
test("Sesión conserva HMAC SHA-256, HttpOnly, SameSite=Strict y revocación",()=>{
 const text=readFileSync(new URL("../src/turno-sesion.js",import.meta.url),"utf8");
 assert.match(text,/name: "HMAC", hash: "SHA-256"/);
 assert.match(text,/crypto\.subtle\.sign\("HMAC"/);
 assert.match(text,/igual\(firma, await firmar\(env, datos\)\)/);
 assert.match(text,/HttpOnly; Secure; SameSite=Strict/);
 assert.match(text,/persona\.ses_gen/);
 assert.match(text,/persona\.pin_sal\.slice\(0, 8\)/);
 assert.match(text,/registro\.fin!==null/);
});
test("Sesión cambia al cambiar PIN y al revocarla; no acepta firma alterada",async t=>{
 t.mock.method(Date,"now",()=>Date.parse("2026-10-22T16:00:00Z"));
 const db=new DatabaseSync(":memory:");
 try{
 const enc=new TextEncoder(),hex=b=>[...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
 const b64u=s=>btoa(s).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
 const deB64u=s=>atob(s.replace(/-/g,"+").replace(/_/g,"/"));
 const igual=(a,b)=>a.length===b.length && [...a].every((c,i)=>c===b[i]);
 const p={clave:"ENSAYO",nombre:"Persona ficticia",pin_sal:"sal-segura-ficticia",ses_gen:0,activo:1,prefs:"{}"};
 const kv=new Map(),env={FILES:{async get(k){return kv.get(k)||null},async put(k,v){kv.set(k,v)}},
 DB:{prepare(sql){let args=[];return{bind(...v){args=v;return this;},async run(){return db.prepare(sql).run(...args);},async first(){return sql.includes("FROM turno_personas")?p:db.prepare(sql).get(...args)??null;}}}}};
 await asegurarRegistroSesiones(env);
 const sec=crearSesionesTurno({crypto:webcrypto,enc,hex,b64u,deB64u,SESION_HORAS:14,igual,
  TURNOS:["MAÑANA","TARDE","NOCHE"],avatarValido:()=>null,AVATARES:{},urlAvatar:()=>null,leerPrefs:()=>({})});
 const token=await sec.crearSesion(env,p,"MAÑANA","2026-10-22");
 const req=(v)=>({headers:{get:()=>sec.cookie(v,86400)}});
 const valid=await sec.sesionActual(req(token),env);
 assert.equal(valid.persona,"ENSAYO");
 assert.equal(valid.turno,"MAÑANA");
 assert.match(sec.cookie(token,10),/HttpOnly; Secure; SameSite=Strict/);
 assert.equal(await sec.sesionActual(req(token+"alterada"),env),null);
 p.ses_gen=1;
 assert.equal(await sec.sesionActual(req(token),env),null);
 p.ses_gen=0;p.pin_sal="nuevo-sal-distinto";
 assert.equal(await sec.sesionActual(req(token),env),null);
 }finally{db.close();}
});
