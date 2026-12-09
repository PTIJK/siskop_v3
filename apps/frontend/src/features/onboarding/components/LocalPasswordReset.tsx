import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/stores/auth";
import { accessApi } from "@/features/tenant-access/api";
import { MarketingShell } from "./MarketingShell";

export function LocalPasswordReset({ token }: { token: string }) {
  const [pending, setPending] = useState(false);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password !== form.get("confirmation") || new TextEncoder().encode(password).length > 72) {
      setError("Konfirmasi harus cocok dan kata sandi maksimal 72 byte.");
      return;
    }
    setPending(true);
    setError("");
    try {
      await accessApi("/complete-password-reset", { token, password });
      useAuth.getState().clear();
      setChanged(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kata sandi belum dapat diubah.");
    } finally {
      setPending(false);
    }
  }

  return <MarketingShell>
    <main id="main-content" className="mx-auto w-full max-w-md space-y-5 px-6 py-12">
      <h1 className="text-2xl font-bold">Atur ulang kata sandi</h1>
      {changed ? <div className="space-y-4">
        <p role="status">Kata sandi berhasil diubah. Masuk dengan kata sandi baru Anda.</p>
        <Button asChild><Link to="/login">Masuk ke NexKop</Link></Button>
      </div> : <form className="space-y-4" onSubmit={submit}>
        <div className="space-y-1.5">
          <Label htmlFor="reset-password">Kata sandi baru</Label>
          <Input id="reset-password" name="password" type="password" autoComplete="new-password" minLength={15} maxLength={72} required disabled={pending} />
          <p className="text-sm text-muted-foreground">Minimal 15 karakter.</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="reset-confirmation">Konfirmasi kata sandi</Label>
          <Input id="reset-confirmation" name="confirmation" type="password" autoComplete="new-password" required disabled={pending} />
        </div>
        {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        <Button type="submit" disabled={pending}>{pending ? "Menyimpan…" : "Simpan kata sandi"}</Button>
      </form>}
    </main>
  </MarketingShell>;
}
