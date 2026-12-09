import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  BadgePercent,
  Building2,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FileImage,
  HelpCircle,
  Loader2,
  ShieldCheck,
  UserCheck
} from "lucide-react";
import { MarketingShell } from "../components/MarketingShell";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { track } from "@/lib/analytics";
import { cn } from "@/lib/utils";
import { errorMessage, partnersApi } from "../api";
import type { RegistrationPhotoProgress } from "../registration-image-reader";
import {
  applicationProblems,
  buildApplication,
  EMPTY_APPLICATION,
  type PartnerApplicationForm
} from "../partner";

const HOW = [
  {
    step: "1",
    title: "Daftar singkat",
    body: "Isi data diri dan rekening bank Anda. Tim kami meninjau pendaftaran dalam 2×24 jam kerja."
  },
  {
    step: "2",
    title: "Terima kode mitra",
    body: "Setelah disetujui, Anda menerima akses portal mitra beserta kode dan tautan pendaftaran unik."
  },
  {
    step: "3",
    title: "Daftarkan koperasi",
    body: "Koperasi yang Anda daftarkan atau mendaftar lewat tautan Anda otomatis tercatat sebagai referensi Anda."
  },
  {
    step: "4",
    title: "Terima komisi rutin",
    body: "Komisi dihitung dari setiap tagihan yang dibayar koperasi tersebut, lalu ditransfer ke rekening Anda."
  }
] as const;

const FAQ = [
  {
    q: "Berapa komisinya?",
    a: "Komisi standar 20% dari nilai tagihan (sebelum PPN) yang dibayar koperasi, selama 12 bulan sejak koperasi mendaftar. Ketentuan tiap mitra tercantum di email persetujuan."
  },
  {
    q: "Kapan komisi dibayar?",
    a: "Komisi dihitung otomatis saat tagihan koperasi dibayar dan ditransfer ke rekening Anda pada periode pembayaran bulanan."
  },
  {
    q: "Apakah perlu punya badan usaha?",
    a: "Tidak. Perorangan, konsultan, maupun lembaga dapat bergabung menjadi mitra NexKop."
  },
  {
    q: "Data apa yang diperlukan?",
    a: "NIK KTP dan rekening bank untuk keperluan pencairan komisi. Seluruh data dijaga kerahasiaannya oleh tim NexKop."
  }
] as const;

const OCR_STAGE_LABELS: Record<RegistrationPhotoProgress["stage"], string> = {
  preparing: "Menyiapkan pembaca foto…",
  reading: "Membaca teks pada KTP…",
  checking_table: "Memeriksa data identitas…",
  retrying: "Memeriksa ulang teks…",
  extracting: "Mengisi kolom secara otomatis…"
};

const ELEVATED_CARD =
  "rounded-[22px] border border-border/70 bg-white/95 backdrop-blur-sm shadow-[0_8px_28px_rgba(11,27,79,0.06)] transition-all duration-200 ease-out motion-reduce:transition-none";
const INTERACTIVE_BTN =
  "transition-all duration-200 ease-out hover:-translate-y-0.5 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0";
const SOFT_INPUT =
  "border-border/80 bg-white shadow-[0_1px_2px_rgba(11,27,79,0.03)] transition-colors duration-150 focus-visible:border-[hsl(var(--brand))]";

