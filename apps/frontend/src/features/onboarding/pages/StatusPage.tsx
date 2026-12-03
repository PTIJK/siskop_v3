import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowUpRight, Check, Clock3, Loader2, Mail, RefreshCw } from "lucide-react";
import type { RegistrationStatus } from "@siskop/types";
import { nexcoopEmailLink } from "@siskop/types";
import { MarketingShell } from "../components/MarketingShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/stores/auth";
import { ApiRequestError } from "@/api/client";
import { errorMessage, onboardingApi, rupiah } from "../api";
import { formatTaxRate } from "../registration";

const POLL_MS = 5000;
const date = (iso: string) => new Intl.DateTimeFormat("id-ID", { dateStyle: "long" }).format(new Date(iso));

export default function StatusPage() {
  const navigate = useNavigate();
  const [registrationToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("registration"));
  const user = useAuth((s) => s.user);
  const accessToken = useAuth((s) => s.accessToken);
  const clear = useAuth((s) => s.clear);
  const [status, setStatus] = useState<RegistrationStatus | null>(null);
  const [error, setError] = useState("");
  const [needsResume, setNeedsResume] = useState(false);
  const [checking, setChecking] = useState(false);
  const running = useRef(false);

  const update = useCallback(async () => {
    try {
      setStatus(await onboardingApi<RegistrationStatus>("/status"));
      setNeedsResume(false);
      setError("");
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) setNeedsResume(true);
      else setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    if (!registrationToken) { void update(); return; }
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    void onboardingApi<RegistrationStatus>("/resume-link", { token: registrationToken })
      .then((data) => { setStatus(data); setNeedsResume(false); setError(""); })
      .catch(() => setNeedsResume(true));
  }, [registrationToken, update]);
  useEffect(() => {
    if (status?.status !== "PENDING_PAYMENT" && status?.trial?.state !== "PENDING_APPROVAL") return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !running.current) void update();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [status?.status, status?.trial?.state, update]);

  async function check() {
    if (running.current) return;
    running.current = true;
    setChecking(true);
    await update();
    running.current = false;
    setChecking(false);
  }

  function enter() {
    if (user?.tenantId === status?.tenantId && accessToken &&
      (!status?.loginUrl || new URL(status.loginUrl).origin === window.location.origin)) {
      navigate("/dashboard", { replace: true });
      return;
    }
    clear();
    const registered = status?.trial?.state === "ACTIVE" ? "trial" : "1";
    if (status?.loginUrl) window.location.replace(`${status.loginUrl}?registered=${registered}`);
    else navigate("/login?registered=" + registered, { replace: true });
  }

  const awaitingApproval = status?.trial?.state === "PENDING_APPROVAL";
  const expiredTrial = status?.trial?.state === "PAYMENT_ONLY";
  const active = status?.status === "ACTIVE" && !awaitingApproval && !expiredTrial;
  const invoice = status?.invoice ?? null;
  const pendingInvoice = status?.status === "PENDING_PAYMENT" && invoice;
  const tax = formatTaxRate(invoice?.taxRate ?? null);
  const showPaymentContact = Boolean(status && !needsResume && (pendingInvoice || expiredTrial));

  return (
    <MarketingShell>
      <main id='main-content' className='checkout-main content-width'>
        <section className='checkout-panel checkout-status' aria-live='polite'>
          <div className='status-icon' aria-hidden='true'>{active ? <Check /> : <Clock3 />}</div>
          <h1>{needsResume ? "Lanjutkan pendaftaran" : active ? status?.trial?.state === "ACTIVE" ? "Trial Anda sudah aktif" : status?.invoice?.status === "PAID" ? "Pembayaran berhasil" : "Workspace Anda sudah aktif" : error && !status ? "Status pendaftaran belum tersedia" : !status ? "Memeriksa pendaftaran…" : awaitingApproval ? "Menunggu persetujuan trial" : expiredTrial ? "Masa trial berakhir" : pendingInvoice ? "Selesaikan pembayaran" : "Tagihan belum tersedia"}</h1>
          <p className='checkout-description'>
            {needsResume
              ? "Masuk dengan akun yang Anda gunakan saat mendaftar untuk melihat tagihan Anda."
              : active
                ? "Masuk dengan akun yang digunakan saat mendaftar untuk membuka workspace koperasi Anda."
                : pendingInvoice
                  ? "Workspace akan aktif setelah pembayaran dikonfirmasi."
                  : awaitingApproval ? "Admin platform sedang memverifikasi pendaftaran Anda. Trial tiga hari dimulai setelah disetujui." : expiredTrial ? "Hubungi tim NexCoop melalui email untuk melanjutkan langganan." : status ? "Rincian tagihan belum tersedia. Periksa kembali status pendaftaran Anda." : null}
          </p>

          {status && !needsResume ? (
            <div className='checkout-total'>
              {invoice ? (
                <>
                  <span>Faktur {invoice.number}</span>
                  <strong>{rupiah(invoice.total)}</strong>
                  <dl className='quote-summary'>
                    <div>
                      <dt>Subtotal</dt>
                      <dd>{rupiah(invoice.subtotal)}</dd>
                    </div>
                    {tax ? (
                      <div>
                        <dt>PPN {tax}</dt>
                        <dd>{rupiah(invoice.taxAmount)}</dd>
                      </div>
                    ) : null}
                  </dl>
                </>
              ) : active ? <strong>Gratis</strong> : null}
              <div className='checkout-account'>
                <p>{status.tenantName}</p>
                {status.odsVerifiedAt || status.jatimVerifiedAt ? <Badge variant='ok' className='my-1'>Identitas cocok dengan {status.odsVerifiedAt ? "ODS" : "data Diskop Jatim"}</Badge> : null}
                <span>Paket {status.packageName}</span>
                {status.trial?.endsAt && <p>Trial berakhir {new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date(status.trial.endsAt))} WIB.</p>}
                {status.trial?.endsAt && <p>Data workspace dihapus 2 hari setelah trial berakhir jika pembayaran belum dikonfirmasi.</p>}
              </div>
              {pendingInvoice ? (
                <p className='checkout-due'>Bayar paling lambat <b>{date(pendingInvoice.dueDate)}</b>. Pendaftaran yang belum dibayar akan dihapus setelah tenggat.</p>
              ) : null}
            </div>
          ) : null}

          {status && pendingInvoice && !needsResume ? (
            <div className='payment-instructions'>
              <h2>{status.paymentInstructions ? "Bayar melalui transfer" : "Pembayaran online sedang disiapkan"}</h2>
              {status.paymentInstructions ? (
                <>
                  <p>{status.paymentInstructions}</p>
                  <small>Cantumkan nomor faktur {pendingInvoice.number} saat transfer.</small>
                </>
              ) : (
                <p>Untuk sementara, hubungi tim NexCoop melalui email untuk mendapatkan petunjuk pembayaran.</p>
              )}
            </div>
          ) : null}

          {error ? (
            <p className='form-error' role='alert'>
              {error}
            </p>
          ) : null}

          <div className={`checkout-actions${showPaymentContact ? " checkout-actions-contact" : ""}`}>
            {showPaymentContact && status && (
              <Button asChild size='lg'>
                <a href={nexcoopEmailLink(invoice ? `Pembayaran NexCoop ${invoice.number}` : "Perpanjangan trial NexCoop",
                  `Halo tim NexCoop,\n\nNama koperasi: ${status.tenantName}\nPaket: ${status.packageName}${invoice ? `\nNomor faktur: ${invoice.number}` : ""}\n\nMohon petunjuk pembayaran.\n`)}>
                  <Mail aria-hidden='true' /> Hubungi tim untuk pembayaran
                </a>
              </Button>
            )}
            {needsResume ? (
              <Button asChild size='lg'>
                <Link to='/checkout/resume'>
                  Lanjutkan pendaftaran <ArrowUpRight />
                </Link>
              </Button>
            ) : active ? (
              <Button size='lg' onClick={enter}>
                Masuk ke workspace <ArrowUpRight />
              </Button>
            ) : status ? (
              <Button size='lg' variant='outline' disabled={checking} onClick={() => void check()}>
                {checking ? <Loader2 className='animate-spin' /> : <RefreshCw />} {awaitingApproval ? "Periksa status pendaftaran" : "Periksa status pembayaran"}
              </Button>
            ) : error ? (
              <Button variant='outline' onClick={() => void update()}>
                Coba lagi
              </Button>
            ) : (
              <Loader2 className='mx-auto animate-spin' />
            )}
          </div>
          {showPaymentContact && <p className='checkout-contact-note'>Nama koperasi{invoice ? " dan nomor faktur" : ""} akan terisi otomatis di email.</p>}
        </section>
      </main>
    </MarketingShell>
  );
}
