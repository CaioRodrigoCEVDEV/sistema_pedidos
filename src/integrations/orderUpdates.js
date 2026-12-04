const { Client } = require("pg");
const pool = require("../config/db");

const subscribers = new Set();
let listener;
let listening = false;

function notify(response) {
  if (response.writableEnded || response.destroyed) return;
  if (!response.write("event: pedidos\ndata: {}\n\n")) response.end();
}

function connectListener() {
  if (listener) return;
  const client = new Client(pool.options);
  listener = client;

  function disconnected() {
    if (listener !== client) return;
    listener = undefined;
    listening = false;
    for (const response of subscribers) response.end();
    subscribers.clear();
    void client.end().catch(() => {});
  }

  client.on("error", disconnected);
  client.on("end", disconnected);
  client.on("notification", ({ channel }) => {
    if (listener !== client || channel !== "pedidos_updated") return;
    for (const response of subscribers) notify(response);
  });
  void client.connect().then(async () => {
    if (listener !== client) return;
    await client.query("LISTEN pedidos_updated");
    if (listener !== client) return;
    listening = true;
    for (const response of subscribers) notify(response);
  }).catch(disconnected);
}

function streamOrderUpdates(request, response) {
  response.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
  });
  const expiresAt = Math.min(Date.now() + 300_000, request.token.exp * 1000 || Infinity);
  const heartbeat = setInterval(() => {
    if (response.writableEnded || response.destroyed) return;
    if (Date.now() >= expiresAt || !response.write(": keep-alive\n\n")) response.end();
  }, 15_000);
  heartbeat.unref();
  response.on("close", () => {
    clearInterval(heartbeat);
    subscribers.delete(response);
    if (subscribers.size === 0 && listener) {
      const client = listener;
      listener = undefined;
      listening = false;
      void client.end().catch(() => {});
    }
  });
  subscribers.add(response);
  response.flushHeaders();
  response.write("retry: 5000\n\n");
  if (listening) notify(response);
  else connectListener();
}

module.exports = { streamOrderUpdates };
