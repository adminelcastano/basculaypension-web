import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {asegurarContinuidad,liberarTurnoVencido,cortesPendientes} from "../src/turno-continuidad.js";
import {turnoEnCurso} from "../src/turno-tiempo.js";
function ensayo(){
 const db=new DatabaseSync(":memory:");
 db.exec("CREATE TABLE turno_abierto(id INTEGER PRIMARY KEY,persona TEXT,dia TEXT,turno TEXT,desde TEXT);CREATE TABLE turno_cortes(dia TEXT,turno TEXT);CREATE TABLE caja_mov(dia TEXT,turno TEXT,monto REAL);CREATE TABLE turno_inicio(dia TEXT,turno TEXT);CREATE TABLE caja_gastos(dia TEXT,turno TEXT,origen TEXT);CREATE TABLE caja_extra(dia TEXT,turno TEXT);CREATE TABLE caja_admin_movs(dia TEXT,turno TEXT,anulado INTEGER);");
 const env={DB:{prepare(sql){let args=[];return{bind(...v){args=v;return this},async first(){return db.prepare(sql).get(...args)||null},async all(){return{results:db.prepare(sql).all(...args)}},async run(){return{meta:{changes:db.prepare(sql).run(...args).changes}}}}},async batch(stmts){db.exec("BEGIN");try{const r=[];for(const s of stmts)r.push(await s.run());db.exec("COMMIT");return r}catch(e){db.exec("ROLLBACK");throw e}}}};
 return {db,env};
}
test("A las 06:00 libera Noche sin corte y conserva los movimientos; el nuevo turno no se toca",async()=>{
 const {db,env}=ensayo();try{
 await asegurarContinuidad(env);
 db.exec("INSERT INTO turno_abierto VALUES(1,'A','2026-12-18','NOCHE','inicio');INSERT INTO caja_mov VALUES('2026-12-18','NOCHE',42);");
 const fin=Date.parse("2026-12-19T12:00:00Z");
 assert.equal(await liberarTurnoVencido(env,fin-1),false);
 assert.equal(await liberarTurnoVencido(env,fin),true);
 assert.equal(await liberarTurnoVencido(env,fin+1),false);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM turno_cierre_incidencias").get().n,1);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM turno_cortes").get().n,0);
 assert.equal(db.prepare("SELECT monto FROM caja_mov").get().monto,42);
 db.exec("INSERT INTO turno_abierto VALUES(1,'B','2026-12-19','MAÑANA','nuevo');");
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
