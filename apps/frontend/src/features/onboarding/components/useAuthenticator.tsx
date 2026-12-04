import { useEffect, useRef, useState, type FormEvent } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { firebaseError, identityToken, setUpAuthenticator, type AuthenticatorChallenge, type AuthMethod } from "../firebase";

export class AuthenticatorCancelled extends Error {}

export function useAuthenticator() {
  const [challenge, setChallenge] = useState<AuthenticatorChallenge | null>(null);
  const pending = useRef<{ resolve: (token: string) => void; reject: (error: Error) => void } | null>(null);

  useEffect(() => () => {
    pending.current?.reject(new AuthenticatorCancelled());
    pending.current = null;
  }, []);

  function requestCode(next: AuthenticatorChallenge) {
    return new Promise<string>((resolve, reject) => {
      pending.current = { resolve, reject };
      setChallenge(next);
    });
  }

  const dialog = challenge && (
    <AuthenticatorDialog
      challenge={challenge}
      onSuccess={(token) => {
        pending.current?.resolve(token);
        pending.current = null;
        setChallenge(null);
      }}
      onCancel={() => {
        pending.current?.reject(new AuthenticatorCancelled());
        pending.current = null;
        setChallenge(null);
      }}
    />
  );

  return {
    dialog,
    token: (method: AuthMethod, email: string, password: string, register = false) =>
      identityToken(method, email, password, register, requestCode),
    enroll: () => setUpAuthenticator(requestCode)
  };
}

function AuthenticatorDialog({ challenge, onSuccess, onCancel }: {
  challenge: AuthenticatorChallenge;
  onSuccess: (token: string) => void;
  onCancel: () => void;
}) {
  const [accountId, setAccountId] = useState(challenge.accounts?.[0]?.id ?? "");
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !/^\d{6}$/.test(value)) return;
    setBusy(true);
    setError("");
    try {
      onSuccess(await challenge.verify(value, accountId));
    } catch (err) {
      setValue("");
      setError(firebaseError(err) ?? "Kode belum dapat diverifikasi. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onCancel(); }}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{challenge.title}</DialogTitle>
          <DialogDescription>{challenge.description}</DialogDescription>
        </DialogHeader>
        {challenge.setup && (
          <div className="space-y-2">
            <div className="w-fit rounded-md bg-white p-3">
              <QRCodeCanvas value={challenge.setup.qrUrl} size={144} aria-hidden="true" />
            </div>
            <p className="break-all text-sm">Kunci penyiapan <code>{challenge.setup.key}</code></p>
          </div>
        )}
        <form className="space-y-4" onSubmit={submit}>
          {challenge.accounts && challenge.accounts.length > 1 && (
            <div className="space-y-1.5">
              <Label htmlFor="authenticator-account">Aplikasi autentikator</Label>
              <select id="authenticator-account" className="w-full rounded-md border bg-background p-2" value={accountId} onChange={(event) => setAccountId(event.target.value)} disabled={busy}>
                {challenge.accounts.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
              </select>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="authenticator-code">Kode autentikator</Label>
            <Input id="authenticator-code" value={value} onChange={(event) => setValue(event.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric" autoComplete="one-time-code" maxLength={6} disabled={busy} aria-invalid={Boolean(error)} autoFocus />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>Batal</Button>
            <Button type="submit" disabled={value.length !== 6} loading={busy}>Verifikasi</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
