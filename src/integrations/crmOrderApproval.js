const pool = require("../config/db");
const { applyOrderCommand, readOrderSnapshot } = require("./crmOrderChanges");

const INTERVAL_MS = 15_000;
let running = false;

function config() {
  const baseUrl = process.env.CRM_API_BASE_URL;
  const storeId = process.env.CRM_STORE_ID;
  const secret = process.env.CRM_STORE_SECRET;
  if (!baseUrl || !storeId || !secret) return null;
  const url = new URL(`/api/store-orders/stores/${encodeURIComponent(storeId)}/approved`, baseUrl);
  if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) {
    throw new Error("CRM_API_BASE_URL deve usar HTTPS fora do ambiente local.");
  }
  return { url, secret };
}

async function deliverOne(settings, row) {
  try {
    const snapshot = await readOrderSnapshot(pool, row.pvcod);
    if (!snapshot) throw new Error("Pedido não encontrado para envio ao CRM");
    const response = await fetch(settings.url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${settings.secret}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        externalOrderId: String(row.pvcod),
        approvedAt: row.approved_at.toISOString(),
        ...snapshot,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`CRM respondeu HTTP ${response.status}`);
    await pool.query(
      `UPDATE public.crm_order_approval_outbox
       SET delivered_at = now(), last_error = NULL
       WHERE pvcod = $1 AND revision = $2 AND delivered_at IS NULL`,
      [row.pvcod, snapshot.revision]
    );
  } catch (error) {
    const nextAttempts = row.attempts + 1;
    const retrySeconds = Math.min(3600, 15 * (2 ** Math.min(nextAttempts - 1, 8)));
    const message = String(error.message || "Falha de comunicação").slice(0, 200);
    await pool.query(
      `UPDATE public.crm_order_approval_outbox
       SET attempts = attempts + 1,
           next_attempt_at = now() + ($2 * interval '1 second'),
           last_error = $3
       WHERE pvcod = $1 AND revision = $4 AND delivered_at IS NULL`,
      [row.pvcod, retrySeconds, message, row.revision]
    );
  }
}

async function dispatchApprovals() {
  if (running) return;
  const settings = config();
  if (!settings) return;
  running = true;
  try {
    const result = await pool.query(
      `SELECT pvcod, approved_at, attempts, revision
       FROM public.crm_order_approval_outbox
       WHERE delivered_at IS NULL AND next_attempt_at <= now()
       ORDER BY next_attempt_at, pvcod LIMIT 20`
    );
    for (const row of result.rows) await deliverOne(settings, row);
  } finally {
    running = false;
  }
}

async function dispatchCommands() {
  const settings = config();
  if (!settings) return;
  const headers = { authorization: `Bearer ${settings.secret}`, "content-type": "application/json" };
  const url = new URL("commands", settings.url);
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(10_000) });
  if (response.status === 404) return;
  if (!response.ok) throw new Error(`CRM respondeu HTTP ${response.status}`);
  for (const command of await response.json()) {
    try {
      const result = await applyOrderCommand(command);
      const destination = new URL(`commands/${encodeURIComponent(command.id)}/result`, settings.url);
      const ack = await fetch(destination, {
        method: "POST", headers, body: JSON.stringify(result), signal: AbortSignal.timeout(10_000),
      });
      if (!ack.ok) throw new Error(`CRM respondeu HTTP ${ack.status}`);
    } catch (error) {
      console.error("Falha ao sincronizar operação de pedido:", error.message);
    }
  }
}

let syncing = false;

async function syncOrders() {
  if (syncing) return;
  syncing = true;
  try {
    await dispatchCommands();
  } finally {
    try {
      await dispatchApprovals();
    } finally {
      syncing = false;
    }
  }
}

function startCrmOrderApprovalDispatch() {
  const timer = setInterval(() => {
    syncOrders().catch((error) => {
      console.error("Falha ao sincronizar pedidos com o CRM:", error.message);
    });
  }, INTERVAL_MS);
  timer.unref();
  return timer;
}

module.exports = { dispatchApprovals, startCrmOrderApprovalDispatch };
