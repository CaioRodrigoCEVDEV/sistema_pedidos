const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const jwt = require("jsonwebtoken");
const pool = require("../src/config/db");

const originalQuery = pool.query;
let allow = false, server, origin;
let lastQuery;
pool.query = async (sql, params) => {
  if (String(sql).includes("FROM public.usu_telas")) return { rowCount: allow ? 1 : 0, rows: allow ? [{}] : [] };
  lastQuery = { sql, params };
  return { rowCount: 1, rows: [] };
};

before(async () => {
  const app = express();
  app.use(require("cookie-parser")());
  app.use(express.json());
  app.use(require("../src/routes/pedidosRoutes"));
  app.use(require("../src/routes/devolucoesRoutes"));
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  pool.query = originalQuery;
  await new Promise((resolve) => server.close(resolve));
});

function token(overrides = {}) {
  return jwt.sign({ usucod: 1, usunome: "Teste", usuadm: "N", empusapv: "S", usupv: "S", ...overrides }, "chave-secreta", { expiresIn: "5m" });
}
function get(path, auth) {
  return fetch(origin + path, { headers: { Accept: "application/json", ...(auth ? { Cookie: `token=${auth}` } : {}) }, redirect: "manual" });
}

test("APIs da fase 4 respondem 401 sem sessão", async () => {
  for (const path of ["/pedidos/pendentes", "/pedidos/eventos", "/devolucoes/itens"]) assert.equal((await get(path)).status, 401);
});

test("usuário comum precisa da permissão de cada tela", async () => {
  allow = false;
  assert.equal((await get("/pedidos/pendentes", token())).status, 403);
  assert.equal((await get("/pedidos/eventos", token())).status, 403);
  assert.equal((await get("/devolucoes/itens", token())).status, 403);
  allow = true;
  assert.equal((await get("/pedidos/pendentes", token())).status, 200);
  assert.equal((await get("/devolucoes/itens", token())).status, 200);
});

test("busca por vendedor ou número ignora o período e respeita o acesso do usuário", async () => {
  const auth = token({ usuadm: "S" });
  const params = new URLSearchParams({ q: " Ana_100% ", dataInicio: "2026-09-01" });

  assert.equal((await get(`/pedidos/pendentes?${params}`, auth)).status, 200);
  assert.deepEqual(lastQuery.params, ["S", 1, "N", "%Ana!_100!%%"]);
  assert.match(lastQuery.sql, /usu\.usunome ILIKE \$4/);
  assert.match(lastQuery.sql, /pv\.pvrcacod = \$2/);
  assert.doesNotMatch(lastQuery.sql, /pv\.pvdtcad BETWEEN/);

  params.set("q", "#0021");
  assert.equal((await get(`/pedidos/confirmados?${params}`, auth)).status, 200);
  assert.deepEqual(lastQuery.params, ["S", 1, "S", 21]);
  assert.match(lastQuery.sql, /AND pv\.pvcod = \$4/);
  assert.doesNotMatch(lastQuery.sql, /pv\.pvdtcad BETWEEN/);

  params.set("q", " ");
  assert.equal((await get(`/pedidos/confirmados?${params}`, auth)).status, 200);
  assert.deepEqual(lastQuery.params, ["S", 1, "S", "2026-09-01", "2999-12-31"]);
  assert.match(lastQuery.sql, /pv\.pvdtcad BETWEEN \$4 AND \$5/);
});
