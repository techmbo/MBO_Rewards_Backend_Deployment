import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import express from "express";
import { registerPlatformRoutes } from "../src/platform/health/routes.js";
import { metricsMiddleware, metricsRegistry } from "../src/platform/metrics/prometheus.js";
import { requestLoggerMiddleware } from "../src/platform/logging/requestLogger.js";
import { logger } from "../src/platform/logging/logger.js";

async function serve(t, app) {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => server.close(resolve)));
  return (path, options) => fetch("http://127.0.0.1:" + server.address().port + path, options);
}

test("metrics require a dedicated token even when cron is enabled", async t => {
  const previous = { METRICS_TOKEN: process.env.METRICS_TOKEN, CRON_SECRET: process.env.CRON_SECRET };
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const app = express();
  registerPlatformRoutes(app);
  const get = await serve(t, app);
  const scrape = authorization => get("/metrics", { headers: { authorization } });
  process.env.CRON_SECRET = "cron-only";
  delete process.env.METRICS_TOKEN;
  assert.equal((await scrape("Bearer cron-only")).status, 401);
  process.env.METRICS_TOKEN = "metrics-only";
  for (const header of ["", "Basic metrics-only", "Bearer cron-only", "Bearer metrics-onlx", "Bearer metrics-only extra"]) {
    const response = await scrape(header);
    assert.equal(response.status, 401);
    assert.equal(await response.text(), "");
    assert.equal(response.headers.get("cache-control"), "no-store");
  }
  assert.equal((await get("/metrics?token=metrics-only")).status, 401);
  const response = await scrape("Bearer metrics-only");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /mbo_http_requests_total/);
});

test("public health probes preserve status without dependency details", async t => {
  const app = express();
  const privateInfo = { checks: { database: { error: "private hostname" } }, version: "private" };
  const probes = {
    getHealthSummary: async () => ({ ok: true, ready: false, ...privateInfo }),
    readinessProbe: async () => ({ ok: false, ...privateInfo }),
    livenessProbe: async () => ({ ok: true, status: "alive", ...privateInfo }),
  };
  registerPlatformRoutes(app, probes);
  const get = await serve(t, app);
  for (const [path, status, body] of [
    ["/health", 200, { ok: true, ready: false }],
    ["/health/ready", 503, { ok: false }],
    ["/health/live", 200, { ok: true, status: "alive" }],
  ]) {
    const response = await get(path);
    assert.equal(response.status, status);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), body);
  }
});

test("failed probes return only a generic 503", async t => {
  const app = express();
  registerPlatformRoutes(app, { getHealthSummary: async () => { throw Error("private host"); } });
  const response = await (await serve(t, app))("/health");
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false });
});

test("logs and metrics never use raw paths for tracked or unmatched requests", async t => {
  const records = [];
  for (const level of ["info", "warn", "error"]) {
    t.mock.method(logger, level, entry => records.push(entry));
  }
  const app = express();
  app.use(requestLoggerMiddleware(), metricsMiddleware());
  app.get("/r/:token", (_req, res) => res.sendStatus(200));
  const get = await serve(t, app);
  await get("/r/private-marker?code=secret-marker");
  await get("/private-marker?token=secret-marker");
  await get("/private-marker-2");
  assert.deepEqual(records.map(row => row.path), ["/r/:token", "unmatched", "unmatched"]);
  const metrics = await metricsRegistry.metrics();
  assert.match(metrics, /route="unmatched"/);
  assert.match(metrics, /route="\/r\/:token"/);
  assert.doesNotMatch(JSON.stringify(records) + metrics, /private-marker|secret-marker/);
});

test("application error boundary conceals server errors and raw request URLs", async t => {
  const { createApp } = await import("../src/app.js");
  const { default: router } = await import("../src/routes/index.js");
  const logs = [];
  t.mock.method(logger, "error", entry => logs.push(entry));
  const app = createApp();
  const originalLength = router.stack.length;
  t.after(() => { router.stack.length = originalLength; });
  router.get("/test-failure/:id", () => {
    throw Object.assign(new Error("private-marker"), {
      statusCode: 502, response: { data: { message: "private-marker" } },
      details: { debug: "private-marker" },
    });
  });
  const get = await serve(t, app);
  const response = await get("/api/test-failure/private-marker?code=secret-marker");
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { ok: false, message: "Unexpected server error" });
  assert.ok(logs.some(entry => entry.path === "/test-failure/:id"));
  assert.doesNotMatch(JSON.stringify(logs), /private-marker|secret-marker/);
});
