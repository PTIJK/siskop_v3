import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { BillingCycle } from "@siskop/types";
import {
  ArrowUpRight,
  BookOpenCheck,
  FileBarChart2,
  HandCoins,
  PiggyBank,
  RefreshCw,
  Store,
  Users
} from "lucide-react";
import { track } from "@/lib/analytics";
import { MarketingShell } from "../components/MarketingShell";
import { LandingHeroShowcase } from "../components/LandingHeroShowcase";
import { LandingPackageCard } from "../components/LandingPackageCard";
import { Faq, LastUpdated, PricingTable } from "../components/LandingSeo";
import { Button } from "@/components/ui/button";
import { HelpHint } from "@/components/shared/HelpHint";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage, unitNames, usePublicPricing } from "../api";
import { DEMO_PUBLIC_PRICING } from "../demoPricing";
import { formatTaxRate, recalledReferral, referralLink, rememberReferral } from "../registration";
import "../landing.css";

const valuePillars = [
  {
    num: "01 · AKUNTANSI OTOMATIS",
    title: "Satu Data, Tanpa Input Ganda",
    text: "Setiap setor simpanan, pencairan pinjaman, dan transaksi kasir otomatis membentuk jurnal buku besar yang rapi dan seimbang."
  },
  {
    num: "02 · KENDALI RISIKO",
    title: "Pantau Kualitas KOL Lebih Cepat",
    text: "Pengurus langsung melihat pinjaman menunggak, rasio NPL, dan prioritas penagihan harian tanpa menunggu rekap akhir bulan."
  },
  {
    num: "03 · KEPATUHAN REGULASI",
    title: "Laporan Siap RAT dan Audit Kemenkop",
    text: "Neraca, Laba Rugi, Arus Kas, pembagian SHU, hingga indikator kesehatan koperasi dan BMPP tersusun otomatis dari transaksi harian."
  }
] as const;

const bentoModules = [
  {
    icon: Users,
    title: "Anggota dan Verifikasi NIK",
    text: "Profil anggota, dokumen kependudukan, nomor anggota, dan riwayat transaksi tersimpan rapi di satu tempat."
  },
  {
    icon: PiggyBank,
    title: "Simpanan Tertata",
    text: "Kelola simpanan pokok, wajib, sukarela, dan berjangka lengkap dengan mutasi rekening koran otomatis."
  },
  {
    icon: HandCoins,
    title: "Pinjaman dan Kolektibilitas",
    text: "Simulasi bunga flat atau efektif, jadwal angsuran otomatis, pantauan KOL, serta pencatatan kolektor lapangan."
  },
  {
    icon: BookOpenCheck,
    title: "Pembukuan dan Tutup Buku",
    text: "Chart of Account standar koperasi, jurnal otomatis, jurnal manual, hingga proses tutup buku bulanan dan tahunan."
  },
  {
    icon: Store,
    title: "Multi Unit Usaha dan Kasir",
    text: "Jalankan unit toko, pasar, atau jasa dalam satu sistem dengan laporan konsolidasi lintas unit secara otomatis."
  },
  {
    icon: FileBarChart2,
    title: "Laporan Regulasi dan SHU",
    text: "Ekspor Neraca, Laba Rugi, Arus Kas, perhitungan SHU anggota, dan ringkasan audit Kemenkop dalam sekali klik."
  }
] as const;

const onboardingSteps = [
  [
    "Pilih Paket dan Periode",
    "Tentukan paket sesuai jumlah anggota dan unit usaha koperasi Anda, atau mulai dari Trial 3 hari."
  ],
  [
    "Lengkapi Data Badan Hukum",
    "Masukkan profil koperasi, nomor badan hukum, dan buat akun pengurus utama secara daring."
  ],
  [
    "Ruang Kerja Siap Digunakan",
    "Setelah disetujui admin platform, ruang kerja koperasi langsung aktif beserta COA standar siap pakai."
  ]
] as const;

