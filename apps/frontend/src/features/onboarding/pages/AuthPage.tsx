import { LocalPasswordReset } from "../components/LocalPasswordReset";
import { accessApi, useTenantAccessConfig } from "../../tenant-access/api";
import { enterTenant } from "../../tenant-access/enterTenant";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, ArrowUpRight } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { ErrorCode, type LocalStaffLoginResult, type StaffPasswordMigrationResult, type OnboardingSignInResponse, type StaffLoginResult } from "@siskop/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiRequestError } from "@/api/client";
import { useAuth } from "@/stores/auth";
import { clearFirebaseIdentity, firebaseError, resetPassword } from "../firebase";
import { useWorkspace } from "../../workspace-domain/WorkspaceBoundary";
import { onboardingApi } from "../api";
import { AuthenticatorCancelled, useAuthenticator } from "../components/useAuthenticator";
import { useOnboardingMetadata } from "../metadata";
import "@fontsource/manrope/latin-400.css";
import "@fontsource/manrope/latin-500.css";
import "@fontsource/manrope/latin-600.css";
import "@fontsource/manrope/latin-700.css";
import "../login.css";

const denialGuidance = new Map([
  ["Akun terhubung ke beberapa koperasi. Hubungi pengelola koperasi.", "Hubungi pengelola koperasi untuk memperbaiki akses akun ini."],
  ["Koperasi tidak aktif.", "Koperasi tidak aktif. Hubungi pengelola koperasi."],
  ["Akun belum terdaftar di SISKOP atau tidak aktif.", "Akun belum terdaftar atau tidak aktif. Hubungi pengelola koperasi."],
  ["Akun ini tidak memiliki akses ke workspace ini.", "Akun ini tidak memiliki akses ke koperasi ini. Hubungi pengelola koperasi."],
  ["Gunakan situs pusat untuk akun admin platform.", "Gunakan situs pusat untuk akun admin platform."]
]);

