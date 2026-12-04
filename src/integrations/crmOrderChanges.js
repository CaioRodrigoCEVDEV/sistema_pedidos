const pool = require("../config/db");
const { editConfirmedOrderItems, OrderItemEditError } = require("../models/orderItemEdit");
const catalogoCache = require("../utils/catalogoCache");
const showcasesCache = require("../utils/showcasesCache");

async function readOrderSnapshot(db, pvcod) {
  const result = await db.query(
    `SELECT pv.crm_revision, pv.pvsta,
            COALESCE(pv.pvvl, 0)::text AS total_amount,
            i.pviprocod::text AS product_code, NULLIF(i.pviprocorid, 0)::text AS color_code,
            COALESCE(p.prodes, 'Peça ' || i.pviprocod::text) AS description,
            c.cornome AS color_name,
            COALESCE(i.pviqtde, 0)::text AS quantity,
            COALESCE(i.pvivl, 0)::text AS unit_price,
            ROUND(COALESCE(i.pviqtde, 0) * COALESCE(i.pvivl, 0), 4)::text AS line_total
     FROM public.pv pv
     LEFT JOIN public.pvi i ON i.pvipvcod = pv.pvcod
     LEFT JOIN public.pro p ON p.procod = i.pviprocod
     LEFT JOIN public.cores c ON c.corcod = i.pviprocorid
     WHERE pv.pvcod = $1
     ORDER BY i.pviprocod, i.pviprocorid`, [pvcod]);
  const [order] = result.rows;
  if (!order) return null;
  return {
    revision: order.crm_revision,
    cancelled: String(order.pvsta).trim() === "X",
    totalAmount: order.total_amount,
    items: result.rows.filter((item) => item.product_code !== null).map((item) => ({
      productCode: item.product_code, colorCode: item.color_code,
      description: item.color_name ? `${item.description} - ${item.color_name}` : item.description,
      quantity: item.quantity, unitPrice: item.unit_price, lineTotal: item.line_total,
    })),
  };
}

async function executeCommand(client, command) {
  const { externalOrderId: pvcod, kind, expectedRevision, items } = command;
  const order = await client.query("SELECT crm_revision, pvsta, pvconfirmado FROM public.pv WHERE pvcod = $1 FOR UPDATE", [pvcod]);
  const [current] = order.rows;
  if (!current) return { error: "ORDER_NOT_FOUND" };
  if (kind === "REFRESH") return { snapshot: await readOrderSnapshot(client, pvcod) };
  if (kind === "CANCEL") {
    if (String(current.pvsta).trim() !== "X") {
      if (String(current.pvconfirmado).trim() !== "S") return { error: "ORDER_NOT_EDITABLE" };
      await client.query("UPDATE public.pv SET pvsta = 'X' WHERE pvcod = $1", [pvcod]);
    }
    return { snapshot: await readOrderSnapshot(client, pvcod) };
  }
  if (kind !== "EDIT_QUANTITIES") throw new Error("Operação de pedido desconhecida");
  if (current.crm_revision !== expectedRevision) return { error: "REVISION_CONFLICT", snapshot: await readOrderSnapshot(client, pvcod) };
  if (String(current.pvsta).trim() !== "A" || String(current.pvconfirmado).trim() !== "S") return { error: "ORDER_NOT_EDITABLE", snapshot: await readOrderSnapshot(client, pvcod) };
  await client.query("SAVEPOINT crm_edit");
  try {
    await editConfirmedOrderItems(client, pvcod, items.map(({ productCode, colorCode, quantity }) => ({
      procod: productCode, pviprocorid: colorCode, pviqtde: quantity,
    })));
    return { snapshot: await readOrderSnapshot(client, pvcod) };
  } catch (error) {
    if (!(error instanceof OrderItemEditError)) throw error;
    await client.query("ROLLBACK TO SAVEPOINT crm_edit");
    const code = error.body.tipo === "estoque_insuficiente" ? "INSUFFICIENT_STOCK"
      : error.body.tipo === "itens_ambiguos" ? "AMBIGUOUS_ITEMS"
      : error.status === 404 ? "ITEM_NOT_FOUND" : "INVALID_ITEMS";
    return { error: code, snapshot: await readOrderSnapshot(client, pvcod) };
  }
}

async function applyOrderCommand(command) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('crm-order-command'), hashtext($1::text))", [command.id]);
    const previous = await client.query("SELECT result FROM public.crm_order_command_results WHERE command_id = $1", [command.id]);
    if (previous.rows.length) {
      await client.query("COMMIT");
      return previous.rows[0].result;
    }
    const result = await executeCommand(client, command);
    await client.query("INSERT INTO public.crm_order_command_results (command_id, result) VALUES ($1, $2)", [command.id, result]);
    await client.query("COMMIT");
    if (!result.error && command.kind !== "REFRESH") {
      catalogoCache.invalidate();
      showcasesCache.invalidate();
    }
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { applyOrderCommand, readOrderSnapshot };
