import { timingSafeEqual } from "node:crypto";
import { metricsHandler } from "../metrics/prometheus.js";
import * as health from "./health.service.js";

function requireMetricsToken(req, res, next) {
  res.set("Cache-Control", "no-store");
  const secret = process.env.METRICS_TOKEN;
  const header = req.get("authorization") || "";
  const token = /^Bearer +([^\s,]+)$/i.exec(header)?.[1];
  if (secret && token && !/[\s,]/.test(secret)) {
    const expected = Buffer.from(secret);
    const actual = Buffer.from(token);
    if (expected.length === actual.length && timingSafeEqual(expected, actual)) return next();
  }
  res.set("WWW-Authenticate", 'Bearer realm="metrics"').status(401).end();
}

function publicProbe(probe, project) {
  return async (_req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const result = await probe();
      res.status(result.ok === true ? 200 : 503).json(project(result));
    } catch {
      res.status(503).json({ ok: false });
    }
  };
}

export function registerPlatformRoutes(app, probes = health) {
  app.get("/health", publicProbe(probes.getHealthSummary, ({ ok, ready }) => ({
    ok: ok === true, ready: ready === true,
  })));
  app.get("/health/live", publicProbe(probes.livenessProbe, ({ ok }) => ({
    ok: ok === true, status: ok === true ? "alive" : "unavailable",
  })));
  app.get("/health/ready", publicProbe(probes.readinessProbe, ({ ok }) => ({ ok: ok === true })));
  app.get("/metrics", requireMetricsToken, metricsHandler);
}
