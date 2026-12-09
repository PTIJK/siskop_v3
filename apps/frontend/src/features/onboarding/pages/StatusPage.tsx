import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowUpRight, Check, Clock3, Copy, Loader2, Mail, RefreshCw } from "lucide-react";
import type { RegistrationStatus } from "@siskop/types";
import { NEXCOOP_CONTACT_EMAIL, nexcoopEmailLink } from "@siskop/types";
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
  const { state } = useLocation();
  const expectedTenant = useRef<string | undefined>(state?.tenantId);
  const checkoutChanged = useRef(false);
  const [registrationToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get("registration"));
  const user = useAuth((s) => s.user);
  const accessToken = useAuth((s) => s.accessToken);
  const clear = useAuth((s) => s.clear);
  const [status, setStatus] = useState<RegistrationStatus | null>(null);
  const [error, setError] = useState("");
  const [needsResume, setNeedsResume] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [checking, setChecking] = useState(false);
  const [copyState, setCopyState] = useState<"copied" | "show-link" | null>(null);
  const running = useRef(false);

  const update = useCallback(async () => {
    try {
      const next = await onboardingApi<RegistrationStatus>("/status");
      if (checkoutChanged.current) return;
      if (expectedTenant.current && next.tenantId !== expectedTenant.current) {
        checkoutChanged.current = true;
        setStatus(null);
        setNeedsResume(true);
        setError("");
        return;
      }
      expectedTenant.current = next.tenantId;
      setStatus(next);
      setNeedsResume(false);
      setError("");
    } catch (err) {
      if (checkoutChanged.current) return;
      if (err instanceof ApiRequestError && err.status === 401) {
        setStatus(null);
        setNeedsResume(true);
      } else if (err instanceof ApiRequestError && err.status === 404) {
        setStatus(null);
        setNotFound(true);
      } else setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    if (!registrationToken) { void update(); return; }
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    void onboardingApi<RegistrationStatus>("/resume-link", { token: registrationToken })
      .then((data) => {
        expectedTenant.current = data.tenantId;
        setStatus(data);
        setNeedsResume(false);
        setError("");
      })
      .catch(() => setNeedsResume(true));
  }, [registrationToken, update]);
  useEffect(() => {
    if (status?.status !== "PENDING_PAYMENT" && status?.trial?.state !== "PENDING_APPROVAL" && !status?.awaitingApproval) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible" && !running.current) void update();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [status?.status, status?.trial?.state, status?.awaitingApproval, update]);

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

  const awaitingApproval = Boolean(status?.awaitingApproval) || status?.trial?.state === "PENDING_APPROVAL";
  const expiredTrial = status?.trial?.state === "PAYMENT_ONLY";
  const active = status?.status === "ACTIVE" && !awaitingApproval && !expiredTrial;
  const invoice = status?.invoice ?? null;
  const pendingInvoice = status?.status === "PENDING_PAYMENT" && invoice;
  const tax = formatTaxRate(invoice?.taxRate ?? null);
  const showPaymentContact = Boolean(status && !needsResume && (pendingInvoice || expiredTrial));
  const tenantId = status?.tenantId ?? expectedTenant.current;
  const resumePath = tenantId
    ? `/checkout/resume?${new URLSearchParams({ registration: tenantId })}`
    : "/checkout/resume";
  const resumeUrl = new URL(resumePath, window.location.origin).href;

  async function copyResumeLink() {
    try {
      await navigator.clipboard.writeText(resumeUrl);
      setCopyState("copied");
    } catch {
      setCopyState("show-link");
    }
  }

  const contactSubject = expiredTrial ? "Perpanjangan trial NexKop" : "Pembayaran NexKop";
  const gmailDraft = new URLSearchParams({
    view: "cm",
    fs: "1",
    to: NEXCOOP_CONTACT_EMAIL,
    su: contactSubject,
    body: "Halo tim NexKop,\n\nNama koperasi: \nNomor faktur (jika ada): \n\nMohon petunjuk pembayaran.\n"
  });
  const emailBody = status
    ? `Halo tim NexKop,\n\nNama koperasi: ${status.tenantName}\nPaket: ${status.packageName}${invoice ? `\nNomor faktur: ${invoice.number}` : ""}\n\nMohon petunjuk pembayaran.\n`
    : "";

  return (
    <MarketingShell>
      <main id='main-content' className='checkout-main content-width'>
        <section className='checkout-panel checkout-status' aria-live='polite'>
          <div className='status-icon' aria-hidden='true'>{active ? <Check /> : <Clock3 />}</div>
          <h1>{notFound ? "Pendaftaran tidak ditemukan" : needsResume ? "Lanjutkan pendaftaran" : active ? status?.trial?.state === "ACTIVE" ? "Trial Anda sudah aktif" : status?.invoice?.status === "PAID" ? "Pembayaran berhasil" : "Workspace Anda sudah aktif" : error && !status ? "Status pendaftaran belum tersedia" : !status ? "Memeriksa pendaftaran…" : awaitingApproval ? "Menunggu persetujuan" : expiredTrial ? "Masa trial berakhir" : pendingInvoice ? "Selesaikan pembayaran" : "Tagihan belum tersedia"}</h1>
          <p className='checkout-description'>
            {notFound
              ? "Jika pendaftaran Anda ditolak, alasannya sudah dikirim ke email pengurus. Anda dapat mendaftar kembali."
              : needsResume
              ? "Masuk dengan akun yang Anda gunakan saat mendaftar untuk melihat tagihan Anda."
              : active
                ? "Masuk dengan akun yang digunakan saat mendaftar untuk membuka workspace koperasi Anda."
                : pendingInvoice
                  ? "Setelah tim NexKop mengonfirmasi pembayaran, status di halaman ini akan diperbarui otomatis."
                  : awaitingApproval ? (status?.trial?.state === "PENDING_APPROVAL"
                    ? "Admin platform sedang memverifikasi pendaftaran Anda. Trial tiga hari dimulai setelah disetujui."
                    : "Admin platform sedang memverifikasi pendaftaran Anda. Faktur dikirim ke email setelah disetujui.") : expiredTrial ? "Hubungi tim NexKop melalui email untuk melanjutkan langganan." : status ? "Rincian tagihan belum tersedia. Periksa kembali status pendaftaran Anda." : null}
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
              <h2>{status.paymentInstructions ? "Bayar melalui transfer" : "Petunjuk pembayaran"}</h2>
              {status.paymentInstructions ? (
                <>
                  <p>{status.paymentInstructions}</p>
                  <small>Cantumkan nomor faktur {pendingInvoice.number} saat transfer.</small>
                </>
              ) : (
                <p>Minta petunjuk pembayaran melalui email. Sertakan nomor faktur di atas.</p>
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
                <a href={`https://mail.google.com/mail/?${gmailDraft}`} target='_blank' rel='noopener noreferrer'>
                  <Mail aria-hidden='true' /> Hubungi tim lewat Gmail
                </a>
              </Button>
            )}
            {notFound ? (
              <Button asChild size='lg'>
                <Link to='/register'>Daftar kembali</Link>
              </Button>
            ) : needsResume ? (
              <Button asChild size='lg'>
                <Link to={resumePath}>
                  Lanjutkan pendaftaran <ArrowUpRight />
                </Link>
              </Button>
            ) : active ? (
              <Button size='lg' onClick={enter}>
                Masuk ke workspace <ArrowUpRight />
              </Button>
            ) : status ? (
              <Button size='lg' variant='outline' disabled={checking} onClick={() => void check()}>
                {checking ? <Loader2 className='animate-spin' /> : <RefreshCw />} {awaitingApproval ? "Periksa status pendaftaran" : "Muat ulang status"}
              </Button>
            ) : error ? (
              <Button variant='outline' onClick={() => void update()}>
                Coba lagi
              </Button>
            ) : (
              <Loader2 className='mx-auto animate-spin' />
            )}
          </div>
          {showPaymentContact && <p className='checkout-contact-note'>
            <a className='underline' href={nexcoopEmailLink(contactSubject, emailBody)}>Gunakan aplikasi email lain</a>
          </p>}
          {status && !needsResume && !active && (
            <div className='checkout-contact-note space-y-2'>
              <Button type='button' variant='outline' size='sm' onClick={() => void copyResumeLink()}>
                <Copy aria-hidden='true' /> Salin tautan pendaftaran
              </Button>
              <p>Simpan tautan ini untuk membuka kembali pendaftaran dengan akun yang sama.</p>
              {copyState === "copied" && <p role='status'>Tautan disalin.</p>}
              {copyState === "show-link" && (
                <input aria-label='Tautan pendaftaran' value={resumeUrl} readOnly
                  onFocus={(event) => event.currentTarget.select()}
                  className='w-full rounded-md border border-input bg-background px-2 py-2 text-foreground' />
              )}
            </div>
          )}
        </section>
      </main>
    </MarketingShell>
  );
}
