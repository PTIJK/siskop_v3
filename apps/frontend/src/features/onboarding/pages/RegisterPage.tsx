import { useTenantAccessConfig } from "@/features/tenant-access/api";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { AuthenticatorCancelled, useAuthenticator } from "../components/useAuthenticator";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowLeft, ArrowRight, BadgeCheck, Check, Circle, Loader2 } from "lucide-react";
import { COOPERATIVE_REGISTRY_SOURCES, displayReferralCode, matchesCooperativeRegistry, PROVINCES, provinceName, type CooperativeRegistryMatch } from "@siskop/types";
import type { PricingQuote, PricingSelection, PublicPricingCatalog, RegistrationStatus } from "@siskop/types";
import { MarketingShell } from "../components/MarketingShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { NativeSelect } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { DocumentAutofill } from "../components/DocumentAutofill";
import { PackagePicker, QuoteSummary } from "../components/PackagePicker";
import { track } from "@/lib/analytics";
import { errorMessage, onboardingApi, pricingApi, usePublicPricing, useReferralCheck } from "../api";
import { clearFirebaseIdentity, firebaseError } from "../firebase";
import {
  activationMessage,
  buildRegistration,
  normalizeRegistrationNo,
  packagesForBillingCycle,
  parseDeepLink,
  recalledReferral,
  rememberReferral,
  registrationBillingCycle,
  requiredCustomFeatures,
  startingSelection,
  stepProblems,
  typeFromCooperativeName,
  unitAllowed,
  UNIT_CHOICES,
  type RegistrationForm,
  type UnitChoiceType
} from "../registration";

const STEPS = ["Data koperasi", "Akun pengurus", "Konfirmasi"] as const;
const STEP_COPY = [
  { title: "Daftarkan koperasi Anda", description: "Isi data sesuai dokumen koperasi. Anda bisa mulai dari foto sertifikat NIK." },
  { title: "Siapkan akun pengurus", description: "Lengkapi identitas pengurus dan buat kata sandi akun NexKop." },
  { title: "Periksa sebelum mendaftar", description: "Tinjau data koperasi, akun pengurus, dan paket yang Anda pilih." }
] as const;
type Step = 1 | 2 | 3;
type RegistryCheck = { status: "checking" | "unavailable" } | { status: "checked"; match: CooperativeRegistryMatch | null };

const EMPTY: RegistrationForm = {
  tenantName: "",
  registrationNo: "",
  type: "KONVENSIONAL",
  address: "",
  province: "",
  city: "",
  unitType: "KSP",
  adminName: "",
  email: "",
  password: "",
  confirmPassword: "",
  referralCode: ""
};

const PASSWORD_VARIETY_TIPS = [
  { label: "Huruf besar", pattern: /\p{Lu}/u },
  { label: "Huruf kecil", pattern: /\p{Ll}/u },
  { label: "Angka", pattern: /\p{Nd}/u },
  { label: "Simbol", pattern: /[\p{P}\p{S}]/u }
] as const;

function PasswordCheck({ label, met }: { label: string; met: boolean }) {
  const Icon = met ? Check : Circle;
  return (
    <li className={met ? "password-check text-success" : "password-check text-muted-foreground"}>
      <Icon aria-hidden='true' size={15} />
      <span role='status'>
        <span className='sr-only'>{met ? "Terpenuhi. " : "Belum terpenuhi. "}</span>
        {label}
      </span>
    </li>
  );
}