export default function LandingPage() {
  const container = useRef<HTMLElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const [search] = useSearchParams();
  const isDemoPricing = import.meta.env.DEV && search.get("demo") === "1";
  const catalog = usePublicPricing();
  const catalogData = isDemoPricing ? DEMO_PUBLIC_PRICING : catalog.data;
  const catalogPending = isDemoPricing ? false : catalog.isPending;
  const catalogError = isDemoPricing ? false : catalog.isError;
  const taxRate = formatTaxRate(catalogData?.settings.taxRate ?? null);
  const enabledCycles = catalogData?.settings.enabledCycles ?? [];
  const yearlyBilling = enabledCycles.includes("YEARLY");
  const packages = catalogData?.packages.filter((pkg) => !pkg.isCustom) ?? [];
  const paidPackages = packages.filter((pkg) => pkg.code !== "free");
  const trialPackage = packages.find((pkg) => pkg.code === "free") ?? null;
  const activeCycle: BillingCycle = enabledCycles.includes("YEARLY")
    ? "YEARLY"
    : (enabledCycles[0] ?? "MONTHLY");
  const linkedRef = search.get("ref")?.trim() || null;

  // Read in an effect, not during render: the prerendered HTML has no URL or localStorage to read from.
  const [referralCode, setReferralCode] = useState<string | null>(null);
  useEffect(() => {
    if (linkedRef && linkedRef.length <= 30) rememberReferral(linkedRef);
    setReferralCode(linkedRef && linkedRef.length <= 30 ? linkedRef : recalledReferral());
  }, [linkedRef]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.08 }
    );
    container.current?.querySelectorAll(".reveal").forEach((element) => observer.observe(element));

    const onScroll = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const ratio = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      if (progressRef.current) progressRef.current.style.transform = `scaleX(${ratio})`;
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  return (
    <MarketingShell landing>
      <div ref={progressRef} className='lp-scroll-progress' aria-hidden='true' />
      <main id='main-content' ref={container} className='landing'>
        {/* Hero */}
        <section className='lp-hero content-width' aria-labelledby='hero-title'>
          <span className='lp-kicker'>
            <i aria-hidden='true' /> Sistem Operasional Koperasi
          </span>
          <h1 id='hero-title'>
            Satu Ruang Kerja untuk Seluruh <span className='lp-accent'>Operasional Koperasi</span> Anda.
          </h1>
          <p className='lp-sub'>
            Kelola data anggota, simpanan, pinjaman, pembukuan otomatis, hingga laporan kepatuhan Kemenkop dalam satu tempat. Pengurus bekerja lebih rapi dan direksi mengambil keputusan lebih cepat.
          </p>
          <div className='lp-actions'>
            <Button asChild size='lg' className='lp-btn-primary'>
              <a
                href='#paket'
                onClick={() => track("cta_pricing_click", { location: "hero", label: "mulai_sekarang" })}
              >
                Lihat Paket Harga <ArrowUpRight className='lp-btn-arrow' />
              </a>
            </Button>
            <a className='lp-ghost' href='#fitur'>
              Pelajari Modul
            </a>
          </div>
          <p className='lp-micro'>
            Sudah mendaftar?{" "}
            <Link className='underline underline-offset-4' to='/login'>
              Masuk
            </Link>
          </p>

          <div className='lp-coop-strip' aria-label='Jenis koperasi yang didukung'>
            {Object.entries(unitNames).map(([type, name]) => (
              <span key={type}>{name}</span>
            ))}
          </div>

          <LandingHeroShowcase />
        </section>

        {/* Value Strip */}
        <section id='keunggulan' className='lp-values-section'>
          <div className='content-width lp-value-grid reveal'>
            {valuePillars.map((item) => (
              <article key={item.num} className='lp-value-item'>
                <span className='lp-value-num'>{item.num}</span>
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </article>
            ))}
          </div>
        </section>

        {/* Core Modules Bento */}
        <section id='fitur' className='lp-bento content-width' aria-labelledby='fitur-title'>
          <div className='lp-heading reveal'>
            <span className='lp-kicker'>
              <i aria-hidden='true' /> Modul Terintegrasi
            </span>
            <h2 id='fitur-title'>Semua Kebutuhan Koperasi dalam Satu Platform.</h2>
            <p>
              Cocok untuk koperasi simpan pinjam maupun koperasi dengan beberapa unit usaha. Aktifkan modul sesuai kebutuhan Anda.
            </p>
          </div>
          <div className='bento-grid'>
            {bentoModules.map(({ icon: Icon, title, text }) => (
              <article key={title} className='bento-card reveal'>
                <span className='bento-icon'>
                  <Icon aria-hidden='true' />
                </span>
                <h3>{title}</h3>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </section>

        {/* Pricing Section (Connected to /api/public/pricing) */}
        <section id='paket' className='catalog-section pricing-catalog' aria-labelledby='pricing-title'>
          <div className='pricing-content'>
            <div className='pricing-heading'>
              <span className='pricing-kicker'>
                <i aria-hidden='true' /> HARGA
              </span>
              <h2 id='pricing-title'>Dapatkan Penawaran Terbaik untuk Koperasi Anda.</h2>
              <p>
                Tersedia pilihan tagihan bulanan maupun tahunan. Pembayaran tahunan hanya 10× biaya bulanan (hemat 2 bulan).
              </p>
            </div>
            {catalogPending ? (
              <div className='catalog-loading' role='status' aria-label='Memuat paket'>
                <Skeleton className='h-64 w-full rounded-2xl' />
              </div>
            ) : catalogError ? (
              <div className='catalog-empty' role='alert'>
                <h3>Paket belum dapat dimuat.</h3>
                <p>{errorMessage(catalog.error)}</p>
                <Button variant='outline' onClick={() => void catalog.refetch()}>
                  <RefreshCw /> Coba lagi
                </Button>
              </div>
            ) : packages.length === 0 || !catalogData ? (
              <div className='catalog-empty'>
                <h3>Paket sedang disiapkan.</h3>
                <p>Silakan kunjungi kembali untuk melihat paket yang tersedia.</p>
              </div>
            ) : (
              <>
                {paidPackages.length > 0 && (
                  <div className='pricing-grid'>
                    {paidPackages.map((pkg) => (
                      <LandingPackageCard
                        key={pkg.code}
                        pkg={pkg}
                        catalog={catalogData}
                        cycle={activeCycle}
                        referralCode={referralCode}
                      />
                    ))}
                  </div>
                )}

                {(taxRate || yearlyBilling) && (
                  <div className='pricing-tax-note'>
                    <span>{taxRate ? "Harga belum termasuk PPN" : "Rincian tagihan"}</span>
                    <HelpHint label='Rincian PPN dan tagihan' className='min-h-11 min-w-11'>
                      {taxRate && <p>PPN {taxRate} ditambahkan pada tagihan.</p>}
                      {yearlyBilling && <p>Paket tahunan dibayar sekali untuk 12 bulan.</p>}
                    </HelpHint>
                  </div>
                )}

                <PricingTable packages={packages} features={catalogData.features} />

                {trialPackage && (
                  <div className='pricing-trial-banner'>
                    <div className='pricing-trial-copy'>
                      <h3>Coba NexCoop gratis selama 3 hari.</h3>
                      <p>
                        {(trialPackage.limits.members ?? 50).toLocaleString("id-ID")} anggota · 1 pengguna (staf/pengurus) ·{" "}
                        {(trialPackage.limits.savingTypes ?? 2).toLocaleString("id-ID")} jenis simpanan dan{" "}
                        {(trialPackage.limits.loanTypes ?? 2).toLocaleString("id-ID")} jenis pinjaman. Uji coba gratis 3
                        hari setelah pendaftaran uji coba atau demo disetujui.
                      </p>
                    </div>
                    <Button asChild size='lg' className='pricing-trial-cta'>
                      <Link
                        to={referralLink(`/register?package=${encodeURIComponent(trialPackage.code)}&cycle=${activeCycle.toLowerCase()}`, referralCode)}
                        onClick={() =>
                          track("cta_signup_click", {
                            location: "pricing_trial_banner",
                            label: "mulai_trial_gratis",
                            package: trialPackage.code,
                            cycle: activeCycle
                          })
                        }
                      >
                        Mulai trial gratis
                      </Link>
                    </Button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>

        {/* How to Start */}
        <section id='cara-bergabung' className='how-section content-width reveal'>
          <div className='lp-heading'>
            <span className='lp-kicker'>
              <i aria-hidden='true' /> Cara Memulai
            </span>
            <h2>Aktif dalam Tiga Langkah Sederhana.</h2>
            <p>Tanpa instalasi server yang rumit. Tim kami siap mendampingi migrasi data awal koperasi Anda.</p>
          </div>
          <ol className='lp-steps-grid'>
            {onboardingSteps.map(([title, description], index) => (
              <li key={title} className='lp-step-card'>
                <span className='step-number'>0{index + 1}</span>
                <h3>{title}</h3>
                <p>{description}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Partner Referral */}
        <section id='mitra' className='lp-partner content-width reveal' aria-labelledby='partner-title'>
          <div className='lp-partner-card'>
            <div className='lp-partner-copy'>
              <span className='lp-kicker'>
                <i aria-hidden='true' /> Program Mitra
              </span>
              <h2 id='partner-title'>Kenal koperasi yang butuh sistem lebih rapi?</h2>
              <p>
                Bergabung sebagai mitra referral NexCoop. Bagikan kode mitra Anda dan dapatkan komisi berulang dari setiap koperasi yang berlangganan.
              </p>
            </div>
            <Button asChild size='lg' className='lp-btn-dark'>
              <Link
                to='/mitra'
                onClick={() => track("cta_signup_click", { location: "partner", label: "daftar_jadi_mitra" })}
              >
                Daftar Jadi Mitra <ArrowUpRight className='lp-btn-arrow' />
              </Link>
            </Button>
          </div>
        </section>

        <Faq />

        {/* Final Obsidian CTA Banner */}
        <section className='lp-cta-wrap content-width reveal' aria-labelledby='cta-title'>
          <div className='lp-cta-banner'>
            <span className='lp-kicker lp-kicker-light'>
              <i aria-hidden='true' /> Mulai Sekarang
            </span>
            <h2 id='cta-title'>Siap Membawa Koperasi Anda Naik Kelas?</h2>
            <p>Coba seluruh alur kerja NexCoop gratis selama 3 hari setelah persetujuan admin platform.</p>
            <Button asChild size='lg' className='lp-btn-primary'>
              <a
                href='#paket'
                onClick={() => track("cta_pricing_click", { location: "cta", label: "temukan_paket" })}
              >
                Mulai Trial Gratis <ArrowUpRight className='lp-btn-arrow' />
              </a>
            </Button>
          </div>
        </section>
        <LastUpdated />
      </main>
    </MarketingShell>
  );
}
