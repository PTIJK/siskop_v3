import "dotenv/config";
import express from "express";
import { createApp } from "../app.js";
import { db } from "../lib/db.js";
import { contaboIngress } from "./contabo-ingress.js";
import { firebaseHosting } from "./firebase.js";
import { gatewayHost } from "../modules/tenant-domains/gateway.js";
import { stagingLocalIdentityEnabled } from "../modules/onboarding/staging-local.js";
import { flushMetrics, startMetricsFlush } from "../modules/platform-dashboard/request-metrics.js";

if (!stagingLocalIdentityEnabled() || process.env.NODE_ENV !== "production" || process.env.STORAGE_DRIVER !== "local" ||
    process.env.STORAGE_PATH !== "/srv/uploads" || process.env.GOOGLE_APPLICATION_CREDENTIALS || process.env.RESEND_API_KEY ||
    process.env.XENDIT_SECRET_KEY || !process.env.SISKOP_RELEASE_ID) throw new Error("Isolated Hostinger staging configuration required");
const database = new URL(process.env.DATABASE_URL ?? "");
if (database.hostname !== "postgres" || database.pathname !== "/siskop_staging" || database.username !== "siskop_runtime")
  throw new Error("Hostinger staging requires its private runtime database");
const server = express();
server.set("trust proxy", 1);
server.use((req, res, next) => {
  if (["/health", "/api/health"].includes(req.path)) { next(); return; }
  if (req.path.startsWith("/api/scheduler") || req.path.startsWith("/api/webhooks/") || req.path === "/api/onboarding/webhook") {
    res.sendStatus(404); return;
  }
  delete req.headers["x-forwarded-for"];
  contaboIngress(req, res, error => {
    if (error) { next(error); return; }
    const clientIp = req.get("x-siskop-client-ip");
    if (clientIp) req.headers["x-forwarded-for"] = clientIp;
    res.locals.hostingerCentral = gatewayHost(req) === null;
    next();
  });
});
server.use(firebaseHosting());
const api = createApp();
api.set("trust proxy", 1);
server.use(api);
server.use((_error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  res.status(403).json({ success: false, error: { code: "FORBIDDEN", message: "SISKOP gateway required" } });
});
const listener = server.listen(Number(process.env.PORT ?? 8080), "0.0.0.0");
startMetricsFlush();
process.on("SIGTERM", () => listener.close(() => {
  void flushMetrics().finally(() => db.$disconnect()).finally(() => process.exit(0));
}));
