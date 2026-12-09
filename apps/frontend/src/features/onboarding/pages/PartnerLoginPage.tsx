import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiRequestError } from "@/api/client";
import { AuthMethodSwitch } from "../components/AuthMethodSwitch";
import { AuthenticatorCancelled, useAuthenticator } from "../components/useAuthenticator";
import { clearFirebaseIdentity, firebaseError, resetPassword, verifyInvitationEmail, type AuthMethod } from "../firebase";
import { partnersApi } from "../api";
import { useOnboardingMetadata } from "../metadata";
import "../styles.css";

const SOFT_INPUT =
  "h-11 rounded-[12px] border-border/80 bg-white shadow-[0_1px_2px_rgba(11,27,79,0.03)] transition-colors focus-visible:border-[hsl(var(--brand))]";

export default function PartnerLoginPage() {
  const [method, setMethod] = useState<AuthMethod>("password");
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const busy = useRef(false);
  const authenticator = useAuthenticator();
  const navigate = useNavigate();
  useOnboardingMetadata("/mitra/login");
  useEffect(() => () => { void clearFirebaseIdentity().catch(() => {}); }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const form = new FormData(event.currentTarget);
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    busy.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      if (action === "reset") {
        if (!email.trim()) {
          setError("Isi email Anda terlebih dahulu.");
          return;
        }
        await resetPassword(email.trim());
        setNotice("Tautan atur ulang kata sandi telah dikirim jika email terdaftar.");
      } else if (action === "verify") {
        await verifyInvitationEmail(email.trim(), String(form.get("password") ?? ""), true);
        setNotice("Periksa email verifikasi Anda, lalu kembali ke sini untuk masuk.");
      } else {
        const idToken = await authenticator.token(method, email.trim(), String(form.get("password") ?? ""));
        await partnersApi("/login", { idToken });
        navigate("/mitra/dashboard", { replace: true });
      }
    } catch (err) {
      if (!(err instanceof AuthenticatorCancelled))
        setError(err instanceof ApiRequestError ? err.message : firebaseError(err) ?? "Belum dapat masuk. Coba lagi.");
    } finally {
      await clearFirebaseIdentity().catch(() => {});
      busy.current = false;
      setPending(false);
    }
  }

  return (
    <div className="marketing flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      {authenticator.dialog}

      <div className="w-full max-w-[420px] space-y-5">
        <div className="flex items-center justify-between px-1">
          <Link to="/mitra" className="inline-flex items-center gap-2.5 font-extrabold tracking-tight text-foreground">
            <svg width="30" height="30" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0">
              <rect width="32" height="32" rx="9" fill="url(#nexkop-login-grad)" />
              <path
                d="M11 22V14.5C11 11.7386 13.2386 9.5 16 9.5C18.7614 9.5 21 11.7386 21 14.5V22"
                stroke="white"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <defs>
                <linearGradient id="nexkop-login-grad" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
                  <stop stopColor="#0A6CFF" />
                  <stop offset="1" stopColor="#26B7FF" />
                </linearGradient>
              </defs>
            </svg>
            <span className="text-[19px] tracking-[-0.03em]">NexKop</span>
          </Link>
          <Link
            to="/mitra"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-[hsl(var(--brand))]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Program mitra
          </Link>
        </div>

        <main
          id="konten"
          className="rounded-[24px] border border-border/70 bg-white/95 p-6 shadow-[0_12px_36px_rgba(11,27,79,0.07)] backdrop-blur-sm sm:p-8"
        >
          <div className="mb-6 space-y-1">
            <div className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-accent px-3 py-1 text-[11px] font-extrabold text-[hsl(var(--brand))]">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Portal Mitra
            </div>
            <h1 className="text-[24px] font-extrabold leading-tight tracking-[-0.02em] text-foreground">
              Masuk ke akun Anda
            </h1>
            <p className="text-sm text-muted-foreground">Gunakan email mitra yang telah disetujui.</p>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <AuthMethodSwitch value={method} onChange={setMethod} disabled={pending} />

            {method === "password" ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="mitra-email">Email</Label>
                  <Input
                    id="mitra-email"
                    name="email"
                    type="email"
                    placeholder="nama@email.com"
                    autoComplete="username"
                    required
                    className={SOFT_INPUT}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={pending}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="mitra-password">Kata sandi</Label>
                    <button
                      type="submit"
                      value="reset"
                      formNoValidate
                      disabled={pending}
                      className="cursor-pointer text-xs font-semibold text-[hsl(var(--brand))] hover:underline disabled:opacity-50"
                    >
                      Lupa kata sandi?
                    </button>
                  </div>
                  <Input
                    id="mitra-password"
                    name="password"
                    type="password"
                    placeholder="••••••••"
                    autoComplete="current-password"
                    required
                    className={SOFT_INPUT}
                    disabled={pending}
                  />
                </div>
              </>
            ) : (
              <p className="rounded-[12px] border border-border/60 bg-muted/35 px-3.5 py-3 text-xs text-muted-foreground">
                Lanjutkan dengan akun Google yang terdaftar sebagai mitra NexKop.
              </p>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-[12px] border border-destructive/25 bg-destructive/[0.08] px-3.5 py-2.5 text-xs font-semibold text-destructive"
              >
                {error}
              </p>
            )}
            {notice && (
              <p
                role="status"
                className="rounded-[12px] border border-border/70 bg-muted/50 px-3.5 py-2.5 text-xs font-medium text-foreground"
              >
                {notice}
              </p>
            )}

            <Button
              type="submit"
              className="min-h-11 w-full rounded-full bg-[hsl(var(--brand))] text-white shadow-md transition-all duration-200 hover:-translate-y-0.5 hover:bg-[hsl(var(--brand))]/90 active:scale-[0.98]"
              disabled={pending}
              loading={pending}
            >
              {method === "google" ? "Lanjutkan dengan Google" : "Masuk"}
            </Button>

            {method === "password" && (
              <div className="pt-1 text-center">
                <button
                  type="submit"
                  value="verify"
                  disabled={pending}
                  className="cursor-pointer text-xs font-semibold text-muted-foreground transition-colors hover:text-[hsl(var(--brand))] hover:underline disabled:opacity-50"
                >
                  Belum aktivasi akun? Kirim verifikasi email
                </button>
              </div>
            )}
          </form>

          <div className="mt-6 flex items-center justify-center gap-1.5 border-t border-border/60 pt-4 text-[11px] font-medium text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-success" aria-hidden="true" />
            <span>Koneksi terenkripsi · Khusus mitra terdaftar</span>
          </div>
        </main>

        <p className="text-center text-xs text-muted-foreground">
          Belum menjadi mitra?{" "}
          <Link className="font-bold text-[hsl(var(--brand))] hover:underline" to="/mitra/daftar">
            Daftar jadi mitra
          </Link>
        </p>
      </div>
    </div>
  );
}
