const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const pool = require("../src/config/db");
const { applyOrderCommand } = require("../src/integrations/crmOrderChanges");

test("aplica edição com a cor correta e não repete a movimentação ao reapresentar a operação", async () => {
  const originals = { connect: pool.connect, query: pool.query };
  const completed = new Map();
  const order = { crm_revision: 0, pvconfirmado: "S", pvsta: "A", quantity: 1, total: 10 };
  let stock = 9;
  let writes = 0;
  const client = {
    release() {},
    async query(sql, params = []) {
      if (/^(BEGIN|COMMIT|ROLLBACK|SAVEPOINT|SELECT pg_advisory_xact_lock)/.test(sql)) return { rows: [] };
      if (sql.includes("SELECT result FROM public.crm_order_command_results")) return { rows: completed.has(params[0]) ? [{ result: completed.get(params[0]) }] : [] };
      if (sql.includes("INSERT INTO public.crm_order_command_results")) {
        completed.set(params[0], params[1]);
        return { rows: [] };
      }
      if (sql.includes("FROM public.pv pv")) return { rows: [{
        crm_revision: order.crm_revision, pvsta: order.pvsta, total_amount: String(order.total),
        product_code: "42", color_code: "3", description: "Peça", color_name: "Azul",
        quantity: String(order.quantity), unit_price: "10", line_total: String(order.total),
      }] };
      if (sql.includes("FROM public.pv WHERE") || sql.includes("FROM pv WHERE")) return { rows: [order] };
      if (sql.includes("SELECT pviqtde FROM pvi")) {
        assert.deepEqual(params, ["42", "123", 3]);
        return { rows: [{ pviqtde: order.quantity }] };
      }
      if (sql.includes("FOR UPDATE OF pg")) return { rows: [] };
      if (sql.includes("SELECT COALESCE(procorqtde")) return { rows: [{ procorqtde: stock }] };
      if (sql.includes("UPDATE procor SET procorqtde")) {
        stock -= params[0];
        writes++;
        return { rows: [] };
      }
      if (sql.includes("UPDATE pvi SET pviqtde")) {
        order.quantity = params[0];
        return { rows: [{ pviqtde: order.quantity }] };
      }
      if (sql.includes("crm_revision = crm_revision + 1")) {
        order.crm_revision++;
        order.total = order.quantity * 10;
        return { rows: [{ pvvl: order.total }] };
      }
      if (sql.includes("UPDATE public.pv SET pvsta")) {
        order.pvsta = "X";
        order.crm_revision++;
        stock += order.quantity;
        writes++;
        return { rows: [] };
      }
      throw new Error(sql);
    },
  };
  pool.connect = async () => client;
  pool.query = async () => ({ rows: [{ empusaest: "S" }] });
  try {
    const edit = { id: randomUUID(), externalOrderId: "123", kind: "EDIT_QUANTITIES", expectedRevision: 0,
      items: [{ productCode: "42", colorCode: "3", quantity: 3 }] };
    const response = await applyOrderCommand(edit);
    assert.equal(response.snapshot.revision, 1);
    assert.equal(response.snapshot.items[0].quantity, "3");
    assert.equal(response.snapshot.totalAmount, "30");
    assert.deepEqual(await applyOrderCommand(edit), response);
    assert.equal(stock, 7);
    assert.equal(writes, 1);
    assert.equal((await applyOrderCommand({ ...edit, id: randomUUID() })).error, "REVISION_CONFLICT");
    const denied = await applyOrderCommand({ ...edit, id: randomUUID(), expectedRevision: 1, items: [
      { productCode: "42", colorCode: "3", quantity: 20 },
    ] });
    assert.equal(denied.error, "INSUFFICIENT_STOCK");
    assert.equal(denied.snapshot.revision, 1);
    assert.equal(writes, 1);

    const cancellation = { id: randomUUID(), externalOrderId: "123", kind: "CANCEL" };
    assert.equal((await applyOrderCommand(cancellation)).snapshot.cancelled, true);
    assert.equal((await applyOrderCommand(cancellation)).snapshot.revision, 2);
    assert.equal(order.pvsta, "X");
    assert.equal(stock, 10);
    assert.equal(writes, 2);
  } finally {
    pool.connect = originals.connect;
    pool.query = originals.query;
  }
});