function WizardSteps({ active }: { active: number }) {
  return (
    <ol className='wizard-steps' aria-label='Langkah pendaftaran'>
      {STEPS.map((label, i) => (
        <li key={label} aria-current={active === i + 1 ? "step" : undefined} data-done={active > i + 1 || undefined}>
          <span>{i + 1}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}

function Wizard({ catalog, link, native }: { catalog: PublicPricingCatalog; link: ReturnType<typeof parseDeepLink>; native: boolean }) {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>(1);
  const [form, setForm] = useState<RegistrationForm>(() => ({ ...EMPTY, referralCode: displayReferralCode(link.referralCode ?? recalledReferral()) }));
  const [referralOpen, setReferralOpen] = useState(() => Boolean(form.referralCode));
  const [typeChosen, setTypeChosen] = useState(false);
  const [cooperativeKind, setCooperativeKind] = useState<"KSP" | "KSU">("KSP");
  const [cooperativeNik, setCooperativeNik] = useState("");
  const [cooperativeNikTouched, setCooperativeNikTouched] = useState(false);
  const [registryCheck, setRegistryCheck] = useState<RegistryCheck | null>(null);
  const registryRequest = useRef<AbortController | null>(null);
  const [nik, setNik] = useState("");
  const [nikTouched, setNikTouched] = useState(false);
  const [returnToConfirmation, setReturnToConfirmation] = useState(false);
  const referral = useReferralCheck(form.referralCode);
  useEffect(() => {
    if (link.referralCode) rememberReferral(link.referralCode);
  }, [link.referralCode]);
  const [selection, setSelection] = useState<PricingSelection>(() => startingSelection(catalog, link));
  const [problems, setProblems] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const [emailChallenge, setEmailChallenge] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [sendingCode, setSendingCode] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const problemSummary = useRef<HTMLUListElement>(null);
  const nikInvalid = nik !== "" && !/^\d{16}$/.test(nik);
  const cooperativeNikValid = /^\d{13}$/.test(cooperativeNik);
  const registryRecord = registryCheck?.status === "checked" ? registryCheck.match : null;
  const registryVerified = registryRecord && matchesCooperativeRegistry(registryRecord, form.tenantName, form.registrationNo);
  const cooperativeNikInvalid = cooperativeNikTouched && cooperativeNik !== "" && !cooperativeNikValid;
  const registryPending = registryCheck?.status === "checking";
  const registrySource = COOPERATIVE_REGISTRY_SOURCES[registryRecord?.source ?? "ODS"];
  const registryMessage = registryVerified ? `Identitas cocok dengan ${registrySource}`
    : registryPending ? "Memeriksa NIK koperasi…"
      : registryRecord ? `Nama atau nomor badan hukum berbeda dari ${registrySource}.`
        : registryCheck ? "Pemeriksaan NIK belum berhasil. Anda tetap bisa lanjut daftar." : "";
  const copy = STEP_COPY[step - 1]!;

  useEffect(() => {
    if (problems.length) problemSummary.current?.focus();
  }, [problems]);
  useEffect(() => () => registryRequest.current?.abort(), []);

  function changeCooperativeNik(value: string) {
    registryRequest.current?.abort();
    setCooperativeNik(value);
    setRegistryCheck(null);
  }

  async function checkCooperativeNik(nik: string, photo?: { tenantName?: string; registrationNo?: string }) {
    registryRequest.current?.abort();
    const controller = new AbortController();
    registryRequest.current = controller;
    setRegistryCheck({ status: "checking" });
    try {
      const { match } = await onboardingApi<{ match: CooperativeRegistryMatch | null }>(
        "/cooperative-registry", { nik }, controller.signal
      );
      if (controller.signal.aborted) return;
      setRegistryCheck({ status: "checked", match });
      if (match) setForm((previous) => ({
        ...previous,
        tenantName: !previous.tenantName.trim() || previous.tenantName === photo?.tenantName ? match.name : previous.tenantName,
        registrationNo: !previous.registrationNo.trim() || previous.registrationNo === photo?.registrationNo
          ? normalizeRegistrationNo(match.registrationNo) : previous.registrationNo
      }));
    } catch {
      if (!controller.signal.aborted) setRegistryCheck({ status: "unavailable" });
    } finally {
      if (registryRequest.current === controller) registryRequest.current = null;
    }
  }

  const set = <K extends keyof RegistrationForm>(key: K, value: RegistrationForm[K]) => setForm((f) => ({ ...f, [key]: value }));
  const inferredType = typeFromCooperativeName(form.tenantName);
  const operationType = typeChosen ? form.type : inferredType;

  const body = { ...selection, featureKeys: selection.featureKeys ?? [] };
  const quote = useQuery({
    queryKey: ["public-quote", body],
    queryFn: () => pricingApi<PricingQuote>("/quote", body),
    enabled: selection.packageCode !== "",
    retry: false
  });
  const chosen = catalog.packages.find((p) => p.code === selection.packageCode);
  const periodLabel = selection.billingCycle === "MONTHLY" ? "Bulanan" : "Tahunan";

  function changeUnit(type: UnitChoiceType) {
    set("unitType", type);
    if (chosen?.isCustom) {
      const wanted = requiredCustomFeatures(type);
      setSelection({ ...selection, featureKeys: [...new Set([...(selection.featureKeys ?? []), ...wanted])] });
    }
  }

  function go(next: Step) {
    if (next !== 1 && registryRequest.current) {
      registryRequest.current.abort();
      setRegistryCheck(null);
    }
    setProblems([]);
    setError("");
    setStep(next);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start" });
    });
  }

  const authenticator = useAuthenticator();

  async function sendEmailCode() {
    if (sendingCode) return;
    setSendingCode(true);
    setError("");
    try {
      const reply = await onboardingApi<{ challenge: string }>("/registration-email", { email: form.email.trim() });
      setEmailChallenge(reply.challenge);
      setEmailCode("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSendingCode(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const features = { effectiveFeatures: quote.data?.effectiveFeatures ?? [] };
    if (step !== 3) {
      const found = stepProblems(step === 1 ? 1 : 4, form, features);
      if (step === 1 && cooperativeNik && !cooperativeNikValid) {
        setCooperativeNikTouched(true);
        found.unshift("Masukkan 13 digit NIK koperasi atau kosongkan kolom ini.");
      }
      if (step === 2 && native) {
        if (!emailChallenge || !/^[A-F0-9]{12}$/i.test(emailCode.trim())) found.push("Kirim dan masukkan kode verifikasi email.");
        if (new TextEncoder().encode(form.password).length > 72) found.push("Kata sandi terlalu panjang.");
      }
      if (step === 2 && nikInvalid) found.unshift("Masukkan 16 digit NIK pengurus atau kosongkan kolom ini.");
      if (found.length) setProblems(found);
      else {
        go(returnToConfirmation || step === 2 ? 3 : 2);
        setReturnToConfirmation(false);
      }
      return;
    }
    if (!quote.data || quote.isError || quote.isFetching || !unitAllowed(form.unitType, features.effectiveFeatures)) return;
    setError("");
    setPending(true);
    submitting.current = true;
    try {
      const proof = native
        ? { email: form.email.trim(), password: form.password, challenge: emailChallenge, code: emailCode.trim() }
        : await authenticator.token("password", form.email.trim(), form.password, true);
      const registration = await onboardingApi<RegistrationStatus>("/register", {
        ...buildRegistration({ ...form, type: operationType }, selection, proof),
        ...(cooperativeNik ? { cooperativeNik } : {}),
        cooperativeKind,
        ...(nik ? { adminNik: nik } : {})
      });
      track("form_submit", { form: "register", package: selection.packageCode });
      navigate("/checkout", { replace: true, state: { tenantId: registration.tenantId } });
    } catch (err) {
      if (!(err instanceof AuthenticatorCancelled)) setError(firebaseError(err) ?? errorMessage(err));
    } finally {
      if (!native) await clearFirebaseIdentity();
      setPending(false);
      submitting.current = false;
    }
  }

  const free = quote.data !== undefined && Number(quote.data.total) === 0;
  const compatible = quote.data && unitAllowed(form.unitType, quote.data.effectiveFeatures);
  const unit = UNIT_CHOICES.find((u) => u.type === form.unitType);
  const quoteDetails = (
    <>
      <QuoteSummary quote={quote.data} taxRate={catalog.settings.taxRate} loading={quote.isFetching} compact={step === 3} />
      {quote.isError ? <div><p className='form-error' role='alert'>{errorMessage(quote.error)}</p><Button type='button' variant='outline' onClick={() => void quote.refetch()}>Hitung ulang tagihan</Button></div> : null}
      {quote.data ? <p className='payment-note'>{activationMessage(selection.packageCode, !free)}</p> : null}
    </>
  );
  const editDetails = (next: 1 | 2) => {
    setReturnToConfirmation(true);
    go(next);
  };

  return (
    <div className={step === 3 ? "registration-grid registration-confirmation" : "registration-grid"}>
      {authenticator.dialog}
      <div className='registration-panel'>
        <WizardSteps active={step} />
        <h1 ref={heading} tabIndex={-1}>{copy.title}</h1>
        <p className='page-intro'>{copy.description}</p>
        {step < 3 && chosen ? <p className='registration-plan-note'>Paket {chosen.code === "free" ? chosen.name : `${chosen.name} · ${periodLabel}`}</p> : null}
        <form id='cooperative-registration' onSubmit={submit} className='registration-form' noValidate>
          <fieldset disabled={pending} className='form-fieldset'>
            <legend className='sr-only'>{STEPS[step - 1]}</legend>

            {step === 1 ? (
              <div className='form-fields'>
                <DocumentAutofill kind='cooperative' onRead={(fields) => {
                  const registrationNo = fields.registrationNo && normalizeRegistrationNo(fields.registrationNo);
                  setForm((previous) => ({
                    ...previous,
                    tenantName: fields.tenantName ?? previous.tenantName,
                    registrationNo: registrationNo ?? previous.registrationNo,
                    address: fields.address ?? previous.address,
                    province: fields.province ?? previous.province,
                    city: fields.city ?? previous.city
                  }));
                  if (fields.cooperativeNik) {
                    changeCooperativeNik(fields.cooperativeNik);
                    void checkCooperativeNik(fields.cooperativeNik, { tenantName: fields.tenantName, registrationNo });
                  }
                }} />
                <div className='field field-wide'>
                  <Label htmlFor='cooperative-nik'>NIK koperasi (opsional)</Label>
                  <div className='registry-input'>
                    <Input id='cooperative-nik' inputMode='numeric' autoComplete='off'
                      value={cooperativeNik} aria-describedby={registryCheck ? "cooperative-nik-status" : "cooperative-nik-hint"}
                      aria-invalid={cooperativeNikInvalid}
                      onBlur={() => setCooperativeNikTouched(true)}
                      onChange={(event) => changeCooperativeNik(event.target.value.trim())} />
                    <Button type='button' variant='outline'
                      disabled={!cooperativeNikValid || registryPending}
                      onClick={() => void checkCooperativeNik(cooperativeNik)}>Cek NIK</Button>
                  </div>
                  {!registryCheck && <p id='cooperative-nik-hint' className={cooperativeNikInvalid ? "form-error" : "form-note"}>
                    {cooperativeNikInvalid ? "Gunakan 13 digit angka atau kosongkan kolom ini." : "Gunakan 13 digit dari sertifikat NIK."}
                  </p>}
                  <p id='cooperative-nik-status' className='registry-status' role='status' data-state={registryPending ? "pending" : registryVerified ? "verified" : "warning"}>
                    {registryMessage && <>
                      {registryPending ? <Loader2 className='motion-safe:animate-spin' aria-hidden='true' />
                        : registryVerified ? <BadgeCheck aria-hidden='true' /> : <AlertCircle aria-hidden='true' />}
                      <span>{registryMessage}</span>
                    </>}
                  </p>
                  {registryCheck && !registryPending && !registryVerified ? (
                    <a className='registry-help' href='https://nik.kop.go.id/odsnik/nikd' target='_blank' rel='noopener noreferrer'>Buka ODS Kemenkop</a>
                  ) : null}
                </div>
                <div className='field field-wide'>
                  <Label htmlFor='tenantName'>Nama koperasi</Label>
                  <Textarea id='tenantName' rows={2} className='resize-y' value={form.tenantName} maxLength={150}
                    placeholder='Koperasi Sejahtera Bersama' autoComplete='organization'
                    onChange={(e) => set("tenantName", e.target.value)} />
                </div>
                <div className='field field-wide'>
                  <Label htmlFor='registrationNo'>Nomor badan hukum</Label>
                  <Input id='registrationNo' value={form.registrationNo} maxLength={100}
                    aria-describedby='registration-no-hint' autoCapitalize='characters' spellCheck={false}
                    onChange={(e) => set("registrationNo", e.target.value)}
                    onBlur={(e) => set("registrationNo", normalizeRegistrationNo(e.target.value))} />
                  <p id='registration-no-hint' className='form-note'>Contoh: 7615/BH/II/93 atau AHU-0042968.AH.01.29.2025.</p>
                </div>
                <div className='field field-wide'>
                  <Label htmlFor='address'>Alamat koperasi</Label>
                  <Textarea id='address' rows={3} value={form.address} maxLength={500} placeholder='Tulis alamat lengkap koperasi' autoComplete='street-address' onChange={(e) => set("address", e.target.value)} />
                </div>
                <div className='field'>
                  <Label htmlFor='province'>Provinsi</Label>
                  <NativeSelect id='province' className='[color-scheme:light]' required value={form.province} autoComplete='address-level1' onChange={(e) => set("province", e.target.value)}>
                    <option value='' disabled>Pilih provinsi</option>
                    {PROVINCES.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
                  </NativeSelect>
                </div>
                <div className='field'>
                  <Label htmlFor='city'>Kota/Kabupaten</Label>
                  <Input id='city' required value={form.city} maxLength={100} autoComplete='address-level2' onChange={(e) => set("city", e.target.value)} />
                </div>
                <h2 className='registration-section-title field-wide'>Operasional</h2>
                <fieldset className='field field-wide registration-kind'>
                  <legend>Jenis koperasi</legend>
                  <div className='unit-choices'>
                    <label className='unit-choice'>
                      <strong><input type='radio' name='cooperative-kind' checked={cooperativeKind === "KSP"} onChange={() => { setCooperativeKind("KSP"); changeUnit("KSP"); }} /> KSP</strong>
                      <span>Koperasi Simpan Pinjam</span>
                    </label>
                    <label className='unit-choice'>
                      <strong><input type='radio' name='cooperative-kind' checked={cooperativeKind === "KSU"} onChange={() => setCooperativeKind("KSU")} /> KSU</strong>
                      <span>Koperasi Serba Usaha</span>
                    </label>
                  </div>
                </fieldset>
                {cooperativeKind === "KSU" ? (
                  <div className='field field-wide'>
                    <Label htmlFor='first-unit'>Unit usaha pertama</Label>
                    <NativeSelect id='first-unit' className='[color-scheme:light]' value={form.unitType} onChange={(event) => changeUnit(event.target.value as UnitChoiceType)}>
                      {UNIT_CHOICES.map((choice) => <option key={choice.type} value={choice.type}>{choice.label}</option>)}
                    </NativeSelect>
                    <p className='form-note'>Mulai dengan satu unit. Unit lain dapat ditambahkan setelah koperasi aktif, sesuai cakupan paket.</p>
                  </div>
                ) : null}
                <div className='field field-wide'>
                  <Label htmlFor='type'>Prinsip operasional</Label>
                  <NativeSelect id='type' className='[color-scheme:light]'
                    aria-describedby={!typeChosen && inferredType === "SYARIAH" ? "cooperative-type-hint" : undefined}
                    value={operationType} onChange={(e) => { setTypeChosen(true); set("type", e.target.value as RegistrationForm["type"]); }}>
                    <option value='KONVENSIONAL'>Konvensional</option>
                    <option value='SYARIAH'>Syariah</option>
                  </NativeSelect>
                  {!typeChosen && inferredType === "SYARIAH" && <p id='cooperative-type-hint' className='form-note'>Disarankan dari nama koperasi. Cocokkan dengan dokumen badan hukum.</p>}
                </div>
                <details className='registration-referral field-wide' open={referralOpen}
                  onToggle={(event) => setReferralOpen(event.currentTarget.open)}>
                  <summary>Kode mitra (opsional)</summary>
                  <div className='field'>
                    <Label className='sr-only' htmlFor='referralCode'>Kode mitra</Label>
                    <Input id='referralCode' value={form.referralCode} maxLength={30} placeholder='7K2Q' autoComplete='off' onChange={(e) => set("referralCode", displayReferralCode(e.target.value))} />
                    {form.referralCode.trim() === "" ? null : referral.checking ? (
                      <p className='form-note'>Memeriksa kode…</p>
                    ) : referral.current && referral.data?.valid ? (
                      <p className='form-note' role='status'>Direferensikan oleh {referral.data.partnerName}</p>
                    ) : referral.current && referral.data ? (
                      <p className='form-error' role='alert'>Kode tidak ditemukan atau tidak aktif. Periksa kembali atau kosongkan kolom ini.</p>
                    ) : null}
                  </div>
                </details>
              </div>
            ) : null}

            {step === 2 ? (
              <div className='form-fields'>
                <DocumentAutofill kind='ktp' onRead={(fields) => {
                  if ("adminName" in fields && fields.adminName) set("adminName", fields.adminName);
                  if ("nik" in fields && fields.nik) { setNik(fields.nik); setNikTouched(true); }
                }} />
                <div className='field'>
                  <Label htmlFor='adminName'>Nama pengurus</Label>
                  <Input id='adminName' value={form.adminName} maxLength={100} autoComplete='name' onChange={(e) => set("adminName", e.target.value)} />
                </div>
                <div className='field'>
                  <Label htmlFor='nik'>NIK pengurus (opsional)</Label>
                  <Input id='nik' inputMode='numeric' autoComplete='off' maxLength={16} value={nik}
                    aria-describedby='nik-note' aria-invalid={nikTouched && nikInvalid}
                    onBlur={() => setNikTouched(true)} onChange={(event) => setNik(event.target.value)} />
                  <p id='nik-note' className='form-note'>
                    {nikTouched && nikInvalid ? "NIK harus terdiri dari 16 digit angka." : "Disimpan terenkripsi dan dipakai admin platform untuk memverifikasi pendaftaran."}
                  </p>
                </div>
                <h2 className='registration-section-title field-wide'>Email dan kata sandi</h2>
                <div className='field field-wide'>
                  <Label htmlFor='adminEmail'>Email pengurus</Label>
                  <Input id='adminEmail' type='email' value={form.email} maxLength={254} autoComplete='email' disabled={sendingCode}
                    onChange={(e) => { set("email", e.target.value); setEmailChallenge(""); setEmailCode(""); }} />
                  {native && <Button type='button' variant='outline' disabled={!form.email.trim() || sendingCode} onClick={() => void sendEmailCode()}>
                    {sendingCode ? "Mengirim…" : emailChallenge ? "Kirim ulang kode" : "Kirim kode verifikasi"}
                  </Button>}
                  {native && error && <p role='alert' className='form-error'>{error}</p>}
                </div>
                {native && emailChallenge && <div className='field field-wide'>
                  <Label htmlFor='registration-email-code'>Kode verifikasi dari email</Label>
                  <Input id='registration-email-code' value={emailCode} onChange={e => setEmailCode(e.target.value)}
                    maxLength={12} autoComplete='one-time-code' />
                </div>}
                <div className='field'>
                  <Label htmlFor='password'>Kata sandi</Label>
                  <Input id='password' type='password' value={form.password} autoComplete='new-password'
                    onChange={(e) => set("password", e.target.value)} />
                  {form.password !== "" && (
                    <ul className='grid grid-cols-2 gap-1.5' aria-label='Variasi karakter (opsional)'>
                      {PASSWORD_VARIETY_TIPS.map(({ label, pattern }) => (
                        <PasswordCheck key={label} label={label} met={pattern.test(form.password)} />
                      ))}
                    </ul>
                  )}
                </div>
                <div className='field'>
                  <Label htmlFor='confirmPassword'>Konfirmasi kata sandi</Label>
                  <Input id='confirmPassword' type='password' value={form.confirmPassword} autoComplete='new-password'
                    onChange={(e) => set("confirmPassword", e.target.value)} />
                </div>
              </div>
            ) : null}

            {step === 3 ? (
              <div className='confirmation-details'>
                <section className='confirmation-section' aria-labelledby='review-cooperative'>
                  <div className='confirmation-section-head'>
                    <h2 id='review-cooperative'>Data koperasi</h2>
                    <Button type='button' variant='outline' aria-label='Ubah data koperasi' onClick={() => editDetails(1)}>Ubah</Button>
                  </div>
                  <p className='confirmation-name'>{form.tenantName}</p>
                  {registryVerified ? <p className='registry-status' data-state='verified'><BadgeCheck aria-hidden='true' /> Identitas cocok dengan {registrySource}</p> : null}
                  <dl className='confirmation-facts'>
                    <div><dt>Nomor badan hukum</dt><dd>{form.registrationNo}</dd></div>
                    <div><dt>Prinsip operasional</dt><dd>{operationType === "SYARIAH" ? "Syariah" : "Konvensional"}</dd></div>
                    <div><dt>Jenis koperasi</dt><dd>{cooperativeKind}</dd></div>
                    {cooperativeKind === "KSU" && <div><dt>Unit usaha pertama</dt><dd>{unit?.label}</dd></div>}
                    <div><dt>Provinsi</dt><dd>{provinceName(form.province)}</dd></div>
                    <div><dt>Kota/Kabupaten</dt><dd>{form.city}</dd></div>
                    <div className='confirmation-address'><dt>Alamat koperasi</dt><dd>{form.address}</dd></div>
                  </dl>
                </section>
                <section className='confirmation-section' aria-labelledby='review-admin'>
                  <div className='confirmation-section-head'>
                    <h2 id='review-admin'>Akun pengurus</h2>
                    <Button type='button' variant='outline' aria-label='Ubah akun pengurus' onClick={() => editDetails(2)}>Ubah</Button>
                  </div>
                  <p className='confirmation-name'>{form.adminName}</p>
                  <p className='confirmation-contact'>{form.email}</p>
                </section>
                <section className='confirmation-section' aria-labelledby='review-edit-package'>
                  <div className='confirmation-section-head'>
                    <h2 id='review-edit-package'>Pilih paket</h2>
                  </div>
                  <PackagePicker catalog={catalog} selection={selection} onChange={setSelection} unitType={form.unitType} disabled={pending} />
                </section>
              </div>
            ) : null}
          </fieldset>

          {problems.length > 0 ? (
            <ul className='form-error' role='alert' ref={problemSummary} tabIndex={-1}>
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}
          {step < 3 && <>
            <div className='wizard-nav'>
              {step === 2 && !returnToConfirmation && <Button type='button' variant='outline' size='lg' onClick={() => go(1)}>
                <ArrowLeft /> Kembali
              </Button>}
              <Button type='submit' size='lg'>
                {returnToConfirmation ? "Simpan dan kembali ke konfirmasi" : step === 1 ? "Lanjut ke akun pengurus" : "Periksa pendaftaran"} <ArrowRight />
              </Button>
            </div>
            <p className='form-note registration-login'>Sudah mendaftar? <Link to='/login'>Masuk</Link></p>
          </>}
        </form>
      </div>

      <aside className='registration-aside'>
        {step === 3 ? <section className='confirmation-summary' aria-labelledby='confirmation-package'>
          <div className='confirmation-section-head'>
            <h2 id='confirmation-package'>Ringkasan paket</h2>
          </div>
          <div className='confirmation-plan' aria-live='polite'>
            <strong>{chosen?.name}</strong>
            {chosen?.code !== "free" ? <span>{periodLabel}</span> : null}
          </div>
          {quoteDetails}
          {quote.data && !compatible && <p className='form-error' role='alert'>Paket ini belum mendukung unit {unit?.label}. Pilih paket lain atau ubah unit pertama.</p>}
          {error && <p className='form-error' role='alert'>{error}</p>}
          <Button form='cooperative-registration' type='submit' size='lg' className='confirmation-submit'
            disabled={pending || quote.isFetching || quote.isError || !compatible}>
            {pending ? <><Loader2 className='motion-safe:animate-spin' aria-hidden='true' /> Menyiapkan akun…</> :
              <>{free ? "Daftarkan koperasi" : "Daftar dan lihat tagihan"} <ArrowRight aria-hidden='true' /></>}
          </Button>
        </section> : <div className='order-summary'>
          <h2>Ringkasan paket</h2>
          {chosen ? <h3>{chosen.code === "free" ? chosen.name : `${chosen.name} · ${periodLabel}`}</h3> : null}
          {quoteDetails}
        </div>}
      </aside>
    </div>
  );
}

export default function RegisterPage() {
  const [search] = useSearchParams();
  const catalog = usePublicPricing();
  const access = useTenantAccessConfig();
  const availableCatalog = catalog.data && {
    ...catalog.data,
    packages: packagesForBillingCycle(catalog.data, registrationBillingCycle(catalog.data))
  };
  return (
    <MarketingShell>
      <main id='main-content' className='registration content-width'>
        {catalog.isPending || access.isPending ? (
          <Skeleton className='h-96 w-full' />
        ) : catalog.isError || access.isError ? (
          <div className='catalog-empty'>
            <h1>Paket belum dapat dimuat.</h1>
            <p>{errorMessage(catalog.error ?? access.error)}</p>
            <Button onClick={() => { void catalog.refetch(); void access.refetch(); }}>Coba lagi</Button>
          </div>
        ) : !availableCatalog?.packages.length || !availableCatalog.settings.enabledCycles.length ? (
          <div className='catalog-empty'>
            <h1>Pendaftaran belum dibuka</h1>
            <p>Belum ada paket yang tersedia. Silakan cek kembali nanti.</p>
            <Link to='/'>Kembali ke beranda</Link>
          </div>
        ) : (
          <Wizard catalog={availableCatalog} link={parseDeepLink(search, availableCatalog)} native={access.data?.localAccounts === true} />
        )}
      </main>
    </MarketingShell>
  );
}