export default function AuthPage({ resume = false }: { resume?: boolean }) {
  const workspace = useWorkspace();
  const authenticator = useAuthenticator();
  useEffect(() => () => { void clearFirebaseIdentity().catch(() => {}); }, []);
  const accessConfig = useTenantAccessConfig();
  const centralEntry = !workspace && !resume;
  const configUnavailable = centralEntry && (accessConfig.isPending || accessConfig.isError);
  const localAvailable = !workspace && (!resume || accessConfig.data?.localAccounts) &&
    accessConfig.data?.enabled && accessConfig.data.localStaffPassword;
  const [search] = useSearchParams();
  const [passwordResetToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("password-reset"));
  const staffActivation = centralEntry && search.get("aktivasi") === "staf";
  const [temporaryPassword, setTemporaryPassword] = useState("");
  const [migration, setMigration] = useState<{ idToken: string; password: string } | null>(null);
  const passwordSetup = Boolean(temporaryPassword || migration);
  const [needsCode, setNeedsCode] = useState(false);
  const [recoverLocal, setRecoverLocal] = useState(false);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [activatedLogin, setActivatedLogin] = useState<StaffLoginResult | null>(null);
  const [localSetup, setLocalSetup] = useState<{ challenge: string; secret: string; url: string } | null>(null);
  const [localNotice, setLocalNotice] = useState("");
  const [operation, setOperation] = useState<"signin" | "reset" | "logout" | "enroll" | null>(null);
  const pending = operation !== null;
  const [recovery, setRecovery] = useState<"missing" | "sent" | "failed" | null>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const [noAccess, setNoAccess] = useState(false);
  const [setupRequired, setSetupRequired] = useState(false);
  const [setupNotice, setSetupNotice] = useState("");
  const [email, setEmail] = useState("");
  const busy = useRef(false);
  const navigate = useNavigate();
  const location = useLocation();
  useOnboardingMetadata(location.pathname);
  const resumeTenantId = resume ? search.get("registration") : null;
  async function logout() {
    if (busy.current) return;
    busy.current = true;
    setOperation("logout");
    try {
      await accessApi("/logout", {});
      setNoAccess(false);
      setError("");
      useAuth.getState().clear();
    }
    catch { setError("Belum dapat keluar. Coba lagi."); }
    finally { busy.current = false; setOperation(null); }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || configUnavailable || (staffActivation && !localAvailable)) return;
    busy.current = true;
    const element = event.currentTarget;
    const form = new FormData(element);
    const password = migration?.password ?? (temporaryPassword || String(form.get("password") ?? ""));
    setOperation("signin");
    setRecovery(null); setError(""); setNoAccess(false); setSetupRequired(false); setSetupNotice(""); setLocalNotice("");
    let keepIdentityForSetup = false;
    let legacyPassword = false;
    try {
      let result: OnboardingSignInResponse | StaffLoginResult | undefined;
      if (migration && localSetup) {
        const code = String(form.get("localCode") ?? "");
        const completed = await accessApi<StaffPasswordMigrationResult>("/migrate-local-password", {
          ...migration, enrollment: { challenge: localSetup.challenge, code }
        });
        if (completed.next === "setup_authenticator" || completed.next === "legacy_login") {
          setMigration(null);
          setLocalSetup(null);
          setError("Akun berubah. Silakan masuk kembali.");
          return;
        }
        setMigration(null);
        setLocalSetup(null);
        setRecoveryCodes(completed.recoveryCodes);
        setActivatedLogin(completed);
        if (!completed.recoveryCodes.length) finishLogin(completed);
        return;
      }
      const supportedPassword = password.length > 0 && password.length <= 4096;
      if (localAvailable && (staffActivation || temporaryPassword || needsCode || supportedPassword)) {
        const newPassword = String(form.get("newPassword") ?? "");
        const code = String(form.get("localCode") ?? "");
        if (recoverLocal) {
          const credentials = { email, password, recoveryCode: String(form.get("recoveryCode") ?? "") };
          if (!localSetup) {
            setLocalSetup(await accessApi("/recover-local-authenticator", credentials));
            return;
          }
          const completed = await accessApi<{ recoveryCodes: string[] }>("/finish-local-authenticator-recovery", {
            ...credentials, enrollment: { challenge: localSetup.challenge, code }
          });
          setRecoverLocal(false);
          setLocalSetup(null);
          element.reset();
          setRecoveryCodes(completed.recoveryCodes);
          setLocalNotice("Autentikator baru sudah aktif. Tunggu kode berikutnya sebelum masuk.");
          return;
        }
        if (temporaryPassword) {
          const activated = await accessApi<StaffLoginResult & { recoveryCodes: string[] }>("/activate-local-password", {
            email, temporaryPassword, newPassword, ...(localSetup ? { enrollment: { challenge: localSetup.challenge, code } } : {})
          });
          setTemporaryPassword("");
          setLocalSetup(null);
          if (activated.recoveryCodes.length) {
            setRecoveryCodes(activated.recoveryCodes);
            setActivatedLogin(activated);
            return;
          }
          result = activated;
        } else {
          const local = await accessApi<LocalStaffLoginResult>(resume ? "/resume-local-registration" : "/local-login", {
            email, password, ...(needsCode ? { code } : {}),
            ...(localSetup ? { enrollment: { challenge: localSetup.challenge, code } } : {}),
            ...(resume && resumeTenantId ? { resumeTenantId } : {})
          }).catch((err: unknown) => {
            if (!staffActivation && !needsCode && err instanceof ApiRequestError && err.status === 401 &&
                err.message === "Email atau kata sandi tidak cocok." && accessConfig.data?.legacyFirebase !== false) return undefined;
            throw err;
          });
          if (local?.next === "change_password") {
            setTemporaryPassword(password);
            setLocalSetup(local.enrollment);
            return;
          }
          if (local?.next === "authenticator_code") {
            setNeedsCode(true);
            return;
          }
          if (local?.next === "setup_authenticator") {
            setLocalSetup(local.enrollment);
            return;
          }
          if (local?.recoveryCodes?.length) {
            setLocalSetup(null);
            setRecoveryCodes(local.recoveryCodes);
            setActivatedLogin(local);
            return;
          }
          result = local;
        }
      }
      if (!result) {
        if (accessConfig.data?.legacyFirebase === false) {
          setError("Masuk melalui situs pusat NexKop.");
          return;
        }
        legacyPassword = true;
        const idToken = await authenticator.token("password", email.trim(), password);
        if (centralEntry && accessConfig.data?.enabled && accessConfig.data.staffPasswordMigration && supportedPassword) {
          const migrated = await accessApi<StaffPasswordMigrationResult>("/migrate-local-password", { idToken, password });
          if (migrated.next === "setup_authenticator") {
            setMigration({ idToken, password });
            setLocalSetup(migrated.enrollment);
            return;
          }
          if (migrated.next !== "legacy_login") {
            finishLogin(migrated);
            return;
          }
        }
        result = centralEntry && accessConfig.data?.enabled
          ? await accessApi<StaffLoginResult>("/login", { idToken })
          : await onboardingApi<OnboardingSignInResponse>(resume ? "/firebase-resume" : "/login", {
            idToken, ...(resumeTenantId ? { tenantId: resumeTenantId } : {})
          });
      }
      finishLogin(result);
    } catch (err) {
      if (!legacyPassword && err instanceof ApiRequestError) {
        setError(err.code === ErrorCode.MFA_REQUIRED
          ? "Akun ini memerlukan verifikasi dua langkah. Hubungi pengelola NexKop untuk menyiapkan ulang akses."
          : err.status === 422 ? "Periksa email dan kata sandi. Kata sandi baru harus berbeda dan minimal 12 karakter."
          : err.message);
      } else if (err instanceof ApiRequestError && err.code === ErrorCode.MFA_REQUIRED) {
        keepIdentityForSetup = true;
        setSetupRequired(true);
      } else if (!(err instanceof AuthenticatorCancelled)) {
        const guidance = err instanceof ApiRequestError ? denialGuidance.get(err.message) : firebaseError(err);
        setError(guidance ?? (resumeTenantId && err instanceof ApiRequestError && [401, 403].includes(err.status)
          ? "Masuk dengan akun yang digunakan untuk pendaftaran pada tautan ini."
          : "Belum dapat masuk. Coba lagi."));
      }
    } finally {
      try { if (legacyPassword && !keepIdentityForSetup) await clearFirebaseIdentity(); }
      finally { busy.current = false; setOperation(null); }
    }
  }
  function finishLogin(result: StaffLoginResult | OnboardingSignInResponse) {
    if (result.next === "tenant_redirect") { useAuth.getState().clear(); enterTenant(result); return; }
    if (result.next === "no_access") { setNoAccess(true); useAuth.getState().clear(); return; }
    if (result.next === "dashboard") {
      useAuth.getState().setSession(result.session);
      navigate("/dashboard", { replace: true });
    } else {
      useAuth.getState().clear();
      navigate("/checkout", { replace: true, state: { tenantId: result.status.tenantId } });
    }
  }
  async function prepareAuthenticator() {
    const result = await authenticator.enroll();
    setSetupRequired(false);
    setSetupNotice(result === "verify-email"
      ? "Buka tautan verifikasi di email Anda, lalu pilih Siapkan autentikator lagi."
      : result === "already-enrolled"
        ? "Autentikator sudah aktif. Pilih Masuk untuk membuka akun."
        : "Autentikator aktif. Pilih Masuk dan gunakan kode terbaru dari aplikasi.");
  }
  async function enroll() {
    if (busy.current) return;
    busy.current = true;
    setOperation("enroll");
    setError("");
    try {
      await prepareAuthenticator();
      await clearFirebaseIdentity();
    } catch (err) {
      if (!(err instanceof AuthenticatorCancelled)) {
        setError(firebaseError(err) ?? "Autentikator belum dapat disiapkan. Masuk kembali atau hubungi pengelola.");
      }
    } finally {
      busy.current = false;
      setOperation(null);
    }
  }
  async function reset() {
    if (busy.current) return;
    setError("");
    if (!email.trim()) {
      setRecovery("missing");
      emailInput.current?.focus();
      return;
    }
    busy.current = true;
    setOperation("reset");
    setRecovery(null);
    try {
      if (accessConfig.data?.localAccounts) await accessApi("/request-password-reset", { email: email.trim() });
      else await resetPassword(email.trim());
      setRecovery("sent");
    } catch (err) {
      const unknownAccount = err instanceof Error && "code" in err && err.code === "auth/user-not-found";
      setRecovery(unknownAccount ? "sent" : "failed");
    } finally {
      busy.current = false;
      setOperation(null);
    }
  }
  const central = import.meta.env.VITE_PUBLIC_APP_URL ?? "https://siskop-d0f8c.web.app";
  if (passwordResetToken && !workspace) return <LocalPasswordReset token={passwordResetToken} />;

  return (
    <div className="marketing login-page">
      {authenticator.dialog}
      <main id="konten" className="login-card">
        <header className="login-context">
          <div className="login-identity"><img src="/nexkop-lockup-white.png" width="122" height="32" alt="NexKop" /></div>
          {workspace
            ? <a className="login-back" href={central}><ArrowLeft size={16} aria-hidden="true" /> Kembali ke beranda</a>
            : <Link className="login-back" to="/"><ArrowLeft size={16} aria-hidden="true" /> Kembali ke beranda</Link>}
          <h1>{migration ? "Siapkan verifikasi dua langkah" : temporaryPassword ? "Ganti kata sandi awal" : resume ? "Lanjutkan pendaftaran" : "Masuk ke NexKop"}</h1>
          {workspace ? <p className="mt-2 text-sm font-semibold">Masuk ke {workspace.name}</p> : null}
          <p className="login-guidance">
            {migration ? "Pindai kode QR untuk memakai kata sandi lama dengan autentikasi NexKop." : temporaryPassword ? "Buat kata sandi baru untuk akun Anda." : resume ? "Gunakan email dan kata sandi Anda untuk melihat status pendaftaran dan tagihan."
              : ["trial", "1"].includes(search.get("registered") ?? "") ? "Masuk dengan akun yang Anda gunakan saat mendaftar."
              : "Gunakan email dan kata sandi akun NexKop Anda."}
          </p>
        </header>
        <div className="login-controls">
          {recoveryCodes.length ? (
            <div className="space-y-3 rounded-md border p-4">
              <h2 className="text-base font-semibold">Simpan kode pemulihan</h2>
              <p className="text-sm">Simpan di pengelola kata sandi. Gunakan satu kode jika perangkat autentikator hilang. Kode hanya ditampilkan sekarang.</p>
              <ul className="space-y-1 text-sm">{recoveryCodes.map(code => <li key={code}><code className="break-all">{code}</code></li>)}</ul>
              <Button type="button" onClick={() => { setRecoveryCodes([]); if (activatedLogin) finishLogin(activatedLogin); }}>Saya sudah menyimpan kode</Button>
            </div>
          ) : <form className="space-y-4" onSubmit={submit} noValidate>
            {!passwordSetup && <>
              <div className="space-y-1.5">
                <Label htmlFor="auth-email">Email</Label>
                <Input id="auth-email" name="email" type="email" required autoComplete="username"
                  ref={emailInput} aria-invalid={recovery === "missing" || undefined}
                  aria-describedby={recovery === "missing" ? "reset-feedback" : undefined}
                  value={email} onChange={(event) => { setEmail(event.target.value); setRecovery(null); }} disabled={pending} readOnly={!!localSetup || needsCode} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="auth-password">Kata sandi staf NexKop</Label>
                <Input id="auth-password" name="password" type="password" required
                  autoComplete="current-password" disabled={pending} readOnly={!!localSetup} />
              </div>
            </>}
            {localAvailable && (
              <>
                {needsCode && !temporaryPassword && <button type="button" className="min-h-11 text-sm font-semibold underline"
                  disabled={pending} onClick={() => { setRecoverLocal(!recoverLocal); setLocalSetup(null); setError(""); }}>
                  {recoverLocal ? "Kembali ke login" : "Perangkat autentikator hilang?"}
                </button>}
                {recoverLocal && <div className="space-y-1.5">
                  <Label htmlFor="auth-recovery-code">Kode pemulihan</Label>
                  <Input id="auth-recovery-code" name="recoveryCode" autoComplete="off" maxLength={32}
                    required readOnly={!!localSetup} disabled={pending} />
                </div>}
                {localSetup && <div className="space-y-2 rounded-md border p-3">
                  <p className="text-sm font-semibold">Pindai dengan aplikasi autentikator</p>
                  <div className="inline-flex bg-white p-2"><QRCodeSVG value={localSetup.url} size={144} /></div>
                  <p className="text-sm">Atau masukkan kunci ini secara manual</p>
                  <code className="block break-all text-sm">{localSetup.secret}</code>
                  {recoverLocal && <button type="button" className="min-h-11 text-sm font-semibold underline" disabled={pending}
                    onClick={() => setLocalSetup(null)}>Buat ulang kode QR</button>}
                </div>}
                {temporaryPassword && <div className="space-y-1.5">
                  <Label htmlFor="auth-new-password">Kata sandi baru</Label>
                  <Input id="auth-new-password" name="newPassword" type="password" required minLength={12}
                    autoComplete="new-password" aria-describedby="new-password-help" disabled={pending} />
                  <p id="new-password-help" className="text-sm text-muted-foreground">Minimal 12 karakter.</p>
                </div>}
                {((needsCode && !recoverLocal) || localSetup) && <div className="space-y-1.5">
                  <Label htmlFor="auth-local-code">Kode autentikator</Label>
                  <Input id="auth-local-code" name="localCode" inputMode="numeric" autoComplete="one-time-code"
                    pattern="[0-9]{6}" maxLength={6} required disabled={pending} />
                </div>}
                {localNotice && <p role="status" className="text-sm">{localNotice}</p>}
              </>
            )}
            {!passwordSetup && !needsCode && !staffActivation && <button type="button" aria-disabled={pending} onClick={() => void reset()} className="min-h-11 rounded-md text-[13px] font-bold underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:opacity-45">
              Lupa kata sandi?
            </button>}
            {operation === "reset" || recovery ? (
              <p id="reset-feedback" role={recovery === "missing" || recovery === "failed" ? "alert" : "status"} className="rounded-md bg-muted p-3 text-sm font-semibold">
                {operation === "reset" ? "Meminta tautan atur ulang…" : recovery === "missing" ? "Isi email Anda terlebih dahulu."
                  : recovery === "sent" ? "Jika email terdaftar, tautan untuk mengatur ulang kata sandi akan dikirim. Periksa juga folder spam."
                  : "Permintaan belum berhasil. Coba lagi."}
              </p>
            ) : null}
            {workspace && (accessConfig.data?.localAccounts || accessConfig.data?.staffPasswordMigration) && (
              <a href={new URL("/login", central).href} className="block text-sm font-bold underline">Masuk melalui NexKop</a>
            )}
            {staffActivation && !configUnavailable && !localAvailable && (
              <p role="alert" className="text-sm font-semibold text-destructive">Aktivasi staf belum tersedia.</p>
            )}
            {centralEntry && accessConfig.isError ? (
              <p role="alert" className="text-sm font-semibold text-destructive">
                Halaman masuk belum siap.{" "}
                <button type="button" className="underline" onClick={() => void accessConfig.refetch()}>Coba lagi</button>
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="flex items-start gap-2 rounded-[10px] bg-destructive/[0.13] p-3 text-sm font-semibold text-destructive">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                {error}
              </p>
            ) : null}
            {setupRequired && (
              <div className="space-y-2 rounded-md bg-muted p-3 text-sm">
                <p role="status">Verifikasi dua langkah diperlukan untuk akun ini.</p>
                <Button type="button" variant="outline" onClick={() => void enroll()} disabled={pending}>Siapkan autentikator</Button>
              </div>
            )}
            {setupNotice && <p role="status" className="rounded-md bg-muted p-3 text-sm">{setupNotice}</p>}
            {noAccess ? <p role="status" className="rounded-[10px] bg-accent p-3 text-sm font-semibold text-accent-foreground">Anda belum memiliki akses ke koperasi aktif. Hubungi pengelola koperasi.</p> : null}

            {noAccess ? <Button type="button" variant="outline" disabled={pending} onClick={() => void logout()}>Keluar</Button> : null}
            {centralEntry && accessConfig.isPending ? <p role="status" className="text-sm">Menyiapkan halaman masuk…</p> : null}
            <Button type="submit" size="lg" className="w-full" disabled={pending || configUnavailable || (staffActivation && !localAvailable)} loading={operation === "signin"}>
              {operation === "signin" ? <span role="status">Memeriksa…</span> : <>{recoverLocal ? localSetup ? "Aktifkan autentikator baru" : "Pulihkan autentikator"
                : migration ? "Aktifkan dan masuk" : temporaryPassword ? "Simpan kata sandi" : "Masuk"} <ArrowUpRight aria-hidden="true" /></>}
            </Button>
            {passwordSetup && <Button type="button" variant="outline" className="w-full" disabled={pending}
              onClick={() => { setTemporaryPassword(""); setMigration(null); setLocalSetup(null); setError(""); }}>Kembali ke halaman masuk</Button>}
          </form>}

          <p className="mt-6 text-[13px] text-muted-foreground">
            Belum punya akun?{" "}
            {workspace
              ? <a className="font-bold underline underline-offset-2" href={`${central}/#paket`}>Pilih paket dan daftar</a>
              : <Link className="font-bold underline underline-offset-2" to="/#paket">Pilih paket dan daftar</Link>}
          </p>
        </div>
      </main>
    </div>
  );
}
