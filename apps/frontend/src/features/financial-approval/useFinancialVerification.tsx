import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/stores/auth";
import { AuthenticatorCancelled, useAuthenticator } from "@/features/onboarding/components/useAuthenticator";
import { clearFirebaseIdentity, firebaseError } from "@/features/onboarding/firebase";

export function useFinancialVerification() {
  const user = useAuth((state) => state.user);
  const authenticator = useAuthenticator();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<{ resolve: (token: string) => void; reject: (error: Error) => void } | null>(null);

  useEffect(() => () => { pending.current?.reject(new AuthenticatorCancelled()); pending.current = null; }, []);

  function verify() {
    if (pending.current) return Promise.reject(new Error("Verifikasi sedang berlangsung."));
    return new Promise<string>((resolve, reject) => {
      pending.current = { resolve, reject };
      setError("");
      setOpen(true);
    });
  }

  function cancel() {
    if (busy) return;
    pending.current?.reject(new AuthenticatorCancelled());
    pending.current = null;
    setOpen(false);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || busy) return;
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    event.currentTarget.reset();
    setBusy(true);
    setError("");
    try {
      const token = await authenticator.token(user.authProvider === "google.com" ? "google" : "password", user.email, password);
      pending.current?.resolve(token);
      pending.current = null;
      setOpen(false);
    } catch (err) {
      if (!(err instanceof AuthenticatorCancelled)) setError(firebaseError(err) ?? "Verifikasi akun belum berhasil.");
    } finally {
      await clearFirebaseIdentity().catch(() => {});
      setBusy(false);
    }
  }

  const dialog = <>
    {authenticator.dialog}
    <Dialog open={open && !authenticator.dialog} onOpenChange={(next) => { if (!next) cancel(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Verifikasi tindakan</DialogTitle>
          <DialogDescription>Masuk kembali dengan akun {user?.email} dan kode dari aplikasi autentikator.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {user?.authProvider !== "google.com" && (
            <div className="space-y-1.5">
              <Label htmlFor="financial-verification-password">Kata sandi</Label>
              <Input id="financial-verification-password" name="password" type="password" autoComplete="current-password" required disabled={busy} />
            </div>
          )}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cancel} disabled={busy}>Batal</Button>
            <Button type="submit" loading={busy}>{user?.authProvider === "google.com" ? "Lanjutkan dengan Google" : "Lanjutkan"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </>;

  return { verify, dialog };
}
