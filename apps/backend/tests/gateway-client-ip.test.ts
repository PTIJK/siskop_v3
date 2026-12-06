import { createHmac } from "node:crypto";
import express from "express";
import request from "supertest";
import { afterEach, expect, it, vi } from "vitest";
import { rateLimit } from "express-rate-limit";
import { contaboIngress } from "../src/hosting/contabo-ingress.js";

const secret = "gateway-test-secret-at-least-32-characters";
afterEach(() => vi.unstubAllEnvs());
it("authenticates IPs for both gateways before using separate rate-limit buckets", async () => {
  vi.stubEnv("CENTRAL_GATEWAY_SECRET", secret);
  vi.stubEnv("TENANT_GATEWAY_SECRET", secret);
  const app = express();
  app.set("trust proxy", 1);
  app.use((req, res, next) => {
    delete req.headers["x-forwarded-for"];
    contaboIngress(req, res, error => {
      if (error) { res.sendStatus(403); return; }
      const ip = req.get("x-siskop-client-ip");
      if (ip) req.headers["x-forwarded-for"] = ip;
      next();
    });
  });
  app.use(rateLimit({ windowMs: 60_000, limit: 2 }));
  app.get("/api/test", (req, res) => res.json({ ip: req.ip }));
  for (const central of [true, false]) {
    const headers = (ip: string, signedIp = ip) => {
      const time = String(Date.now()), host = "demo.nextcoop.tech";
      const message = central ? ["central", time, "GET", "/api/test", signedIp] : [time, "GET", "/api/test", host, signedIp];
      const signature = createHmac("sha256", secret).update(message.join("\n")).digest("base64url");
      return { "x-siskop-client-ip": ip, "x-forwarded-for": "192.0.2.99", ...(central
        ? { "x-siskop-central-time": time, "x-siskop-central-signature": signature }
        : { "x-siskop-host": host, "x-siskop-time": time, "x-siskop-signature": signature }) };
    };
    const first = central ? "192.0.2.1" : "192.0.2.3";
    expect((await request(app).get("/api/test").set(headers(first))).body.ip).toBe(first);
    expect((await request(app).get("/api/test").set(headers(first))).status).toBe(200);
    expect((await request(app).get("/api/test").set(headers(first))).status).toBe(429);
    expect((await request(app).get("/api/test").set(headers(central ? "192.0.2.2" : "192.0.2.4"))).status).toBe(200);
    expect((await request(app).get("/api/test").set(headers("192.0.2.8", first))).status).toBe(403);
    expect((await request(app).get("/api/test").set(headers("not-an-ip"))).status).toBe(403);
  }
});
