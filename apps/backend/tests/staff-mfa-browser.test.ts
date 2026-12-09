import { once } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AddressInfo } from "node:net";
import express from "express";
import puppeteer, { type Browser, type Page } from "puppeteer";
import { expect, it, vi } from "vitest";
import { db } from "../src/lib/db.js";
import { app, createStaffSession, setupTenant } from "./helpers.js";

const provider = vi.hoisted(() => ({
  getUser: vi.fn(), getUsers: vi.fn(), updateUser: vi.fn()
}));
vi.mock("../src/modules/onboarding/firebase.js", () => ({
  firebaseAuth: () => provider,
  requireFirebaseUserUpdatePermission: async () => {},
  assertFirebaseSession: async () => {},
  verifyFirebaseIdentity: async (token: string) => {
    const proof = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    return { uid: proof.sub, email: proof.email, authTime: proof.auth_time, provider: "password",
      emailVerified: true, firebaseMfa: proof.firebase.sign_in_second_factor === "totp" };
  }
}));

it("turns Off with fresh TOTP in the browser and signs previously enrolled ordinary staff in with only a password", async () => {
  const frontend = new URL("../../frontend/", import.meta.url);
  const requireFrontend = createRequire(new URL("package.json", frontend));
  const { createServer } = await import(new URL("dist/node/index.js",
    pathToFileURL(requireFrontend.resolve("vite/package.json"))).href);
  const password = "test-browser-only-password-1";
  const project = "demo-staff-mfa-browser";
  const admin = { uid: "mfa-browser-admin", email: "admin@mfa-browser.example", enrolled: true };
  const ordinary = { uid: "mfa-browser-ordinary", email: "staff@mfa-browser.example", enrolled: true };
  const userAccounts = [admin, ordinary];
  const hints = (uid: string) => [{ mfaEnrollmentId: uid + "-totp", displayName: "Test TOTP", totpInfo: {} }];
  const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString("base64url");
  function credential(account: typeof admin, verified = false) {
    const now = Math.floor(Date.now() / 1000);
    return {
      localId: account.uid, email: account.email, refreshToken: account.uid, expiresIn: "3600",
      idToken: encode({ alg: "none" }) + "." + encode({
        sub: account.uid, email: account.email, auth_time: now, iat: now, exp: now + 3600,
        firebase: { sign_in_provider: "password", ...(verified ? { sign_in_second_factor: "totp" } : {}) }
      }) + "."
    };
  }
  const serverApp = express();
  serverApp.use(["/identitytoolkit.googleapis.com", "/securetoken.googleapis.com"], express.json(), express.urlencoded({ extended: false }), (req, res) => {
    res.set("Access-Control-Allow-Origin", "*").set("Access-Control-Allow-Headers", "*");
    if (req.method === "OPTIONS") return res.sendStatus(204);
    if (req.path.endsWith("accounts:signInWithPassword")) {
      const account = userAccounts.find((item) => item.email === req.body.email);
      if (!account || req.body.password !== password)
        return res.status(400).json({ error: { message: "INVALID_LOGIN_CREDENTIALS" } });
      return res.json(account.enrolled ? { mfaPendingCredential: account.uid, mfaInfo: hints(account.uid) } : credential(account));
    }
    if (req.path.endsWith("accounts/mfaSignIn:finalize")) {
      const account = userAccounts.find((item) => item.uid === req.body.mfaPendingCredential && item.enrolled);
      if (!account || req.body.totpVerificationInfo?.verificationCode !== "123456")
        return res.status(400).json({ error: { message: "INVALID_VERIFICATION_CODE" } });
      return res.json(credential(account, true));
    }
    if (req.path.endsWith("accounts:lookup")) {
      const proof = JSON.parse(Buffer.from(req.body.idToken.split(".")[1], "base64url").toString());
      const account = userAccounts.find((item) => item.uid === proof.sub)!;
      return res.json({ users: [{ localId: account.uid, email: account.email, emailVerified: true }] });
    }
    if (req.path.endsWith("/token")) {
      const account = userAccounts.find((item) => item.uid === req.body.refresh_token)!;
      return res.json({ access_token: credential(account, account.enrolled).idToken,
        refresh_token: account.uid, expires_in: "3600", user_id: account.uid, project_id: project });
    }
    return res.sendStatus(404);
  });
  const cwd = process.cwd();
  let browser: Browser | undefined;
  let vite: Awaited<ReturnType<typeof createServer>> | undefined;
  let server: ReturnType<typeof serverApp.listen> | undefined;
  let tenantId: string | undefined;
  try {
    vi.stubEnv("JWT_SECRET", "test-mfa-browser-key");
    vi.stubEnv("JWT_REFRESH_SECRET", "test-mfa-browser-refresh-key");
    vi.stubEnv("STAFF_MFA_REQUIRED", "false");
    vi.stubEnv("TENANT_SELECTION_ENABLED", "false");
    const registered = await setupTenant({ slug: "mfa-browser", registrationNo: "QA-MFA-BROWSER", adminEmail: admin.email });
    tenantId = registered.user.tenantId;
    const staff = await createStaffSession(tenantId, "mfa-browser", "Viewer", ordinary.email);
    for (const [account, user] of [[admin, registered.user], [ordinary, staff.user]] as const) {
      await db.user.update({ where: { id: user.id, tenantId }, data: {
        isPlatformAdmin: account === admin, firebaseUid: account.uid, authProvider: "password",
        identity: { create: { firebaseUid: account.uid } }
      } });
    }
    const accountRecord = () => ({
      uid: ordinary.uid, providerData: [{ providerId: "password" }],
      multiFactor: { enrolledFactors: ordinary.enrolled ? [{ factorId: "totp" }] : [] }
    });
    provider.getUsers.mockImplementation(async (uids) => {
      expect(uids).not.toContainEqual({ uid: admin.uid });
      return { users: uids.some(({ uid }: { uid: string }) => uid === ordinary.uid) ? [accountRecord()] : [] };
    });
    provider.getUser.mockImplementation(async () => accountRecord());
    provider.updateUser.mockImplementation(async (uid, update) => {
      expect(uid).toBe(ordinary.uid);
      expect(update).toEqual({ multiFactor: { enrolledFactors: [] } });
      ordinary.enrolled = false;
    });
    await db.platformSecuritySetting.create({ data: { staffMfaRequired: true } });

    serverApp.use(app());
    server = serverApp.listen(0, "127.0.0.1");
    await once(server, "listening");
    const apiOrigin = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    vi.stubEnv("VITE_FIREBASE_API_KEY", "test-mfa-browser");
    vi.stubEnv("VITE_FIREBASE_PROJECT_ID", project);
    vi.stubEnv("VITE_FIREBASE_AUTH_EMULATOR_URL", apiOrigin);
    process.chdir(fileURLToPath(frontend));
    vite = await createServer({ root: fileURLToPath(frontend), mode: "test", cacheDir: "node_modules/.vite-staff-mfa-browser", server: {
      host: "127.0.0.1", port: 0, hmr: false, proxy: { "/api": apiOrigin }
    } });
    await vite!.listen();
    const webOrigin = "http://127.0.0.1:" + (vite!.httpServer.address() as AddressInfo).port;
    vi.stubEnv("PUBLIC_APP_URL", webOrigin);

    browser = await puppeteer.launch({ timeout: 15_000, defaultViewport: { width: 1280, height: 900 }, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
    async function passwordSignIn(page: Page, email: string) {
      page.setDefaultTimeout(12_000);
      await page.setRequestInterception(true);
      page.on("request", (request) => {
        const origin = new URL(request.url()).origin;
        void (origin === webOrigin || origin === apiOrigin ? request.continue() : request.abort());
      });
      await page.goto(webOrigin + "/login", { waitUntil: "domcontentloaded", timeout: 12_000 });
      await page.locator('input[type="email"]').fill(email);
      await page.locator('input[type="password"]').fill(password);
      await page.locator("::-p-aria([name=\"Masuk\"][role=\"button\"])").click();
    }
    async function enterCode(page: Page) {
      await page.locator("#authenticator-code").fill("123456");
      await page.locator("::-p-aria([name=\"Verifikasi\"][role=\"button\"])").click();
    }

    const ordinaryBefore = await browser.createBrowserContext();
    const before = await ordinaryBefore.newPage();
    await passwordSignIn(before, ordinary.email);
    await before.waitForSelector("#authenticator-code, [role=alert]", { visible: true });
    expect(await before.$eval("#authenticator-code, [role=alert]", (element) => element.id || element.textContent)).toBe("authenticator-code");
    await ordinaryBefore.close();

    const platform = await browser.newPage();
    await passwordSignIn(platform, admin.email);
    await enterCode(platform);
    await platform.waitForFunction(() => location.pathname === "/platform/dashboard");
    await platform.goto(webOrigin + "/platform/admins", { waitUntil: "domcontentloaded" });
    await platform.locator("::-p-aria([name=\"Nonaktifkan untuk staf biasa\"][role=\"button\"])").click();
    await platform.locator("#financial-verification-password").fill(password);
    await platform.locator("::-p-aria([name=\"Lanjutkan\"][role=\"button\"])").click();
    await enterCode(platform);
    await platform.waitForFunction(() =>
      Array.from(document.querySelectorAll('[role="status"]')).some((node) => node.textContent === "Nonaktif untuk staf biasa"));
    expect(admin.enrolled).toBe(true);
    expect(ordinary.enrolled).toBe(false);

    const ordinaryAfter = await browser.createBrowserContext();
    const after = await ordinaryAfter.newPage();
    await passwordSignIn(after, ordinary.email);
    await after.waitForFunction(() => location.pathname === "/dashboard");
    expect(await after.$("#authenticator-code")).toBeNull();
  } finally {
    await browser?.close();
    await vite?.close();
    server?.close();
    process.chdir(cwd);
    await db.platformSecuritySetting.deleteMany({ where: { id: "singleton" } });
    if (tenantId) await db.tenant.delete({ where: { id: tenantId } });
    await db.accountIdentity.deleteMany({ where: { firebaseUid: { in: userAccounts.map(({ uid }) => uid) } } });
    vi.unstubAllEnvs();
  }
}, 90_000);
