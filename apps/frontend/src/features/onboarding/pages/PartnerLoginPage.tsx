import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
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
import "../login.css";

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
    setPending(true); setError(""); setNotice("");
    try {
      if (action === "reset") {
        if (!email.trim()) { setError("Isi email Anda terlebih dahulu."); return; }
        await resetPassword(email.trim());
        setNotice("Jika email terdaftar, tautan atur ulang kata sandi akan dikirim. Periksa juga folder spam.");
      } else if (action === "verify") {
        await verifyInvitationEmail(email.trim(), String(form.get("password") ?? ""), true);
        setNotice("Periksa email verifikasi Anda. Setelah membuka tautan, kembali ke sini dan masuk. Jika email sudah terverifikasi, Anda dapat langsung masuk.");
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
      busy.current = false; setPending(false);
    }
  }

  return <div className="marketing login-page">
    {authenticator.dialog}
    <main id="konten" className="login-card">
      <header className="login-context">
        <div className="login-identity"><img src="/nexcoop-mark.png" width="43" height="31" alt="" /> NexCoop</div>
        <Link className="login-back inline-flex min-h-11 items-center" to="/mitra">Kembali ke program mitra</Link>
        <h1>Masuk ke portal mitra</h1>
        <p className="login-guidance">Gunakan email yang disetujui pada pendaftaran mitra untuk melihat koperasi referensi, komisi, dan pembayaran Anda.</p>
      </header>
      <div className="login-controls">
        <form onSubmit={submit} className="space-y-4">
          <AuthMethodSwitch value={method} onChange={setMethod} disabled={pending} />
          {method === "password" ? <>
            <div className="space-y-1.5"><Label htmlFor="mitra-email">Email mitra</Label><Input id="mitra-email" name="email" type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} disabled={pending} /></div>
            <div className="space-y-1.5"><Label htmlFor="mitra-password">Kata sandi</Label><Input id="mitra-password" name="password" type="password" autoComplete="current-password" required disabled={pending} /></div>
            <Button className="min-h-11" type="submit" value="reset" formNoValidate variant="link" disabled={pending}>Lupa kata sandi?</Button>
          </> : <p className="text-sm">Pilih akun Google dengan email yang terdaftar sebagai mitra.</p>}
          {error && <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
          {notice && <p role="status" className="rounded-md bg-muted p-3 text-sm">{notice}</p>}
          <Button type="submit" className="min-h-11 w-full" disabled={pending} loading={pending}>{method === "google" ? "Lanjutkan dengan Google" : "Masuk"}</Button>
          {method === "password" && <div className="space-y-2 border-t pt-4 text-sm">
            <p>Belum punya akun masuk atau belum verifikasi? Gunakan email pendaftaran mitra dan kata sandi pilihan Anda.</p>
            <Button type="submit" value="verify" variant="outline" className="h-auto min-h-11 w-full whitespace-normal" disabled={pending}>Buat akun / kirim verifikasi email</Button>
          </div>}
        </form>
        <p className="mt-6 text-sm">Belum menjadi mitra? <Link className="inline-flex min-h-11 items-center font-semibold underline" to="/mitra/daftar">Daftar jadi mitra</Link></p>
      </div>
    </main>
  </div>;
}
