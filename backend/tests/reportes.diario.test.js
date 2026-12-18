const test = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const jwt = require("jsonwebtoken");

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-only-secret-for-daily-summary";

const app = require("../src/app");
const { pool } = require("../src/config/database");
const reportesService = require("../src/services/reportes.service");

function simularConsultas(t, respuestas = () => [[], []]) {
  const original = pool.query;
  const consultas = [];
  pool.query = async (sql, valores) => {
    consultas.push({ sql, valores });
    return respuestas(sql);
  };
  t.after(() => { pool.query = original; });
  return consultas;
}

// mysql2 devuelve los DECIMAL como texto: el resumen los entrega como números
function respuestasDelDia(sql) {
  if (sql.includes("COUNT(DISTINCT mi.produccion_id)")) return [[{ registros: 3, ordenes: 2, unidades: "450.00" }], []];
  if (sql.includes("GROUP BY i.id")) {
    return [[
      { linea: "Sencilla PP", medida: "6 x 9", calibre: "1", color: "Natural", unidades: "300.00" },
      { linea: "Cargadera", medida: "T15", calibre: "2", color: "Blanco", unidades: "150.00" },
    ], []];
  }
  if (sql.includes("GROUP BY mi.tipo")) {
    return [[
      { tipo: "produccion", unidades: "450.00" },
      { tipo: "ingreso_manual", unidades: "50.00" },
      { tipo: "venta", unidades: "200.00" },
      { tipo: "salida_manual", unidades: "10.00" },
    ], []];
  }
  if (sql.includes("AS existencias")) return [[{ existencias: "5400.00" }], []];
  if (sql.includes("COUNT(*) AS numero_ventas")) return [[{ numero_ventas: 2, total_vendido: "380000.00" }], []];
  if (sql.includes("FROM ventas_detalle")) return [[{ unidades: "200.00" }], []];
  return [[], []];
}

test("sin fecha el resumen es el de hoy y cada consulta queda limitada a ese día", async (t) => {
  const consultas = simularConsultas(t, respuestasDelDia);
  const resumen = await reportesService.resumenDiario(undefined, {}, new Date(2026, 11, 17, 15, 30));

  assert.equal(resumen.fecha, "2026-12-17");
  assert.equal(resumen.esHoy, true);
  const delDia = consultas.filter((c) => !c.sql.includes("AS existencias"));
  for (const consulta of delDia) assert.deepEqual(consulta.valores, ["2026-12-17", "2026-12-18"]);
  assert.deepEqual(resumen.produccion, {
    unidades: 450,
    registros: 3,
    ordenes: 2,
    porVariante: [
      { linea: "Sencilla PP", medida: "6 x 9", calibre: "1", color: "Natural", unidades: 300 },
      { linea: "Cargadera", medida: "T15", calibre: "2", color: "Blanco", unidades: 150 },
    ],
  });
  assert.equal(resumen.inventario.entradas, 500);
  assert.equal(resumen.inventario.salidas, 210);
  assert.equal(resumen.inventario.porTipo.saldo_inicial, 0);
  assert.equal(resumen.inventario.existencias_cierre, 5400);
});

test("las existencias al cierre descuentan lo que se movió después de ese día", async (t) => {
  const consultas = simularConsultas(t, respuestasDelDia);
  const resumen = await reportesService.resumenDiario("2026-12-10", {}, new Date(2026, 11, 17));

  assert.equal(resumen.esHoy, false);
  const cierre = consultas.find((c) => c.sql.includes("AS existencias"));
  assert.match(cierre.sql, /mi\.fecha >= \?/);
  assert.deepEqual(cierre.valores, [["saldo_inicial", "ingreso_manual", "produccion"], "2026-12-11"]);
});

// CR-021: las ventas (dinero) son solo del administrador
test("las ventas del día solo se consultan cuando se piden", async (t) => {
  const consultas = simularConsultas(t, respuestasDelDia);
  const sinVentas = await reportesService.resumenDiario("2026-12-17");
  assert.equal(sinVentas.ventas, null);
  assert.ok(!consultas.some((c) => /FROM ventas/.test(c.sql)), "el supervisor no debe consultar ventas");

  const conVentas = await reportesService.resumenDiario("2026-12-17", { incluirVentas: true });
  assert.deepEqual(conVentas.ventas, { numero_ventas: 2, total_vendido: 380000, unidades: 200 });
});