/** Minimal KTP OCR button for PartnerApplyPage Section 1. */
function PartnerKtpOcrButton({
  onRead
}: {
  onRead: (fields: { adminName?: string; nik?: string }) => void;
}) {
  const [progress, setProgress] = useState<RegistrationPhotoProgress | null>(null);
  const [feedback, setFeedback] = useState("");
  const current = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => current.current?.abort(), []);

  function cancel() {
    current.current?.abort();
    current.current = null;
    setProgress(null);
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 8 * 1024 * 1024) {
      setFeedback("Gunakan foto JPG, PNG, atau WebP maksimal 8 MB.");
      return;
    }
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setProgress({ stage: "preparing" });
    setFeedback("");
    try {
      const { readRegistrationPhoto } = await import("../registration-image-reader");
      const fields = await readRegistrationPhoto(file, "ktp", {
        signal: controller.signal,
        onProgress: (update) => {
          if (current.current === controller) setProgress(update);
        }
      });
      if (controller.signal.aborted || current.current !== controller) return;
      if (fields.adminName || fields.nik) {
        onRead(fields);
        setFeedback("Data KTP berhasil diisikan.");
      } else {
        setFeedback("Teks KTP belum terbaca. Silakan isi manual.");
      }
    } catch {
      if (!controller.signal.aborted && current.current === controller) {
        setFeedback("Foto belum dapat dibaca. Silakan isi manual.");
      }
    } finally {
      if (current.current === controller) {
        current.current = null;
        setProgress(null);
      }
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <input
        ref={inputRef}
        hidden
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => void handleFile(e)}
      />
      <Button
        type="button"
        variant="outline"
        className="min-h-11 gap-2 rounded-[12px] border-border/80 bg-white shadow-sm hover:bg-muted/50"
        disabled={Boolean(progress)}
        onClick={() => inputRef.current?.click()}
      >
        <FileImage className="h-4 w-4 text-[hsl(var(--brand))]" aria-hidden="true" />
        Pilih foto KTP
      </Button>
      {feedback && <span className="text-xs font-medium text-muted-foreground">{feedback}</span>}

      <Dialog open={Boolean(progress)} onOpenChange={(open) => { if (!open && progress) cancel(); }}>
        <DialogContent onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>Membaca foto KTP</DialogTitle>
            <DialogDescription>Foto diproses langsung di perangkat Anda.</DialogDescription>
          </DialogHeader>
          {progress && (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 text-sm">
                {progress.percent === undefined && (
                  <Loader2 className="h-4 w-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
                )}
                <p role="status" className="flex-1">
                  {OCR_STAGE_LABELS[progress.stage]}
                </p>
                {progress.percent !== undefined && (
                  <span className="text-xs font-semibold tabular-nums text-muted-foreground">{progress.percent}%</span>
                )}
              </div>
              {progress.percent !== undefined && <Progress className="h-2" value={progress.percent} />}
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cancel}>
              Batal
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function PartnerProgramPage() {
  return (
    <MarketingShell>
      <main id="main-content" className="mx-auto w-full max-w-5xl space-y-10 px-4 pb-20 pt-4 sm:px-6">
        {/* Elevated Hero Card */}
        <section className={cn(ELEVATED_CARD, "relative overflow-hidden p-7 sm:p-10 lg:p-12")}>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-24 -top-24 h-64 w-64 rounded-full bg-[hsl(var(--brand))]/[0.07] blur-3xl"
          />
          <div className="relative max-w-2xl space-y-5">
            <span className="inline-flex items-center gap-2 rounded-full bg-accent px-3.5 py-1.5 text-xs font-extrabold tracking-wide text-[hsl(var(--brand))]">
              <BadgePercent className="h-4 w-4" aria-hidden="true" />
              Program Mitra NexKop
            </span>

            <h1 className="text-[32px] font-extrabold leading-[1.12] tracking-[-0.03em] text-foreground sm:text-[42px]">
              Ajak koperasi bergabung, terima komisi berulang.
            </h1>

            <p className="text-base leading-relaxed text-muted-foreground sm:text-[17px]">
              Program mitra NexKop untuk agen, konsultan, dan siapa pun yang dekat dengan pengurus koperasi. Satu kode
              mitra, komisi <strong className="text-foreground">20%</strong> selama{" "}
              <strong className="text-foreground">12 bulan</strong>.
            </p>

            {/* Key Highlight Pills */}
            <div className="flex flex-wrap gap-2.5 pt-1">
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-muted/40 px-3 py-1.5 text-xs font-bold text-foreground">
                <BadgePercent className="h-3.5 w-3.5 text-[hsl(var(--brand))]" aria-hidden="true" />
                Komisi 20% per tagihan
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-muted/40 px-3 py-1.5 text-xs font-bold text-foreground">
                <CalendarClock className="h-3.5 w-3.5 text-[hsl(var(--brand))]" aria-hidden="true" />
                Berulang 12 bulan
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-xl border border-border/70 bg-muted/40 px-3 py-1.5 text-xs font-bold text-foreground">
                <Building2 className="h-3.5 w-3.5 text-[hsl(var(--brand))]" aria-hidden="true" />
                Perorangan & lembaga
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button
                asChild
                size="lg"
                className={cn(
                  INTERACTIVE_BTN,
                  "min-h-12 gap-2 rounded-full bg-[hsl(var(--brand))] px-7 text-white shadow-md hover:bg-[hsl(var(--brand))]/90"
                )}
              >
                <Link to="/mitra/daftar">
                  Daftar jadi mitra
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button
                asChild
                size="lg"
                variant="outline"
                className={cn(INTERACTIVE_BTN, "min-h-12 rounded-full border-border/80 bg-white px-6 font-bold")}
              >
                <Link to="/mitra/login">Masuk ke portal mitra</Link>
              </Button>
            </div>
          </div>
        </section>

        {/* Cara Kerjanya — 4 Elevated White Cards */}
        <section className="space-y-4">
          <div className="px-1">
            <h2 className="text-2xl font-extrabold tracking-[-0.02em] text-foreground">Cara kerjanya</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Empat langkah sederhana dari pendaftaran hingga komisi masuk ke rekening Anda.
            </p>
          </div>
          <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {HOW.map((item) => (
              <li
                key={item.step}
                className={cn(
                  ELEVATED_CARD,
                  "flex flex-col gap-3 p-6 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_12px_32px_rgba(11,27,79,0.09)]"
                )}
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-sm font-extrabold text-[hsl(var(--brand))]">
                  {item.step}
                </span>
                <h3 className="text-base font-extrabold text-foreground">{item.title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{item.body}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Pertanyaan Umum — Clean Elevated Card */}
        <section className={cn(ELEVATED_CARD, "p-6 sm:p-8")}>
          <div className="mb-6 flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-[hsl(var(--brand))]">
              <HelpCircle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-xl font-extrabold tracking-[-0.02em] text-foreground">Pertanyaan umum</h2>
              <p className="text-xs text-muted-foreground">Informasi singkat seputar program mitra NexKop.</p>
            </div>
          </div>

          <dl className="divide-y divide-border/60">
            {FAQ.map((item) => (
              <div key={item.q} className="grid gap-1.5 py-4 first:pt-0 last:pb-0 md:grid-cols-12 md:gap-6">
                <dt className="text-[15px] font-bold text-foreground md:col-span-4">{item.q}</dt>
                <dd className="text-sm leading-relaxed text-muted-foreground md:col-span-8">{item.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
    </MarketingShell>
  );
}

export function PartnerApplyPage() {
  const [form, setForm] = useState<PartnerApplicationForm>(EMPTY_APPLICATION);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [problems, setProblems] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const submitting = useRef(false);

  const set = <K extends keyof PartnerApplicationForm>(key: K, value: PartnerApplicationForm[K]) =>
    setForm((f) => ({ ...f, [key]: value }));

  const markTouched = (field: string) => setTouched((prev) => ({ ...prev, [field]: true }));

  const currentProblems = useMemo(() => applicationProblems(form), [form]);
  const isFormValid = currentProblems.length === 0;

  const fieldErrors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (form.name.trim().length < 2) errs.name = "Nama lengkap minimal 2 karakter.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(form.email.trim())) errs.email = "Masukkan alamat email yang valid.";
    if (!/^(?:\+62|62|0)8\d{8,12}$/.test(form.phone.replace(/[\s.-]/g, "")))
      errs.phone = "Gunakan nomor WhatsApp Indonesia yang valid (contoh: 081234567890).";
    if (!/^\d{16}$/.test(form.ktpNo.trim())) errs.ktpNo = "NIK harus terdiri dari 16 digit angka.";
    if (form.bankName.trim() === "") errs.bankName = "Nama bank wajib diisi.";
    if (!/^\d{5,25}$/.test(form.bankAccountNo.trim())) errs.bankAccountNo = "Nomor rekening hanya berisi 5–25 digit angka.";
    if (form.bankAccountName.trim() === "") errs.bankAccountName = "Nama pemilik rekening wajib diisi.";
    return errs;
  }, [form]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const found = applicationProblems(form);
    setProblems(found);
    if (found.length > 0) return;
    setError("");
    setPending(true);
    submitting.current = true;
    try {
      await partnersApi<{ received: true }>("/apply", buildApplication(form));
      track("form_submit", { form: "partner_apply" });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPending(false);
      submitting.current = false;
    }
  }

  return (
    <MarketingShell>
      <main id="main-content" className="mx-auto w-full max-w-3xl space-y-6 px-4 pb-20 pt-4 sm:px-6">
        {done ? (
          <section className={cn(ELEVATED_CARD, "flex flex-col items-center p-10 text-center")} role="status">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-success/[0.13] text-success">
              <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
            </div>
            <h1 className="text-2xl font-extrabold text-foreground">Pendaftaran diterima.</h1>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
              Tim NexKop akan meninjau data Anda dalam 2×24 jam kerja dan mengirimkan kode mitra melalui email.
            </p>
            <Button asChild variant="outline" className="mt-6 min-h-11 rounded-full border-border/80 bg-white px-6">
              <Link to="/mitra">Kembali ke program mitra</Link>
            </Button>
          </section>
        ) : (
          <>
            <div>
              <h1 className="text-[28px] font-extrabold leading-[1.15] tracking-[-0.02em] text-foreground sm:text-[34px]">
                Daftar jadi mitra NexKop
              </h1>
              <p className="mt-1.5 text-[15px] text-muted-foreground">
                Lengkapi data diri dan rekening bank Anda. Data hanya digunakan oleh tim NexKop untuk verifikasi dan pencairan komisi.
              </p>
            </div>

            <form onSubmit={submit} className="space-y-6" noValidate>
              <fieldset disabled={pending} className="space-y-6">
                <legend className="sr-only">Formulir pendaftaran mitra NexKop</legend>

                {/* SECTION 1: DATA DIRI + OCR KTP */}
                <section className={cn(ELEVATED_CARD, "p-6 sm:p-8")}>
                  <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-4">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-[hsl(var(--brand))]">
                        <UserCheck className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div>
                        <h2 className="text-[17px] font-extrabold text-foreground">1. Data Diri & Identitas</h2>
                        <p className="text-xs text-muted-foreground">Identitas pribadi dan kontak aktif Anda</p>
                      </div>
                    </div>
                    <PartnerKtpOcrButton
                      onRead={(fields) => {
                        setForm((prev) => ({
                          ...prev,
                          name: fields.adminName ?? prev.name,
                          ktpNo: fields.nik ?? prev.ktpNo
                        }));
                      }}
                    />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="name">Nama lengkap *</Label>
                      <Input
                        id="name"
                        className={SOFT_INPUT}
                        placeholder="Budi Santoso"
                        autoComplete="name"
                        maxLength={100}
                        value={form.name}
                        aria-invalid={Boolean(touched.name && fieldErrors.name)}
                        onBlur={() => markTouched("name")}
                        onChange={(e) => set("name", e.target.value)}
                      />
                      {touched.name && fieldErrors.name && (
                        <p className="text-xs font-medium text-destructive">{fieldErrors.name}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="ktpNo">NIK (16 digit) *</Label>
                      <Input
                        id="ktpNo"
                        className={SOFT_INPUT}
                        inputMode="numeric"
                        placeholder="3578010101900001"
                        maxLength={16}
                        value={form.ktpNo}
                        aria-invalid={Boolean(touched.ktpNo && fieldErrors.ktpNo)}
                        onBlur={() => markTouched("ktpNo")}
                        onChange={(e) => set("ktpNo", e.target.value.replace(/\D/g, ""))}
                      />
                      {touched.ktpNo && fieldErrors.ktpNo && (
                        <p className="text-xs font-medium text-destructive">{fieldErrors.ktpNo}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="email">Email *</Label>
                      <Input
                        id="email"
                        type="email"
                        className={SOFT_INPUT}
                        placeholder="budi@email.com"
                        autoComplete="email"
                        maxLength={254}
                        value={form.email}
                        aria-invalid={Boolean(touched.email && fieldErrors.email)}
                        onBlur={() => markTouched("email")}
                        onChange={(e) => set("email", e.target.value)}
                      />
                      {touched.email && fieldErrors.email && (
                        <p className="text-xs font-medium text-destructive">{fieldErrors.email}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="phone">Nomor WhatsApp *</Label>
                      <Input
                        id="phone"
                        type="tel"
                        className={SOFT_INPUT}
                        placeholder="0812 3456 7890"
                        autoComplete="tel"
                        maxLength={20}
                        value={form.phone}
                        aria-invalid={Boolean(touched.phone && fieldErrors.phone)}
                        onBlur={() => markTouched("phone")}
                        onChange={(e) => set("phone", e.target.value.replace(/[^\d+\s.-]/g, ""))}
                      />
                      {touched.phone && fieldErrors.phone && (
                        <p className="text-xs font-medium text-destructive">{fieldErrors.phone}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="city">Kota / Kabupaten</Label>
                      <Input
                        id="city"
                        className={SOFT_INPUT}
                        autoComplete="address-level2"
                        placeholder="Contoh: Surabaya"
                        maxLength={100}
                        value={form.city}
                        onChange={(e) => set("city", e.target.value)}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="province">Provinsi</Label>
                      <Input
                        id="province"
                        className={SOFT_INPUT}
                        autoComplete="address-level1"
                        placeholder="Contoh: Jawa Timur"
                        maxLength={100}
                        value={form.province}
                        onChange={(e) => set("province", e.target.value)}
                      />
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="npwp">NPWP (opsional)</Label>
                      <Input
                        id="npwp"
                        className={SOFT_INPUT}
                        placeholder="Jika ada"
                        maxLength={25}
                        value={form.npwp}
                        onChange={(e) => set("npwp", e.target.value)}
                      />
                    </div>
                  </div>
                </section>

                {/* SECTION 2: REKENING BANK & PENGENALAN NEXKOP */}
                <section className={cn(ELEVATED_CARD, "p-6 sm:p-8")}>
                  <div className="mb-6 flex items-center gap-2.5 border-b border-border/60 pb-4">
                    <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-accent text-[hsl(var(--brand))]">
                      <CreditCard className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <h2 className="text-[17px] font-extrabold text-foreground">2. Rekening Bank untuk Komisi</h2>
                      <p className="text-xs text-muted-foreground">Rekening tujuan transfer komisi bulanan Anda</p>
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor="bankName">Nama bank *</Label>
                      <Input
                        id="bankName"
                        className={SOFT_INPUT}
                        placeholder="Contoh: BCA, Mandiri, BRI"
                        maxLength={100}
                        value={form.bankName}
                        aria-invalid={Boolean(touched.bankName && fieldErrors.bankName)}
                        onBlur={() => markTouched("bankName")}
                        onChange={(e) => set("bankName", e.target.value)}
                      />
                      {touched.bankName && fieldErrors.bankName && (
                        <p className="text-xs font-medium text-destructive">{fieldErrors.bankName}</p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="bankAccountNo">Nomor rekening *</Label>
                      <Input
                        id="bankAccountNo"
                        className={SOFT_INPUT}
                        inputMode="numeric"
                        placeholder="Contoh: 1234567890"
                        maxLength={25}
                        value={form.bankAccountNo}
                        aria-invalid={Boolean(touched.bankAccountNo && fieldErrors.bankAccountNo)}
                        onBlur={() => markTouched("bankAccountNo")}
                        onChange={(e) => set("bankAccountNo", e.target.value.replace(/\D/g, ""))}
                      />
                      {touched.bankAccountNo && fieldErrors.bankAccountNo && (
                        <p className="text-xs font-medium text-destructive">{fieldErrors.bankAccountNo}</p>
                      )}
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="bankAccountName">Nama pemilik rekening *</Label>
                      <Input
                        id="bankAccountName"
                        className={SOFT_INPUT}
                        placeholder="Sesuai buku tabungan / rekening"
                        maxLength={100}
                        value={form.bankAccountName}
                        aria-invalid={Boolean(touched.bankAccountName && fieldErrors.bankAccountName)}
                        onBlur={() => markTouched("bankAccountName")}
                        onChange={(e) => set("bankAccountName", e.target.value)}
                      />
                      {touched.bankAccountName && fieldErrors.bankAccountName && (
                        <p className="text-xs font-medium text-destructive">{fieldErrors.bankAccountName}</p>
                      )}
                    </div>

                    <div className="space-y-1.5 sm:col-span-2">
                      <Label htmlFor="salesPlan">Bagaimana Anda akan memperkenalkan NexKop? (opsional)</Label>
                      <Textarea
                        id="salesPlan"
                        rows={3}
                        className={SOFT_INPUT}
                        placeholder="Ceritakan singkat jaringan koperasi atau pendekatan Anda..."
                        value={form.salesPlan}
                        maxLength={1000}
                        onChange={(e) => set("salesPlan", e.target.value)}
                      />
                    </div>
                  </div>

                  {/* Honeypot: invisible to people and assistive tech */}
                  <div aria-hidden="true" style={{ position: "absolute", left: "-10000px" }}>
                    <label htmlFor="website">Website</label>
                    <input
                      id="website"
                      tabIndex={-1}
                      autoComplete="off"
                      value={form.website}
                      onChange={(e) => set("website", e.target.value)}
                    />
                  </div>
                </section>

                {/* Terms + Submit */}
                <section className={cn(ELEVATED_CARD, "space-y-4 p-6")}>
                  <label
                    htmlFor="acceptTerms"
                    className="flex cursor-pointer items-start gap-3 text-sm leading-relaxed text-muted-foreground"
                  >
                    <input
                      id="acceptTerms"
                      type="checkbox"
                      checked={form.acceptTerms}
                      onChange={(e) => set("acceptTerms", e.target.checked)}
                      className="mt-1 h-4 w-4 shrink-0 rounded border-border accent-[hsl(var(--brand))]"
                    />
                    <span>
                      Saya menyetujui syarat dan ketentuan program mitra NexKop serta pemrosesan data pribadi saya untuk
                      keperluan verifikasi dan pembayaran komisi.
                    </span>
                  </label>

                  {problems.length > 0 && (
                    <ul
                      role="alert"
                      className="list-disc space-y-1 rounded-[12px] border border-destructive/30 bg-destructive/[0.07] py-3 pl-8 pr-4 text-sm text-destructive"
                    >
                      {problems.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  )}

                  {error && (
                    <p
                      role="alert"
                      className="rounded-[12px] border border-destructive/30 bg-destructive/[0.07] px-4 py-3 text-sm font-medium text-destructive"
                    >
                      {error}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <ShieldCheck className="h-4 w-4 text-success" aria-hidden="true" />
                      Data dilindungi dan hanya dilihat tim NexKop
                    </span>
                    <Button
                      size="lg"
                      type="submit"
                      disabled={pending || !isFormValid}
                      className={cn(
                        INTERACTIVE_BTN,
                        "min-h-12 gap-2 rounded-full bg-[hsl(var(--brand))] px-7 text-white shadow-md hover:bg-[hsl(var(--brand))]/90"
                      )}
                    >
                      {pending ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          Mengirim…
                        </>
                      ) : (
                        <>
                          Kirim pendaftaran
                          <ArrowRight className="h-4 w-4" aria-hidden="true" />
                        </>
                      )}
                    </Button>
                  </div>
                </section>
              </fieldset>
            </form>
          </>
        )}
      </main>
    </MarketingShell>
  );
}

export default PartnerApplyPage;