test("un día sin movimientos empieza en cero", async (t) => {
  simularConsultas(t, (sql) => {
    if (sql.includes("COUNT(DISTINCT mi.produccion_id)")) return [[{ registros: 0, ordenes: 0, unidades: 0 }], []];
    if (sql.includes("AS existencias")) return [[{ existencias: "900.00" }], []];
    if (sql.includes("COUNT(*) AS numero_ventas")) return [[{ numero_ventas: 0, total_vendido: 0 }], []];
    if (sql.includes("FROM ventas_detalle")) return [[{ unidades: 0 }], []];
    return [[], []];
  });
  const resumen = await reportesService.resumenDiario("2026-12-18", { incluirVentas: true });
  assert.equal(resumen.produccion.unidades, 0);
  assert.deepEqual(resumen.produccion.porVariante, []);
  assert.equal(resumen.inventario.entradas, 0);
  assert.equal(resumen.inventario.salidas, 0);
  assert.equal(resumen.inventario.existencias_cierre, 900);
  assert.deepEqual(resumen.ventas, { numero_ventas: 0, total_vendido: 0, unidades: 0 });
});

test("el último día del año termina en el primero del siguiente", async (t) => {
  const consultas = simularConsultas(t, respuestasDelDia);
  await reportesService.resumenDiario("2026-12-31");
  assert.deepEqual(consultas[0].valores, ["2026-12-31", "2027-01-01"]);
});

test("una fecha mal escrita o que no existe responde 400 sin consultar la base", async (t) => {
  const consultas = simularConsultas(t, respuestasDelDia);
  for (const fecha of ["2026/12/17", "17-12-2026", "2026-02-30", "2026-13-01", ["2026-12-17"], "2026-12-17' OR 1=1"]) {
    await assert.rejects(reportesService.resumenDiario(fecha), (error) => error.statusCode === 400, `fecha ${JSON.stringify(fecha)}`);
  }
  assert.equal(consultas.length, 0);
});

// La ruta del Inicio: administrador con ventas, supervisor sin ventas y los demás roles sin acceso
test("GET /api/reportes/diario respeta los roles y entrega las ventas solo al administrador", async (t) => {
  const ids = { admin: 1, supervisor: 2, operario: 3, vendedor: 4, almacenista: 5 };
  const consultas = simularConsultas(t, respuestasDelDia);
  // El middleware busca al usuario por id: se responde con su rol, activo
  const conUsuarios = pool.query;
  pool.query = async (sql, valores = []) => {
    if (sql.includes("FROM usuarios WHERE id = ?")) {
      return [[{ activo: 1, rol: Object.keys(ids).find((clave) => ids[clave] === valores[0]) }], []];
    }
    return conUsuarios(sql, valores);
  };

  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))));
  await once(server, "listening");
  const get = (ruta, rol) => fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`, {
    headers: { Authorization: `Bearer ${jwt.sign({ id: ids[rol], rol }, process.env.JWT_SECRET)}` },
  });

  const admin = await get("/reportes/diario?fecha=2026-12-17", "admin");
  assert.equal(admin.status, 200);
  const datosAdmin = await admin.json();
  assert.equal(datosAdmin.fecha, "2026-12-17");
  assert.deepEqual(datosAdmin.ventas, { numero_ventas: 2, total_vendido: 380000, unidades: 200 });

  consultas.length = 0;
  const supervisor = await get("/reportes/diario?fecha=2026-12-17", "supervisor");
  assert.equal(supervisor.status, 200);
  assert.equal((await supervisor.json()).ventas, null);
  assert.ok(!consultas.some((c) => /FROM ventas/.test(c.sql)), "el supervisor no debe consultar ventas");

  for (const rol of ["operario", "vendedor", "almacenista"]) {
    assert.equal((await get("/reportes/diario", rol)).status, 403, `${rol} no debe ver el resumen del día`);
  }
  assert.equal((await get("/reportes/diario?fecha=2026-02-30", "admin")).status, 400);
});
