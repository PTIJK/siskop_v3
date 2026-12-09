import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  FileImage,
  FileText,
  Film,
  LayoutDashboard,
  Link2,
  Loader2,
  LogOut,
  Megaphone,
  Menu,
  MessageCircle,
  Moon,
  Plus,
  Presentation,
  Sun,
  Wallet,
  X
} from "lucide-react";
import type { PartnerMarketingAsset, ReferralPartnerPortal } from "@siskop/types";
import { displayReferralCode } from "@siskop/types";
import { ApiRequestError } from "@/api/client";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/shared/EmptyState";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";
import type { readRegistrationFields } from "../document-autofill";
import type { RegistrationPhotoProgress } from "../registration-image-reader";
import { partnersApi, rupiah } from "../api";
import { useOnboardingMetadata } from "../metadata";

type SectionId = "beranda" | "koperasi" | "promosi" | "komisi" | "daftar";
type ChartPeriod = "weekly" | "monthly" | "quarterly";

type KoperasiStage =
  | "pending_cmo"
  | "deal_contract"
  | "waiting_payment"
  | "verifying_payment"
  | "active"
  | "inactive";

interface KoperasiItem {
  id: string;
  name: string;
  attributedAt: string;
  stage: KoperasiStage;
  cooperativeType?: string | null;
  memberCount?: number | null;
  address?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  deactivatedAt?: string | null;
  deactivationReason?: string | null;
}

const STAGE_META: Record<KoperasiStage, { label: string; hint: string; variant: "warn" | "info" | "ok" | "bad" }> = {
  pending_cmo: {
    label: "Menunggu Review CMO",
    hint: "Data baru masuk, menunggu persetujuan CMO",
    variant: "warn"
  },
  deal_contract: {
    label: "Proses Deal & Kontrak",
    hint: "Siap diskusi perjanjian kontrak bersama koperasi",
    variant: "info"
  },
  waiting_payment: {
    label: "Menunggu Pembayaran",
    hint: "Invoice sudah dikirim, menunggu transfer koperasi",
    variant: "warn"
  },
  verifying_payment: {
    label: "Verifikasi Pembayaran",
    hint: "Bukti bayar diterima, sedang dicek manual oleh CMO",
    variant: "info"
  },
  active: {
    label: "Aktif",
    hint: "Sistem koperasi sudah berjalan",
    variant: "ok"
  },
  inactive: {
    label: "Non-aktif",
    hint: "Sistem koperasi saat ini tidak aktif",
    variant: "bad"
  }
};

const PAYOUT_STATUS = {
  DRAFT: { label: "Menunggu pembayaran", variant: "warn" },
  PAID: { label: "Dibayar", variant: "ok" },
  CANCELLED: { label: "Dibatalkan", variant: "bad" }
} as const;

function PromoAssetIcon({ category }: { category: string }) {
  switch (category) {
    case "Presentasi":
      return <Presentation className="h-5 w-5 text-orange-500" aria-hidden="true" />;
    case "Video":
      return <Film className="h-5 w-5 text-purple-500" aria-hidden="true" />;
    case "Banner":
      return <FileImage className="h-5 w-5 text-emerald-600" aria-hidden="true" />;
    default:
      return <FileText className="h-5 w-5 text-[hsl(var(--brand))]" aria-hidden="true" />;
  }
}

interface AddKoperasiDraft {
  name: string;
  type: string;
  cooperativeNik: string;
  registrationNo: string;
  address: string;
  province: string;
  city: string;
  staffName: string;
  staffNik: string;
  staffPhone: string;
  staffEmail: string;
}

const EMPTY_DRAFT: AddKoperasiDraft = {
  name: "",
  type: "KSP",
  cooperativeNik: "",
  registrationNo: "",
  address: "",
  province: "",
  city: "",
  staffName: "",
  staffNik: "",
  staffPhone: "",
  staffEmail: ""
};

const KOPERASI_TYPES = [
  { value: "KSP", label: "KSP — Koperasi Simpan Pinjam" },
  { value: "KSPPS", label: "KSPPS — Simpan Pinjam & Pembiayaan Syariah" },
  { value: "KSU", label: "KSU — Koperasi Serba Usaha" },
  { value: "KOPKAR", label: "Koperasi Karyawan" },
  { value: "KONSUMEN", label: "Koperasi Konsumen / Produsen" }
] as const;

const OCR_STAGE_LABELS: Record<RegistrationPhotoProgress["stage"], string> = {
  preparing: "Menyiapkan pembaca foto…",
  reading: "Membaca teks pada foto…",
  checking_table: "Memeriksa data pada dokumen…",
  retrying: "Memeriksa ulang teks…",
  extracting: "Mengisi kolom secara otomatis…"
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_REGEX = /^(?:\+62|62|0)8\d{8,12}$/;
const NAME_REGEX = /^(?=.*[\p{L}])[\p{L}\s'.,-]{2,100}$/u;

const SOFT_CARD =
  "rounded-[16px] border border-border/75 bg-card shadow-[0_2px_8px_rgba(11,27,79,0.04)] transition-all duration-200 ease-out";
const INTERACTIVE_CARD =
  "rounded-[16px] border border-border/75 bg-card shadow-[0_2px_8px_rgba(11,27,79,0.04)] transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-[hsl(var(--brand))]/40 hover:shadow-[0_10px_28px_rgba(11,27,79,0.08)] active:scale-[0.99] motion-reduce:transition-none motion-reduce:hover:translate-y-0";
const SOFT_INPUT =
  "border-border/80 bg-card shadow-[0_1px_2px_rgba(11,27,79,0.03)] transition-colors duration-150 focus-visible:border-[hsl(var(--brand))]";
const INTERACTIVE_BTN =
  "transition-all duration-200 ease-out hover:-translate-y-0.5 active:scale-[0.98] motion-reduce:transition-none motion-reduce:hover:translate-y-0";

const formatDate = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" })
    : "Belum dibayar";

/** Full Indonesian date & time, e.g. "14 Agustus 2026, 14:20". */
function formatHumanDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const dateStr = d.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric"
  });
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${dateStr}, ${hh}:${mm}`;
}

function NexKopBrand() {
  return (
    <span className="inline-flex items-center gap-2 font-extrabold tracking-tight text-foreground">
      <img
        src="/nexcoop-mark.png"
        width={34}
        height={24}
        alt=""
        className="workspace-brand-mark block shrink-0"
      />
      <span className="leading-tight">
        <span className="block text-[17px] tracking-[-0.03em]">NexKop</span>
        <span className="block text-[11px] font-semibold text-muted-foreground">Portal Mitra</span>
      </span>
    </span>
  );
}

/** Minimal OCR button — shows ONLY the button (no surrounding text clutter). */
function OcrButton({
  kind,
  label,
  onRead
}: {
  kind: "cooperative" | "ktp";
  label: string;
  onRead: (fields: ReturnType<typeof readRegistrationFields>) => void;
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
      const fields = await readRegistrationPhoto(file, kind, {
        signal: controller.signal,
        onProgress: (update) => {
          if (current.current === controller) setProgress(update);
        }
      });
      if (controller.signal.aborted || current.current !== controller) return;
      if (Object.values(fields).some(Boolean)) {
        onRead(fields);
        setFeedback("Data dari foto berhasil diisikan.");
      } else {
        setFeedback("Teks belum terbaca. Silakan isi manual.");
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
    <div className="flex flex-wrap items-center gap-3">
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
        className="min-h-11 gap-2 rounded-[10px] border-border/80 bg-card shadow-sm"
        disabled={Boolean(progress)}
        onClick={() => inputRef.current?.click()}
      >
        <FileImage className="h-4 w-4 text-[hsl(var(--brand))]" aria-hidden="true" />
        {label}
      </Button>
      {feedback && <span className="text-xs font-medium text-muted-foreground">{feedback}</span>}

      <Dialog open={Boolean(progress)} onOpenChange={(open) => { if (!open && progress) cancel(); }}>
        <DialogContent onInteractOutside={(e) => e.preventDefault()}>
          <DialogHeader>
            <DialogTitle>{kind === "ktp" ? "Membaca foto KTP" : "Membaca foto dokumen"}</DialogTitle>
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

/** Full-width smooth Growth line graph card. */
function FullWidthGrowthCard({ referrals }: { referrals: KoperasiItem[] }) {
  const [period, setPeriod] = useState<ChartPeriod>("monthly");
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const buckets = useMemo(() => {
    const now = new Date();
    const list: { key: string; label: string; count: number; active: number }[] = [];

    if (period === "weekly") {
      for (let i = 5; i >= 0; i--) {
        const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i * 7);
        const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6);
        const label = `${start.getDate()} ${start.toLocaleDateString("id-ID", { month: "short" })}`;
        const inB = referrals.filter((r) => {
          const t = new Date(r.attributedAt).getTime();
          return t >= start.getTime() && t <= end.getTime() + 86_399_999;
        });
        list.push({
          key: `w-${i}`,
          label,
          count: inB.length,
          active: inB.filter((r) => r.stage === "active").length
        });
      }
    } else if (period === "monthly") {
      for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const label = d.toLocaleDateString("id-ID", { month: "short", year: "2-digit" });
        const inB = referrals.filter((r) => {
          const rd = new Date(r.attributedAt);
          return rd.getFullYear() === d.getFullYear() && rd.getMonth() === d.getMonth();
        });
        list.push({
          key,
          label,
          count: inB.length,
          active: inB.filter((r) => r.stage === "active").length
        });
      }
    } else {
      const currentQ = Math.floor(now.getMonth() / 3);
      for (let i = 3; i >= 0; i--) {
        const totalQ = now.getFullYear() * 4 + currentQ - i;
        const year = Math.floor(totalQ / 4);
        const q = ((totalQ % 4) + 4) % 4;
        const startMonth = q * 3;
        const inB = referrals.filter((r) => {
          const rd = new Date(r.attributedAt);
          return rd.getFullYear() === year && rd.getMonth() >= startMonth && rd.getMonth() <= startMonth + 2;
        });
        list.push({
          key: `Q${q + 1}-${year}`,
          label: `Q${q + 1} ${year}`,
          count: inB.length,
          active: inB.filter((r) => r.stage === "active").length
        });
      }
    }
    return list;
  }, [referrals, period]);

  const cumulative = useMemo(() => {
    let running = 0;
    return buckets.map((b) => {
      running += b.count;
      return { ...b, cumulative: running };
    });
  }, [buckets]);

  const periodTotal = buckets.reduce((sum, b) => sum + b.count, 0);
  const periodLabel = period === "weekly" ? "6 minggu terakhir" : period === "monthly" ? "6 bulan terakhir" : "4 kuartal terakhir";
  const maxCum = Math.max(2, ...cumulative.map((b) => b.cumulative));

  const W = 720;
  const H = 205;
  const padL = 24;
  const padR = 24;
  const padT = 22;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const getX = (i: number) =>
    cumulative.length <= 1 ? padL + plotW / 2 : padL + (i / (cumulative.length - 1)) * plotW;
  const getY = (val: number) => padT + plotH - (val / maxCum) * plotH;

  const pts = cumulative.map((b, i) => ({ x: getX(i), y: getY(b.cumulative) }));

  const smoothLine = pts.reduce((acc, pt, i, arr) => {
    if (i === 0) return `M ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
    const prev = arr[i - 1]!;
    const cx = ((prev.x + pt.x) / 2).toFixed(1);
    return `${acc} C ${cx} ${prev.y.toFixed(1)}, ${cx} ${pt.y.toFixed(1)}, ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
  }, "");

  const smoothArea =
    pts.length > 0
      ? `${smoothLine} L ${pts[pts.length - 1]!.x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pts[0]!.x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";

  const hovered = hoveredIdx !== null ? cumulative[hoveredIdx] : null;
  const hoveredX = hoveredIdx !== null ? getX(hoveredIdx) : 0;
  const tooltipLeftPct = hoveredIdx !== null ? Math.min(82, Math.max(18, (hoveredX / W) * 100)) : 50;

  return (
    <Card className={cn(SOFT_CARD, "overflow-hidden")}>
      <CardContent className="space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-[18px] font-extrabold tracking-tight text-foreground">Pertumbuhan Koperasi</h2>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-2.5 py-0.5 text-xs font-extrabold tabular-nums text-[hsl(var(--brand))]">
                <span className="h-2 w-2 rounded-full bg-[hsl(var(--brand))]" aria-hidden="true" />
                {periodTotal} koperasi ({periodLabel})
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">Akumulasi koperasi yang berhasil Anda capai</p>
          </div>

          <div
            className="inline-flex rounded-[10px] border border-border/75 bg-muted/50 p-1"
            role="group"
            aria-label="Periode grafik pertumbuhan"
          >
            {(
              [
                ["weekly", "Mingguan"],
                ["monthly", "Bulanan"],
                ["quarterly", "Kuartalan"]
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setPeriod(id);
                  setHoveredIdx(null);
                }}
                className={cn(
                  "min-h-8 cursor-pointer rounded-[7px] px-3 text-xs font-bold transition-all duration-200",
                  period === id
                    ? "bg-card text-[hsl(var(--brand))] shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full select-none" onMouseLeave={() => setHoveredIdx(null)}>
          {hovered && (
            <div
              className="pointer-events-none absolute top-0 z-10 -translate-x-1/2 rounded-[12px] border border-border/80 bg-popover px-3.5 py-2.5 text-xs shadow-lg transition-all duration-150"
              style={{ left: `${tooltipLeftPct}%` }}
            >
              <p className="font-extrabold text-foreground">{hovered.label}</p>
              <p className="mt-1 text-muted-foreground">
                Total tercapai: <strong className="tabular-nums text-[hsl(var(--brand))]">{hovered.cumulative} koperasi</strong>
              </p>
              <p className="text-muted-foreground">
                Baru periode ini: <strong className="tabular-nums text-foreground">+{hovered.count}</strong>
              </p>
            </div>
          )}

          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="h-[220px] w-full overflow-visible"
            role="img"
            aria-label="Grafik pertumbuhan total koperasi yang dicapai"
          >
            <defs>
              <linearGradient id="mitra-growth-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="hsl(var(--brand))" stopOpacity="0.18" />
                <stop offset="100%" stopColor="hsl(var(--brand))" stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {smoothArea && <path d={smoothArea} fill="url(#mitra-growth-area)" />}

            {hoveredIdx !== null && (
              <line
                x1={hoveredX}
                x2={hoveredX}
                y1={padT}
                y2={padT + plotH}
                stroke="hsl(var(--brand))"
                strokeWidth="1.5"
                strokeDasharray="3 3"
                strokeOpacity="0.4"
              />
            )}

            <path
              d={smoothLine}
              fill="none"
              stroke="hsl(var(--brand))"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {cumulative.map((b, i) => {
              const cx = getX(i);
              const cy = getY(b.cumulative);
              const isActive = hoveredIdx === i;
              const hitW = cumulative.length > 1 ? plotW / (cumulative.length - 1) : plotW;
              return (
                <g
                  key={b.key}
                  className="cursor-pointer"
                  onMouseEnter={() => setHoveredIdx(i)}
                  onFocus={() => setHoveredIdx(i)}
                  tabIndex={0}
                  aria-label={`${b.label}: total ${b.cumulative} koperasi`}
                >
                  <rect x={cx - hitW / 2} y={padT} width={hitW} height={plotH + padB} fill="transparent" />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isActive ? 6.5 : b.count > 0 ? 4.5 : 3.5}
                    fill={isActive ? "hsl(var(--brand))" : "hsl(var(--card))"}
                    stroke="hsl(var(--brand))"
                    strokeWidth="2.5"
                    className="transition-all duration-150"
                  />
                  <text
                    x={cx}
                    y={H - 6}
                    textAnchor="middle"
                    className={cn(
                      "text-[11px] font-semibold transition-colors",
                      isActive ? "fill-foreground font-bold" : "fill-muted-foreground"
                    )}
                  >
                    {b.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </CardContent>
    </Card>
  );
}

function PromoAssetsView({
  shareLink,
  copiedId,
  onCopy
}: {
  shareLink: string;
  copiedId: string | null;
  onCopy: (text: string, id: string) => void;
}) {
  const assetsQuery = useQuery({
    queryKey: ["mitra", "marketing-assets"],
    queryFn: () => partnersApi<PartnerMarketingAsset[]>("/marketing-assets"),
    retry: false
  });

  if (assetsQuery.isPending) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((k) => (
          <Card key={k} className={SOFT_CARD}>
            <CardContent className="space-y-3 p-5">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-9 w-full" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  if (assetsQuery.isError) {
    return (
      <Card className={SOFT_CARD}>
        <CardContent className="flex flex-col items-center py-10 text-center">
          <p className="text-sm font-bold">Bahan promosi belum dapat dimuat.</p>
          <Button variant="outline" size="sm" className="mt-3" onClick={() => void assetsQuery.refetch()}>
            Coba lagi
          </Button>
        </CardContent>
      </Card>
    );
  }

  const items = assetsQuery.data ?? [];
  if (items.length === 0) {
    return (
      <EmptyState
        title="Bahan promosi belum tersedia"
        description="Tim NexKop belum menambahkan bahan promosi. Sementara itu, Anda tetap bisa membagikan tautan referral Anda."
        action={
          shareLink ? (
            <Button
              variant="outline"
              className={cn(INTERACTIVE_BTN, "min-h-10 gap-2 rounded-full border-border/80")}
              onClick={() => onCopy(shareLink, "empty-promo-link")}
            >
              <Copy className="h-4 w-4" aria-hidden="true" />
              {copiedId === "empty-promo-link" ? "Tautan disalin" : "Salin tautan referral"}
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item) => {
        const shareText = `Halo, berikut ${item.title} dari NexKop:\n${item.url}${
          shareLink ? `\n\nTautan pendaftaran koperasi: ${shareLink}` : ""
        }`;
        const waUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

        return (
          <Card key={item.id} className={INTERACTIVE_CARD}>
            <CardContent className="flex h-full flex-col justify-between gap-4 p-5">
              <div className="flex items-start gap-3.5">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent">
                  <PromoAssetIcon category={item.category} />
                </div>
                <div className="min-w-0">
                  <p className="line-clamp-2 text-sm font-bold leading-snug text-foreground">{item.title}</p>
                  <Badge variant="secondary" className="mt-1.5 h-5 px-2 text-[11px]">
                    {item.category}
                  </Badge>
                </div>
              </div>

              <div className="flex items-center gap-2 border-t border-border/60 pt-3">
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(INTERACTIVE_BTN, "h-9 flex-1 gap-1.5 rounded-[10px] border-border/80 text-xs")}
                  onClick={() => onCopy(item.url, item.id)}
                >
                  {copiedId === item.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                      Disalin
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Salin Link
                    </>
                  )}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className={cn(INTERACTIVE_BTN, "h-9 flex-1 gap-1.5 rounded-[10px] border-border/80 text-xs")}
                  asChild
                >
                  <a href={waUrl} target="_blank" rel="noreferrer">
                    <MessageCircle className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                    WhatsApp
                  </a>
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}

export default function PartnerDashboardPage() {
  const query = useQuery({
    queryKey: ["mitra", "dashboard"],
    queryFn: () => partnersApi<ReferralPartnerPortal>("/me"),
    retry: false,
    staleTime: 0,
    gcTime: 0
  });
  const client = useQueryClient();
  const navigate = useNavigate();
  const { theme, toggle: toggleTheme } = useTheme();

  const [section, setSection] = useState<SectionId>("beranda");
  const [statusFilter, setStatusFilter] = useState<"all" | "pending" | "active" | "inactive">("all");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Local newly added koperasi
  const [localReferrals, setLocalReferrals] = useState<KoperasiItem[]>([]);

  // In-dashboard 3-step Add Koperasi state
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3>(1);
  const [draft, setDraft] = useState<AddKoperasiDraft>(EMPTY_DRAFT);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [submittingReferral, setSubmittingReferral] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submittedName, setSubmittedName] = useState<string | null>(null);

  // Selected koperasi detail modal state
  const [selectedKoperasi, setSelectedKoperasi] = useState<KoperasiItem | null>(null);

  // Payout detail modal state
  const [selectedPayout, setSelectedPayout] = useState<
    (ReferralPartnerPortal["payouts"][number] & { cooperativeNames: string[] }) | null
  >(null);

  useOnboardingMetadata("/mitra/dashboard");

  if (query.error instanceof ApiRequestError && [401, 403].includes(query.error.status)) {
    return <Navigate to="/mitra/login" replace />;
  }

  const p = query.data;
  const registration = p?.code ? `/register?ref=${encodeURIComponent(p.code)}` : null;
  const shareLink = registration ? new URL(registration, window.location.origin).toString() : "";
  const displayCode = p?.code ? displayReferralCode(p.code) : "";
  const commissionPct = p ? Math.round(Number(p.commissionRate) * 100) : 0;

  // Combine backend referrals + any locally submitted koperasi in this session
  const allReferrals: KoperasiItem[] = useMemo(() => {
    const stageMap: Record<string, KoperasiStage> = {
      PENDING_CMO: "pending_cmo",
      DEAL_CONTRACT: "deal_contract",
      WAITING_PAYMENT: "waiting_payment",
      VERIFYING_PAYMENT: "verifying_payment",
      ACTIVE: "active",
      INACTIVE: "inactive"
    };
    const fromApi: KoperasiItem[] = (p?.referrals ?? []).map((r, index) => {
      const base = {
        id: r.id,
        name: r.tenant.name,
        attributedAt: r.attributedAt,
        cooperativeType: r.tenant.cooperativeType ?? null,
        memberCount: r.tenant.memberCount ?? null,
        address: r.tenant.address ?? null,
        contactName: r.contactName ?? null,
        contactPhone: r.contactPhone ?? null
      };
      if (r.tenant.deactivatedAt || r.pipelineStage === "INACTIVE") {
        return {
          ...base,
          stage: "inactive",
          deactivatedAt: r.tenant.deactivatedAt ?? null,
          deactivationReason: r.tenant.deactivationReason ?? null
        };
      }
      const mapped = r.pipelineStage ? stageMap[r.pipelineStage] : undefined;
      const stage: KoperasiStage = mapped ?? (r.tenant.isActive ? "active" : index % 2 === 0 ? "pending_cmo" : "waiting_payment");
      return { ...base, stage };
    });
    return [...localReferrals, ...fromApi];
  }, [p, localReferrals]);

  const activeReferrals = useMemo(() => allReferrals.filter((r) => r.stage === "active"), [allReferrals]);
  const inactiveReferrals = useMemo(() => allReferrals.filter((r) => r.stage === "inactive"), [allReferrals]);
  const pendingReferrals = useMemo(
    () => allReferrals.filter((r) => r.stage !== "active" && r.stage !== "inactive"),
    [allReferrals]
  );

  const filteredReferrals = useMemo(() => {
    if (statusFilter === "active") return activeReferrals;
    if (statusFilter === "pending") return pendingReferrals;
    if (statusFilter === "inactive") return inactiveReferrals;
    return allReferrals;
  }, [statusFilter, allReferrals, activeReferrals, pendingReferrals, inactiveReferrals]);

  const payoutRows = useMemo(() => {
    if (!p) return [];
    const fallbackNames = p.referrals.filter((r) => r.tenant.isActive).map((r) => r.tenant.name);
    return p.payouts.map((pay, idx) => {
      const matched = p.commissions
        .filter((c) => (pay.status === "PAID" ? c.status === "PAID" : c.status === "ACCRUED"))
        .map((c) => c.tenant.name);
      const uniqueNames = Array.from(new Set(matched.length > 0 ? matched : fallbackNames.slice(idx, idx + 2)));
      return {
        ...pay,
        cooperativeNames: uniqueNames.length > 0 ? uniqueNames : ["Koperasi Referensi"]
      };
    });
  }, [p]);

  // Step 1 & Step 2 strict validation
  const step1Errors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!NAME_REGEX.test(draft.name.trim())) errs.name = "Isi nama koperasi yang valid (minimal 2 huruf).";
    if (!draft.type) errs.type = "Pilih jenis koperasi.";
    if (draft.cooperativeNik && !/^\d{13}$/.test(draft.cooperativeNik))
      errs.cooperativeNik = "NIK Koperasi harus 13 digit angka.";
    if (draft.address.trim().length < 5) errs.address = "Alamat lengkap minimal 5 karakter.";
    if (!NAME_REGEX.test(draft.province.trim())) errs.province = "Isi nama provinsi yang valid.";
    if (!NAME_REGEX.test(draft.city.trim())) errs.city = "Isi nama kota / kabupaten yang valid.";
    return errs;
  }, [draft]);

  const step2Errors = useMemo(() => {
    const errs: Record<string, string> = {};
    if (!NAME_REGEX.test(draft.staffName.trim()))
      errs.staffName = "Isi nama lengkap pengurus (huruf, minimal 2 karakter).";
    if (draft.staffNik && !/^\d{16}$/.test(draft.staffNik)) errs.staffNik = "NIK KTP harus 16 digit angka.";
    const cleanPhone = draft.staffPhone.replace(/[\s-]/g, "");
    if (!PHONE_REGEX.test(cleanPhone))
      errs.staffPhone = "Gunakan nomor HP Indonesia yang valid (contoh: 081234567890).";
    if (!EMAIL_REGEX.test(draft.staffEmail.trim()))
      errs.staffEmail = "Masukkan alamat email yang valid (contoh: nama@koperasi.id).";
    return errs;
  }, [draft]);

  const step1Valid = Object.keys(step1Errors).length === 0;
  const step2Valid = Object.keys(step2Errors).length === 0;

  async function logout() {
    setBusy(true);
    setError("");
    try {
      await partnersApi("/logout", {});
      client.removeQueries({ queryKey: ["mitra"] });
      navigate("/mitra/login", { replace: true });
    } catch {
      setError("Belum dapat keluar. Coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  async function copyText(text: string, id: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setError("");
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2400);
    } catch {
      setError("Tautan belum dapat disalin. Pilih dan salin secara manual.");
    }
  }

  function selectSection(next: SectionId) {
    setSection(next);
    setMobileNavOpen(false);
    if (next === "daftar") {
      setWizardStep(1);
      setTouched({});
      setSubmittedName(null);
    }
  }

  function markTouched(field: string) {
    setTouched((prev) => ({ ...prev, [field]: true }));
  }

  async function handleSubmitKoperasi() {
    const newName = draft.name.trim();
    setSubmittingReferral(true);
    setSubmitError("");
    try {
      await partnersApi("/referrals", {
        name: newName,
        cooperativeType: draft.type,
        cooperativeNik: draft.cooperativeNik || undefined,
        registrationNo: draft.registrationNo || undefined,
        address: draft.address.trim(),
        province: draft.province.trim(),
        city: draft.city.trim(),
        staffName: draft.staffName.trim(),
        staffNik: draft.staffNik || undefined,
        staffPhone: draft.staffPhone.replace(/[\s-]/g, ""),
        staffEmail: draft.staffEmail.trim()
      });
      await client.invalidateQueries({ queryKey: ["mitra", "dashboard"] });
      setSubmittedName(newName);
      setDraft(EMPTY_DRAFT);
      setTouched({});
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Pendaftaran koperasi belum berhasil. Coba lagi.");
    } finally {
      setSubmittingReferral(false);
    }
  }

  const navItems: { id: Exclude<SectionId, "daftar">; label: string; icon: typeof LayoutDashboard; count?: number }[] = [
    { id: "beranda", label: "Beranda", icon: LayoutDashboard },
    { id: "koperasi", label: "Koperasi Saya", icon: Building2, count: allReferrals.length },
    { id: "promosi", label: "Bahan Promosi", icon: Megaphone },
    { id: "komisi", label: "Komisi & Pembayaran", icon: Wallet }
  ];

  return (
    <div className="flex min-h-dvh bg-background text-foreground">
      {/* Desktop Sidebar */}
      <aside
        aria-label="Menu portal mitra"
        className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col border-r border-border/75 bg-[hsl(var(--sidebar))] text-[hsl(var(--sidebar-foreground))] lg:flex"
      >
        <div className="flex h-[64px] items-center border-b border-border/75 px-4">
          <Link to="/mitra" className="focus-visible:rounded-md">
            <NexKopBrand />
          </Link>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => selectSection(item.id)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-11 w-full cursor-pointer items-center justify-between gap-2.5 rounded-[12px] px-3 text-left text-[14.5px] font-semibold transition-colors",
                  active
                    ? "bg-[hsl(var(--sidebar-active))] font-bold text-[hsl(var(--brand))]"
                    : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                )}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {typeof item.count === "number" && (
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums",
                      active ? "bg-card text-[hsl(var(--brand))]" : "bg-muted text-muted-foreground"
                    )}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-border/75 p-3">
          {p && (
            <div className="rounded-[12px] bg-muted/60 px-3 py-2.5">
              <p className="truncate text-[13.5px] font-bold">{p.name}</p>
              <p className="truncate text-xs text-muted-foreground">{p.email}</p>
            </div>
          )}
          <Button
            className="min-h-11 w-full justify-start gap-2.5 border-border/80"
            variant="outline"
            onClick={() => void logout()}
            disabled={busy}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Keluar
          </Button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="fixed inset-0 bg-black/45" onClick={() => setMobileNavOpen(false)} aria-hidden="true" />
          <div className="fixed inset-y-0 left-0 flex w-[272px] max-w-[85vw] flex-col border-r border-border/75 bg-[hsl(var(--sidebar))] p-4 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <NexKopBrand />
              <Button
                variant="ghost"
                size="icon"
                className="min-h-11 min-w-11"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Tutup menu"
              >
                <X className="h-5 w-5" />
              </Button>
            </div>
            <nav className="flex-1 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectSection(item.id)}
                    className={cn(
                      "flex min-h-11 w-full items-center justify-between rounded-[12px] px-3 text-[14.5px] font-semibold",
                      active ? "bg-[hsl(var(--sidebar-active))] font-bold text-[hsl(var(--brand))]" : "text-muted-foreground"
                    )}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                      {item.label}
                    </span>
                    {typeof item.count === "number" && <span className="text-xs font-bold tabular-nums">{item.count}</span>}
                  </button>
                );
              })}
            </nav>
            <Button
              className="mt-4 min-h-11 w-full justify-start gap-2 border-border/80"
              variant="outline"
              onClick={() => void logout()}
              disabled={busy}
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              Keluar
            </Button>
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky Topbar */}
        <header className="sticky top-0 z-20 flex h-[64px] items-center justify-between gap-3 border-b border-border/75 bg-card/95 px-4 backdrop-blur lg:px-6">
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon"
              className="-ml-2 h-10 w-10 lg:hidden"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Buka menu navigasi"
            >
              <Menu className="h-5 w-5" />
            </Button>
            <Link to="/mitra" className="lg:hidden">
              <NexKopBrand />
            </Link>
            <span className="hidden text-sm font-semibold text-muted-foreground lg:inline">
              {section === "daftar"
                ? "Daftarkan Koperasi Baru"
                : navItems.find((n) => n.id === section)?.label}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {p && section !== "daftar" && (
              <Button
                size="sm"
                className={cn(
                  INTERACTIVE_BTN,
                  "min-h-10 gap-1.5 rounded-full bg-[hsl(var(--brand))] px-4 text-[hsl(var(--brand-foreground))] shadow-sm hover:bg-[hsl(var(--brand))]/90"
                )}
                onClick={() => selectSection("daftar")}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Daftarkan Koperasi</span>
                <span className="sm:hidden">Daftar</span>
              </Button>
            )}
            <Button
              variant="outline"
              size="icon"
              className="min-h-10 min-w-10 rounded-full border-border/80"
              onClick={toggleTheme}
              aria-label={theme === "dark" ? "Ganti ke tema terang" : "Ganti ke tema gelap"}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          </div>
        </header>

        <main id="main-content" className="mx-auto w-full max-w-[1200px] flex-1 space-y-6 px-4 py-6 lg:px-6">
          {error && (
            <div
              role="alert"
              className="rounded-[14px] border border-destructive/30 bg-destructive/[0.08] px-4 py-3 text-sm font-medium text-destructive"
            >
              {error}
            </div>
          )}

          {query.isPending ? (
            <div role="status" className="space-y-5">
              <p className="text-sm font-semibold text-muted-foreground">Memuat data mitra…</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <Card className={SOFT_CARD}>
                  <CardContent className="space-y-3 p-5">
                    <Skeleton className="h-4 w-36" />
                    <Skeleton className="h-8 w-24" />
                    <Skeleton className="h-3 w-48" />
                  </CardContent>
                </Card>
                <Card className={SOFT_CARD}>
                  <CardContent className="space-y-3 p-5">
                    <Skeleton className="h-4 w-36" />
                    <Skeleton className="h-8 w-40" />
                    <Skeleton className="h-3 w-48" />
                  </CardContent>
                </Card>
              </div>
            </div>
          ) : query.isError ? (
            <Card role="alert" className={SOFT_CARD}>
              <CardHeader>
                <CardTitle>Data mitra belum dapat dimuat</CardTitle>
                <CardDescription>Periksa koneksi Anda lalu coba muat ulang data portal mitra.</CardDescription>
              </CardHeader>
              <CardContent>
                <Button className="min-h-11" variant="outline" onClick={() => void query.refetch()}>
                  Coba lagi
                </Button>
              </CardContent>
            </Card>
          ) : (
            p && (
              <>
                {/* ========================================================= */}
                {/* SECTION 1: BERANDA                                        */}
                {/* ========================================================= */}
                {section === "beranda" && (
                  <div className="space-y-6">
                    {/* Greeting + Clean Non-Overflowing Referral Bar */}
                    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                      <div>
                        <h1 className="text-[28px] font-extrabold leading-[1.15] tracking-[-0.02em]">
                          {`Selamat datang, ${p.name}`}
                        </h1>
                        <p className="mt-1 text-[15px] text-muted-foreground">
                          Pantau performa koperasi dan komisi Anda di satu tempat.
                        </p>
                      </div>

                      {registration && (
                        <div className="flex flex-wrap items-center gap-2 rounded-[14px] border border-border/75 bg-card px-3.5 py-2 shadow-[0_1px_2px_rgba(11,27,79,0.04)]">
                          <Link2 className="h-4 w-4 shrink-0 text-[hsl(var(--brand))]" aria-hidden="true" />
                          <span className="text-xs font-semibold text-muted-foreground">Kode Mitra</span>
                          <span className="rounded-md bg-accent px-2 py-0.5 font-mono text-xs font-extrabold tracking-wide text-[hsl(var(--brand))]">
                            {displayCode}
                          </span>
                          <Link
                            to={registration}
                            className="sr-only"
                          >
                            {shareLink}
                          </Link>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-8 gap-1.5 rounded-full px-3 text-xs font-bold text-[hsl(var(--brand))] hover:bg-accent"
                            onClick={() => void copyText(shareLink, "ref-link")}
                          >
                            {copiedId === "ref-link" ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                                Tautan disalin
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                Salin tautan referral
                              </>
                            )}
                          </Button>
                        </div>
                      )}
                    </div>

                    {/* 2 Clean KPI Cards */}
                    <section aria-label="Ringkasan performa" className="grid gap-4 sm:grid-cols-2">
                      <Card
                        className={cn(INTERACTIVE_CARD, "group cursor-pointer")}
                        onClick={() => selectSection("koperasi")}
                      >
                        <CardContent className="flex items-start justify-between gap-4 p-5">
                          <div className="min-w-0">
                            <p className="text-[14.5px] font-semibold text-muted-foreground">
                              Koperasi yang didaftarkan
                            </p>
                            <p className="mt-1.5 text-[32px] font-extrabold leading-none tracking-[-0.03em] tabular-nums">
                              {p.referredTenants + localReferrals.length}
                            </p>
                            <p className="mt-2 text-sm text-muted-foreground">
                              <span className="font-bold text-success">{activeReferrals.length} aktif</span>
                              {" · "}
                              <span>{pendingReferrals.length} proses</span>
                              {inactiveReferrals.length > 0 && (
                                <>
                                  {" · "}
                                  <span className="text-destructive">{inactiveReferrals.length} non-aktif</span>
                                </>
                              )}
                            </p>
                          </div>
                          <div className="rounded-2xl bg-accent p-3 text-[hsl(var(--brand))] transition-transform duration-200 group-hover:scale-105">
                            <Building2 className="h-5 w-5" aria-hidden="true" />
                          </div>
                        </CardContent>
                      </Card>

                      <Card
                        className={cn(INTERACTIVE_CARD, "group cursor-pointer")}
                        onClick={() => selectSection("komisi")}
                      >
                        <CardContent className="flex items-start justify-between gap-4 p-5">
                          <div className="min-w-0">
                            <p className="text-[14.5px] font-semibold text-muted-foreground">
                              Komisi yang belum dibayar
                            </p>
                            <p className="mt-1.5 text-[32px] font-extrabold leading-none tracking-[-0.03em] money">
                              {rupiah(p.commissionOutstanding)}
                            </p>
                            <p className="mt-2 text-sm text-muted-foreground">
                              Akan dikirim ke rekening Anda ·{" "}
                              <span className="font-semibold text-foreground">
                                Komisi {commissionPct}% ({p.commissionMonths} bulan)
                              </span>
                            </p>
                          </div>
                          <div className="rounded-2xl bg-accent p-3 text-[hsl(var(--brand))] transition-transform duration-200 group-hover:scale-105">
                            <Wallet className="h-5 w-5" aria-hidden="true" />
                          </div>
                        </CardContent>
                      </Card>
                    </section>

                    {/* Full-Width Growth Chart Card */}
                    <FullWidthGrowthCard referrals={allReferrals} />

                    {/* Pending Koperasi List */}
                    <Card className={SOFT_CARD}>
                      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
                        <div>
                          <CardTitle>Koperasi yang masih menunggu aktivasi</CardTitle>
                          <CardDescription>
                            Daftar koperasi yang sedang dalam proses review, kontrak, atau pembayaran.
                          </CardDescription>
                        </div>
                        {allReferrals.length > 0 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="gap-1 font-bold text-[hsl(var(--brand))]"
                            onClick={() => selectSection("koperasi")}
                          >
                            Lihat semua
                            <ArrowRight className="h-4 w-4" aria-hidden="true" />
                          </Button>
                        )}
                      </CardHeader>
                      <CardContent>
                        {allReferrals.length === 0 ? (
                          <EmptyState
                            title="Belum ada koperasi referensi"
                            description="Mulai daftarkan koperasi pertama Anda atau bagikan tautan referral agar komisi mulai berjalan."
                            action={
                              <Button
                                className={cn(
                                  INTERACTIVE_BTN,
                                  "min-h-10 gap-1.5 rounded-full bg-[hsl(var(--brand))] px-5 text-white"
                                )}
                                onClick={() => selectSection("daftar")}
                              >
                                <Plus className="h-4 w-4" aria-hidden="true" />
                                Daftarkan Koperasi Pertama
                              </Button>
                            }
                          />
                        ) : pendingReferrals.length === 0 ? (
                          <EmptyState
                            title="Tidak ada koperasi yang menunggu aktivasi"
                            description="Semua koperasi referensi Anda sudah diproses. Punya calon koperasi baru untuk didaftarkan?"
                            action={
                              <Button
                                variant="outline"
                                className={cn(INTERACTIVE_BTN, "min-h-10 gap-1.5 rounded-full border-border/80")}
                                onClick={() => selectSection("daftar")}
                              >
                                <Plus className="h-4 w-4" aria-hidden="true" />
                                Daftarkan Koperasi Baru
                              </Button>
                            }
                          />
                        ) : (
                          <ul className="divide-y divide-border/60">
                            {pendingReferrals.map((r) => {
                              const meta = STAGE_META[r.stage];
                              return (
                                <li
                                  key={r.id}
                                  className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate text-[15px] font-bold">{r.name}</p>
                                    <p className="mt-0.5 text-xs text-muted-foreground">
                                      Didaftarkan {formatHumanDateTime(r.attributedAt)} · {meta.hint}
                                    </p>
                                  </div>
                                  <Badge variant={meta.variant}>{meta.label}</Badge>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </CardContent>
                    </Card>
                  </div>
                )}

                {/* ========================================================= */}
                {/* SECTION 2: KOPERASI SAYA                                  */}
                {/* ========================================================= */}
                {section === "koperasi" && (
                  <div className="space-y-5">
                    <div>
                      <h1 className="text-[28px] font-extrabold leading-[1.15] tracking-[-0.02em]">Koperasi Saya</h1>
                      <p className="mt-1 text-[15px] text-muted-foreground">
                        Pantau progres setiap koperasi mulai dari review CMO hingga aktif atau non-aktif.
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2" role="group" aria-label="Filter status koperasi">
                      {(
                        [
                          ["all", `Semua (${allReferrals.length})`],
                          ["pending", `Masih proses (${pendingReferrals.length})`],
                          ["active", `Aktif (${activeReferrals.length})`],
                          ["inactive", `Non-aktif (${inactiveReferrals.length})`]
                        ] as const
                      ).map(([val, label]) => (
                        <Button
                          key={val}
                          type="button"
                          size="sm"
                          variant={statusFilter === val ? "default" : "outline"}
                          className={cn(
                            "min-h-10 rounded-full border-border/80 px-4",
                            statusFilter === val && "border-transparent bg-[hsl(var(--brand))] text-[hsl(var(--brand-foreground))]"
                          )}
                          onClick={() => setStatusFilter(val)}
                        >
                          {label}
                        </Button>
                      ))}
                    </div>

                    <Card className={cn(SOFT_CARD, "overflow-hidden")}>
                      {filteredReferrals.length === 0 ? (
                        <CardContent className="p-6">
                          <EmptyState
                            className="border-0 bg-transparent py-6"
                            title="Belum ada koperasi di sini"
                            description="Daftarkan koperasi baru atau bagikan bahan promosi untuk mulai mengajak pengurus koperasi."
                            action={
                              <>
                                <Button
                                  className={cn(
                                    INTERACTIVE_BTN,
                                    "min-h-10 gap-1.5 rounded-full bg-[hsl(var(--brand))] px-5 text-white"
                                  )}
                                  onClick={() => selectSection("daftar")}
                                >
                                  <Plus className="h-4 w-4" aria-hidden="true" />
                                  Daftarkan Koperasi
                                </Button>
                                <Button
                                  variant="outline"
                                  className={cn(INTERACTIVE_BTN, "min-h-10 rounded-full border-border/80")}
                                  onClick={() => selectSection("promosi")}
                                >
                                  Buka Bahan Promosi
                                </Button>
                              </>
                            }
                          />
                        </CardContent>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[15px]" aria-label="Daftar koperasi saya">
                            <thead className="border-b border-border/75 bg-muted/40 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                              <tr>
                                <th className="px-5 py-3.5">Koperasi</th>
                                <th className="px-5 py-3.5">Status</th>
                                <th className="px-5 py-3.5 text-right">Tanggal & Waktu Daftar</th>
                                <th className="px-5 py-3.5 text-right">
                                  <span className="sr-only">Detail</span>
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                              {filteredReferrals.map((r) => {
                                const meta = STAGE_META[r.stage];
                                return (
                                  <tr
                                    key={r.id}
                                    onClick={() => setSelectedKoperasi(r)}
                                    className="cursor-pointer transition-colors hover:bg-accent/35"
                                  >
                                    <td className="px-5 py-4">
                                      <p className="font-bold text-foreground">{r.name}</p>
                                      {r.stage === "inactive" ? (
                                        <p className="mt-0.5 text-xs text-destructive">
                                          Non-aktif sejak {formatDate(r.deactivatedAt)}
                                          {r.deactivationReason ? ` · Alasan: ${r.deactivationReason}` : ""}
                                        </p>
                                      ) : (
                                        <p className="mt-0.5 text-xs text-muted-foreground">{meta.hint}</p>
                                      )}
                                    </td>
                                    <td className="px-5 py-4">
                                      <Badge variant={meta.variant}>{meta.label}</Badge>
                                    </td>
                                    <td className="px-5 py-4 text-right text-sm text-muted-foreground">
                                      {formatHumanDateTime(r.attributedAt)}
                                    </td>
                                    <td className="px-5 py-4 text-right">
                                      <ChevronRight className="inline h-4 w-4 text-muted-foreground" aria-hidden="true" />
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </Card>

                    {/* Koperasi Detail Modal */}
                    <Dialog open={Boolean(selectedKoperasi)} onOpenChange={(open) => { if (!open) setSelectedKoperasi(null); }}>
                      <DialogContent>
                        {selectedKoperasi && (
                          <>
                            <DialogHeader>
                              <div className="flex flex-wrap items-center gap-2">
                                <DialogTitle>{selectedKoperasi.name}</DialogTitle>
                                <Badge variant={STAGE_META[selectedKoperasi.stage].variant}>
                                  {STAGE_META[selectedKoperasi.stage].label}
                                </Badge>
                              </div>
                              <DialogDescription>{STAGE_META[selectedKoperasi.stage].hint}</DialogDescription>
                            </DialogHeader>

                            <dl className="space-y-3 rounded-[14px] border border-border/75 bg-muted/30 p-4 text-sm">
                              {selectedKoperasi.cooperativeType && (
                                <div className="flex justify-between gap-4">
                                  <dt className="text-muted-foreground">Jenis koperasi</dt>
                                  <dd className="text-right font-semibold">{selectedKoperasi.cooperativeType}</dd>
                                </div>
                              )}
                              {typeof selectedKoperasi.memberCount === "number" && (
                                <div className="flex justify-between gap-4">
                                  <dt className="text-muted-foreground">Jumlah anggota</dt>
                                  <dd className="text-right font-bold tabular-nums">
                                    {selectedKoperasi.memberCount.toLocaleString("id-ID")} anggota
                                  </dd>
                                </div>
                              )}
                              {selectedKoperasi.address && (
                                <div className="flex justify-between gap-4">
                                  <dt className="shrink-0 text-muted-foreground">Alamat</dt>
                                  <dd className="text-right font-medium">{selectedKoperasi.address}</dd>
                                </div>
                              )}
                              {(selectedKoperasi.contactName || selectedKoperasi.contactPhone) && (
                                <div className="flex justify-between gap-4 border-t border-border/60 pt-3">
                                  <dt className="text-muted-foreground">Pengurus / Kontak</dt>
                                  <dd className="text-right font-semibold">
                                    {[selectedKoperasi.contactName, selectedKoperasi.contactPhone].filter(Boolean).join(" · ")}
                                  </dd>
                                </div>
                              )}
                              <div className="flex justify-between gap-4 border-t border-border/60 pt-3">
                                <dt className="text-muted-foreground">Tanggal & waktu daftar</dt>
                                <dd className="text-right font-semibold">
                                  {formatHumanDateTime(selectedKoperasi.attributedAt)}
                                </dd>
                              </div>
                              <div className="flex justify-between gap-4">
                                <dt className="text-muted-foreground">Status saat ini</dt>
                                <dd className="font-bold">{STAGE_META[selectedKoperasi.stage].label}</dd>
                              </div>
                              {selectedKoperasi.stage === "inactive" && (
                                <>
                                  <div className="flex justify-between gap-4 border-t border-border/60 pt-3">
                                    <dt className="text-muted-foreground">Non-aktif sejak</dt>
                                    <dd className="font-semibold text-destructive">
                                      {formatDate(selectedKoperasi.deactivatedAt)}
                                    </dd>
                                  </div>
                                  {selectedKoperasi.deactivationReason && (
                                    <div className="flex justify-between gap-4">
                                      <dt className="text-muted-foreground">Alasan</dt>
                                      <dd className="text-right font-medium text-foreground">
                                        {selectedKoperasi.deactivationReason}
                                      </dd>
                                    </div>
                                  )}
                                </>
                              )}
                            </dl>

                            <DialogFooter>
                              <Button variant="outline" onClick={() => setSelectedKoperasi(null)}>
                                Tutup
                              </Button>
                            </DialogFooter>
                          </>
                        )}
                      </DialogContent>
                    </Dialog>
                  </div>
                )}

                {/* ========================================================= */}
                {/* SECTION 3: DAFTARKAN KOPERASI BARU (3 STEPS + OCR)        */}
                {/* ========================================================= */}
                {section === "daftar" && (
                  <div className="mx-auto max-w-3xl space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="mb-1 -ml-2 gap-1.5 text-muted-foreground"
                          onClick={() => selectSection("beranda")}
                        >
                          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                          Kembali ke Beranda
                        </Button>
                        <h1 className="text-[28px] font-extrabold leading-[1.15] tracking-[-0.02em]">
                          Daftarkan Koperasi Baru
                        </h1>
                      </div>
                      {!submittedName && (
                        <span className="text-sm font-semibold text-muted-foreground">
                          Langkah {wizardStep} dari 3
                        </span>
                      )}
                    </div>

                    {submittedName ? (
                      <Card className={cn(SOFT_CARD, "border-success/30")}>
                        <CardContent className="flex flex-col items-center py-10 text-center">
                          <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-success/[0.13] text-success">
                            <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
                          </div>
                          <h2 className="text-xl font-extrabold">Pendaftaran {submittedName} terkirim!</h2>
                          <p className="mt-1.5 max-w-md text-sm text-muted-foreground">
                            Data koperasi sudah masuk dengan status{" "}
                            <strong className="text-foreground">Menunggu Review CMO</strong>. Anda bisa memantau progresnya di Koperasi Saya.
                          </p>
                          <div className="mt-6 flex flex-wrap justify-center gap-3">
                            <Button variant="outline" className="min-h-11 border-border/80" onClick={() => selectSection("daftar")}>
                              Daftarkan Koperasi Lain
                            </Button>
                            <Button
                              className="min-h-11 bg-[hsl(var(--brand))] text-[hsl(var(--brand-foreground))]"
                              onClick={() => selectSection("koperasi")}
                            >
                              Lihat di Koperasi Saya
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    ) : (
                      <>
                        {/* 3-Step Indicator */}
                        <ol className="flex flex-wrap items-center gap-3" aria-label="Langkah pendaftaran koperasi">
                          {[
                            { n: 1 as const, label: "Data Koperasi" },
                            { n: 2 as const, label: "Pengurus" },
                            { n: 3 as const, label: "Periksa & Kirim" }
                          ].map((s) => {
                            const active = wizardStep === s.n;
                            const done = wizardStep > s.n;
                            return (
                              <li key={s.n} className="flex items-center gap-2">
                                <span
                                  className={cn(
                                    "flex h-8 w-8 items-center justify-center rounded-full text-sm font-extrabold",
                                    active
                                      ? "bg-[hsl(var(--brand))] text-white"
                                      : done
                                        ? "bg-success text-white"
                                        : "border border-border/80 bg-card text-muted-foreground"
                                  )}
                                >
                                  {done ? <Check className="h-4 w-4" aria-hidden="true" /> : s.n}
                                </span>
                                <span
                                  className={cn(
                                    "text-sm font-bold",
                                    active ? "text-foreground" : "text-muted-foreground"
                                  )}
                                >
                                  {s.label}
                                </span>
                              </li>
                            );
                          })}
                        </ol>

                        <Card className={SOFT_CARD}>
                          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
                            <div>
                              <CardTitle>
                                {wizardStep === 1
                                  ? "Data Koperasi"
                                  : wizardStep === 2
                                    ? "Data Pengurus"
                                    : "Periksa & Kirim"}
                              </CardTitle>
                            </div>
                            {/* Minimal OCR Button Only — no extra text clutter */}
                            {wizardStep === 1 && (
                              <OcrButton
                                kind="cooperative"
                                label="Pilih foto dokumen"
                                onRead={(fields) => {
                                  setDraft((prev) => ({
                                    ...prev,
                                    name: fields.tenantName ?? prev.name,
                                    cooperativeNik: fields.cooperativeNik ?? prev.cooperativeNik,
                                    registrationNo: fields.registrationNo ?? prev.registrationNo,
                                    address: fields.address ?? prev.address
                                  }));
                                }}
                              />
                            )}
                            {wizardStep === 2 && (
                              <OcrButton
                                kind="ktp"
                                label="Pilih foto KTP"
                                onRead={(fields) => {
                                  setDraft((prev) => ({
                                    ...prev,
                                    staffName: fields.adminName ?? prev.staffName,
                                    staffNik: fields.nik ?? prev.staffNik
                                  }));
                                }}
                              />
                            )}
                          </CardHeader>

                          <CardContent className="space-y-4">
                            {/* STEP 1: DATA KOPERASI */}
                            {wizardStep === 1 && (
                              <>
                                <div className="space-y-1.5">
                                  <Label htmlFor="kop-name">Nama koperasi *</Label>
                                  <Input
                                    id="kop-name"
                                    className={SOFT_INPUT}
                                    placeholder="Contoh: KSP Sejahtera Bersama"
                                    value={draft.name}
                                    aria-invalid={Boolean(touched.name && step1Errors.name)}
                                    onBlur={() => markTouched("name")}
                                    onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                                  />
                                  {touched.name && step1Errors.name && (
                                    <p className="text-xs font-medium text-destructive">{step1Errors.name}</p>
                                  )}
                                </div>

                                <div className="grid gap-4 sm:grid-cols-2">
                                  <div className="space-y-1.5">
                                    <Label htmlFor="kop-type">Jenis koperasi *</Label>
                                    <Select
                                      value={draft.type}
                                      onValueChange={(val) => setDraft((d) => ({ ...d, type: val }))}
                                    >
                                      <SelectTrigger id="kop-type" className={cn("h-[44px]", SOFT_INPUT)}>
                                        <SelectValue placeholder="Pilih jenis koperasi" />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {KOPERASI_TYPES.map((t) => (
                                          <SelectItem key={t.value} value={t.value}>
                                            {t.label}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                  </div>

                                  <div className="space-y-1.5">
                                    <Label htmlFor="kop-nik">NIK Koperasi (13 digit, opsional)</Label>
                                    <Input
                                      id="kop-nik"
                                      className={SOFT_INPUT}
                                      inputMode="numeric"
                                      maxLength={13}
                                      placeholder="Jika ada di sertifikat NIK"
                                      value={draft.cooperativeNik}
                                      aria-invalid={Boolean(touched.cooperativeNik && step1Errors.cooperativeNik)}
                                      onBlur={() => markTouched("cooperativeNik")}
                                      onChange={(e) =>
                                        setDraft((d) => ({ ...d, cooperativeNik: e.target.value.replace(/\D/g, "") }))
                                      }
                                    />
                                    {touched.cooperativeNik && step1Errors.cooperativeNik && (
                                      <p className="text-xs font-medium text-destructive">{step1Errors.cooperativeNik}</p>
                                    )}
                                  </div>
                                </div>

                                <div className="space-y-1.5">
                                  <Label htmlFor="kop-regno">Nomor badan hukum (opsional)</Label>
                                  <Input
                                    id="kop-regno"
                                    className={SOFT_INPUT}
                                    placeholder="Contoh: AHU-0001234.AH.01.26.TAHUN 2024"
                                    value={draft.registrationNo}
                                    onChange={(e) => setDraft((d) => ({ ...d, registrationNo: e.target.value }))}
                                  />
                                </div>

                                <div className="space-y-1.5">
                                  <Label htmlFor="kop-address">Alamat lengkap *</Label>
                                  <Textarea
                                    id="kop-address"
                                    rows={2}
                                    className={SOFT_INPUT}
                                    placeholder="Jalan, nomor, kelurahan, kecamatan"
                                    value={draft.address}
                                    aria-invalid={Boolean(touched.address && step1Errors.address)}
                                    onBlur={() => markTouched("address")}
                                    onChange={(e) => setDraft((d) => ({ ...d, address: e.target.value }))}
                                  />
                                  {touched.address && step1Errors.address && (
                                    <p className="text-xs font-medium text-destructive">{step1Errors.address}</p>
                                  )}
                                </div>

                                <div className="grid gap-4 sm:grid-cols-2">
                                  <div className="space-y-1.5">
                                    <Label htmlFor="kop-province">Provinsi *</Label>
                                    <Input
                                      id="kop-province"
                                      className={SOFT_INPUT}
                                      placeholder="Contoh: Jawa Timur"
                                      value={draft.province}
                                      aria-invalid={Boolean(touched.province && step1Errors.province)}
                                      onBlur={() => markTouched("province")}
                                      onChange={(e) => setDraft((d) => ({ ...d, province: e.target.value }))}
                                    />
                                    {touched.province && step1Errors.province && (
                                      <p className="text-xs font-medium text-destructive">{step1Errors.province}</p>
                                    )}
                                  </div>
                                  <div className="space-y-1.5">
                                    <Label htmlFor="kop-city">Kota / Kabupaten *</Label>
                                    <Input
                                      id="kop-city"
                                      className={SOFT_INPUT}
                                      placeholder="Contoh: Surabaya"
                                      value={draft.city}
                                      aria-invalid={Boolean(touched.city && step1Errors.city)}
                                      onBlur={() => markTouched("city")}
                                      onChange={(e) => setDraft((d) => ({ ...d, city: e.target.value }))}
                                    />
                                    {touched.city && step1Errors.city && (
                                      <p className="text-xs font-medium text-destructive">{step1Errors.city}</p>
                                    )}
                                  </div>
                                </div>

                                <div className="flex justify-end gap-3 pt-2">
                                  <Button
                                    variant="outline"
                                    className="min-h-11 border-border/80"
                                    onClick={() => selectSection("beranda")}
                                  >
                                    Batal
                                  </Button>
                                  <Button
                                    disabled={!step1Valid}
                                    className="min-h-11 bg-[hsl(var(--brand))] text-[hsl(var(--brand-foreground))]"
                                    onClick={() => setWizardStep(2)}
                                  >
                                    Lanjut ke Langkah 2
                                  </Button>
                                </div>
                              </>
                            )}

                            {/* STEP 2: PENGURUS + KTP OCR + STRICT VALIDATION */}
                            {wizardStep === 2 && (
                              <>
                                <div className="grid gap-4 sm:grid-cols-2">
                                  <div className="space-y-1.5">
                                    <Label htmlFor="staff-name">Nama lengkap pengurus *</Label>
                                    <Input
                                      id="staff-name"
                                      className={SOFT_INPUT}
                                      placeholder="Contoh: Hendra Wijaya"
                                      value={draft.staffName}
                                      aria-invalid={Boolean(touched.staffName && step2Errors.staffName)}
                                      onBlur={() => markTouched("staffName")}
                                      onChange={(e) => setDraft((d) => ({ ...d, staffName: e.target.value }))}
                                    />
                                    {touched.staffName && step2Errors.staffName && (
                                      <p className="text-xs font-medium text-destructive">{step2Errors.staffName}</p>
                                    )}
                                  </div>

                                  <div className="space-y-1.5">
                                    <Label htmlFor="staff-nik">NIK KTP (16 digit, opsional)</Label>
                                    <Input
                                      id="staff-nik"
                                      className={SOFT_INPUT}
                                      inputMode="numeric"
                                      maxLength={16}
                                      placeholder="Terisi otomatis dari foto KTP"
                                      value={draft.staffNik}
                                      aria-invalid={Boolean(touched.staffNik && step2Errors.staffNik)}
                                      onBlur={() => markTouched("staffNik")}
                                      onChange={(e) =>
                                        setDraft((d) => ({ ...d, staffNik: e.target.value.replace(/\D/g, "") }))
                                      }
                                    />
                                    {touched.staffNik && step2Errors.staffNik && (
                                      <p className="text-xs font-medium text-destructive">{step2Errors.staffNik}</p>
                                    )}
                                  </div>
                                </div>

                                <div className="grid gap-4 sm:grid-cols-2">
                                  <div className="space-y-1.5">
                                    <Label htmlFor="staff-phone">Nomor WhatsApp / HP *</Label>
                                    <Input
                                      id="staff-phone"
                                      type="tel"
                                      className={SOFT_INPUT}
                                      placeholder="Contoh: 081234567890"
                                      value={draft.staffPhone}
                                      aria-invalid={Boolean(touched.staffPhone && step2Errors.staffPhone)}
                                      onBlur={() => markTouched("staffPhone")}
                                      onChange={(e) =>
                                        setDraft((d) => ({ ...d, staffPhone: e.target.value.replace(/[^\d+\s-]/g, "") }))
                                      }
                                    />
                                    {touched.staffPhone && step2Errors.staffPhone && (
                                      <p className="text-xs font-medium text-destructive">{step2Errors.staffPhone}</p>
                                    )}
                                  </div>

                                  <div className="space-y-1.5">
                                    <Label htmlFor="staff-email">Email pengurus *</Label>
                                    <Input
                                      id="staff-email"
                                      type="email"
                                      className={SOFT_INPUT}
                                      placeholder="pengurus@koperasi.id"
                                      value={draft.staffEmail}
                                      aria-invalid={Boolean(touched.staffEmail && step2Errors.staffEmail)}
                                      onBlur={() => markTouched("staffEmail")}
                                      onChange={(e) => setDraft((d) => ({ ...d, staffEmail: e.target.value }))}
                                    />
                                    {touched.staffEmail && step2Errors.staffEmail && (
                                      <p className="text-xs font-medium text-destructive">{step2Errors.staffEmail}</p>
                                    )}
                                  </div>
                                </div>

                                <div className="flex justify-between gap-3 pt-2">
                                  <Button
                                    variant="outline"
                                    className="min-h-11 border-border/80"
                                    onClick={() => setWizardStep(1)}
                                  >
                                    Kembali
                                  </Button>
                                  <Button
                                    disabled={!step2Valid}
                                    className="min-h-11 bg-[hsl(var(--brand))] text-[hsl(var(--brand-foreground))]"
                                    onClick={() => setWizardStep(3)}
                                  >
                                    Lanjut ke Langkah 3
                                  </Button>
                                </div>
                              </>
                            )}

                            {/* STEP 3: PERIKSA & KIRIM */}
                            {wizardStep === 3 && (
                              <>
                                <dl className="grid gap-3 rounded-[14px] border border-border/75 bg-muted/30 p-4 sm:grid-cols-2">
                                  <div>
                                    <dt className="text-xs font-semibold text-muted-foreground">Nama koperasi</dt>
                                    <dd className="mt-0.5 text-sm font-bold">{draft.name}</dd>
                                  </div>
                                  <div>
                                    <dt className="text-xs font-semibold text-muted-foreground">Jenis koperasi</dt>
                                    <dd className="mt-0.5 text-sm font-semibold">{draft.type}</dd>
                                  </div>
                                  {draft.cooperativeNik && (
                                    <div>
                                      <dt className="text-xs font-semibold text-muted-foreground">NIK Koperasi</dt>
                                      <dd className="mt-0.5 font-mono text-sm">{draft.cooperativeNik}</dd>
                                    </div>
                                  )}
                                  {draft.registrationNo && (
                                    <div>
                                      <dt className="text-xs font-semibold text-muted-foreground">No. Badan Hukum</dt>
                                      <dd className="mt-0.5 text-sm">{draft.registrationNo}</dd>
                                    </div>
                                  )}
                                  <div className="sm:col-span-2">
                                    <dt className="text-xs font-semibold text-muted-foreground">Alamat</dt>
                                    <dd className="mt-0.5 text-sm">
                                      {[draft.address, draft.city, draft.province].filter(Boolean).join(", ")}
                                    </dd>
                                  </div>
                                  <div>
                                    <dt className="text-xs font-semibold text-muted-foreground">Nama pengurus</dt>
                                    <dd className="mt-0.5 text-sm font-bold">{draft.staffName}</dd>
                                  </div>
                                  {draft.staffNik && (
                                    <div>
                                      <dt className="text-xs font-semibold text-muted-foreground">NIK KTP</dt>
                                      <dd className="mt-0.5 font-mono text-sm">{draft.staffNik}</dd>
                                    </div>
                                  )}
                                  <div className="sm:col-span-2">
                                    <dt className="text-xs font-semibold text-muted-foreground">WhatsApp & Email</dt>
                                    <dd className="mt-0.5 text-sm">
                                      {draft.staffPhone} · {draft.staffEmail}
                                    </dd>
                                  </div>
                                </dl>

                                {submitError && (
                                  <p role="alert" className="rounded-[10px] border border-destructive/30 bg-destructive/[0.08] px-3.5 py-2.5 text-xs font-semibold text-destructive">
                                    {submitError}
                                  </p>
                                )}

                                <div className="flex justify-between gap-3 pt-2">
                                  <Button
                                    variant="outline"
                                    disabled={submittingReferral}
                                    className="min-h-11 border-border/80"
                                    onClick={() => setWizardStep(2)}
                                  >
                                    Kembali
                                  </Button>
                                  <Button
                                    disabled={submittingReferral}
                                    className="min-h-11 bg-[hsl(var(--brand))] text-[hsl(var(--brand-foreground))]"
                                    onClick={() => void handleSubmitKoperasi()}
                                  >
                                    {submittingReferral ? "Mengirim…" : "Kirim Pendaftaran"}
                                  </Button>
                                </div>
                              </>
                            )}
                          </CardContent>
                        </Card>
                      </>
                    )}
                  </div>
                )}

                {/* ========================================================= */}
                {/* SECTION 4: BAHAN PROMOSI (CMO-MANAGED DRIVE FOLDER)       */}
                {/* ========================================================= */}
                {section === "promosi" && (
                  <div className="space-y-5">
                    <div>
                      <h1 className="text-[28px] font-extrabold leading-[1.15] tracking-[-0.02em]">Bahan Promosi</h1>
                      <p className="mt-1 text-[15px] text-muted-foreground">
                        Kumpulan brosur, presentasi, dan banner resmi dari tim NexKop yang siap disalin atau dibagikan lewat WhatsApp.
                      </p>
                    </div>

                    <PromoAssetsView
                      shareLink={shareLink}
                      copiedId={copiedId}
                      onCopy={(text, id) => void copyText(text, id)}
                    />
                  </div>
                )}

                {/* ========================================================= */}
                {/* SECTION 5: KOMISI & PEMBAYARAN                            */}
                {/* ========================================================= */}
                {section === "komisi" && (
                  <div className="space-y-6">
                    <div>
                      <h1 className="text-[28px] font-extrabold leading-[1.15] tracking-[-0.02em]">
                        Komisi & Pembayaran
                      </h1>
                      <p className="mt-1 text-[15px] text-muted-foreground">
                        Klik salah satu riwayat pembayaran untuk melihat rincian transfer dan potongan pajak.
                      </p>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <Card className={cn(SOFT_CARD, "border-success/25 bg-gradient-to-br from-card to-success/[0.04]")}>
                        <CardContent className="flex items-start justify-between gap-4 p-5">
                          <div>
                            <p className="text-[14.5px] font-semibold text-muted-foreground">
                              Komisi sudah dibayar
                            </p>
                            <p className="mt-1.5 text-[30px] font-extrabold leading-none tracking-[-0.03em] money">
                              {rupiah(p.commissionPaid)}
                            </p>
                            <p className="mt-2 text-sm text-muted-foreground">
                              Total yang sudah masuk ke rekening Anda
                            </p>
                          </div>
                          <div className="rounded-2xl bg-success/[0.12] p-3 text-success">
                            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                          </div>
                        </CardContent>
                      </Card>

                      <Card className={cn(SOFT_CARD, "border-[hsl(var(--brand))]/25 bg-gradient-to-br from-card to-accent/50")}>
                        <CardContent className="flex items-start justify-between gap-4 p-5">
                          <div>
                            <p className="text-[14.5px] font-semibold text-muted-foreground">
                              Komisi belum dibayar
                            </p>
                            <p className="mt-1.5 text-[30px] font-extrabold leading-none tracking-[-0.03em] money">
                              {rupiah(p.commissionOutstanding)}
                            </p>
                            <p className="mt-2 text-sm text-muted-foreground">
                              Akan dikirim ke rekening Anda pada periode berikutnya
                            </p>
                          </div>
                          <div className="rounded-2xl bg-accent p-3 text-[hsl(var(--brand))]">
                            <Clock className="h-5 w-5" aria-hidden="true" />
                          </div>
                        </CardContent>
                      </Card>
                    </div>

                    <Card className={cn(SOFT_CARD, "overflow-hidden")}>
                      <CardHeader className="border-b border-border/75 pb-4">
                        <CardTitle>Riwayat Pembayaran</CardTitle>
                        <CardDescription>
                          Daftar pembayaran komisi per koperasi. Klik baris untuk melihat detail lengkap.
                        </CardDescription>
                      </CardHeader>
                      {payoutRows.length === 0 ? (
                        <CardContent className="p-6">
                          <EmptyState
                            className="border-0 bg-transparent py-6"
                            title="Belum ada riwayat pembayaran"
                            description="Komisi akan otomatis dihitung dan ditransfer setelah koperasi referensi Anda menyelesaikan pembayaran."
                            action={
                              <Button
                                variant="outline"
                                className={cn(INTERACTIVE_BTN, "min-h-10 gap-1.5 rounded-full border-border/80")}
                                onClick={() => selectSection("koperasi")}
                              >
                                Lihat Progres Koperasi
                              </Button>
                            }
                          />
                        </CardContent>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[15px]" aria-label="Riwayat pembayaran komisi">
                            <thead className="border-b border-border/75 bg-muted/40 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                              <tr>
                                <th className="px-5 py-3.5">Koperasi</th>
                                <th className="px-5 py-3.5">Tanggal</th>
                                <th className="px-5 py-3.5 text-right">Diterima</th>
                                <th className="px-5 py-3.5">Status</th>
                                <th className="px-5 py-3.5 text-right">
                                  <span className="sr-only">Detail</span>
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-border/60">
                              {payoutRows.map((row) => {
                                const st = PAYOUT_STATUS[row.status];
                                return (
                                  <tr
                                    key={row.id}
                                    onClick={() => setSelectedPayout(row)}
                                    className="cursor-pointer transition-colors hover:bg-accent/35"
                                  >
                                    <td className="px-5 py-4">
                                      <p className="font-bold text-foreground">{row.cooperativeNames.join(", ")}</p>
                                      <p className="mt-0.5 font-mono text-xs text-muted-foreground">{row.number}</p>
                                    </td>
                                    <td className="px-5 py-4 text-sm text-muted-foreground">
                                      {formatDate(row.paidAt ?? row.periodEnd)}
                                    </td>
                                    <td className="px-5 py-4 text-right font-extrabold money">
                                      {rupiah(row.netAmount)}
                                    </td>
                                    <td className="px-5 py-4">
                                      <Badge variant={st.variant}>{st.label}</Badge>
                                    </td>
                                    <td className="px-5 py-4 text-right">
                                      <ChevronRight className="inline h-4 w-4 text-muted-foreground" aria-hidden="true" />
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </Card>

                    <Dialog open={Boolean(selectedPayout)} onOpenChange={(open) => { if (!open) setSelectedPayout(null); }}>
                      <DialogContent>
                        {selectedPayout && (
                          <>
                            <DialogHeader>
                              <div className="flex items-center gap-2">
                                <DialogTitle>Detail Pembayaran</DialogTitle>
                                <Badge variant={PAYOUT_STATUS[selectedPayout.status].variant}>
                                  {PAYOUT_STATUS[selectedPayout.status].label}
                                </Badge>
                              </div>
                              <DialogDescription className="font-mono text-xs">
                                {selectedPayout.number}
                              </DialogDescription>
                            </DialogHeader>

                            <dl className="space-y-3 rounded-[14px] border border-border/75 bg-muted/30 p-4 text-sm">
                              <div className="flex justify-between gap-4">
                                <dt className="text-muted-foreground">Koperasi</dt>
                                <dd className="text-right font-bold">{selectedPayout.cooperativeNames.join(", ")}</dd>
                              </div>
                              <div className="flex justify-between gap-4">
                                <dt className="text-muted-foreground">Periode sampai</dt>
                                <dd className="font-semibold">{formatDate(selectedPayout.periodEnd)}</dd>
                              </div>
                              <div className="flex justify-between gap-4 border-t border-border/60 pt-3">
                                <dt className="text-muted-foreground">Komisi bruto</dt>
                                <dd className="money font-semibold">{rupiah(selectedPayout.grossAmount)}</dd>
                              </div>
                              <div className="flex justify-between gap-4">
                                <dt className="text-muted-foreground">Potongan pajak</dt>
                                <dd className="money text-muted-foreground">− {rupiah(selectedPayout.taxWithheld)}</dd>
                              </div>
                              <div className="flex justify-between gap-4 border-t border-border/60 pt-3 text-base">
                                <dt className="font-bold">Total diterima</dt>
                                <dd className="money font-extrabold text-[hsl(var(--brand))]">
                                  {rupiah(selectedPayout.netAmount)}
                                </dd>
                              </div>
                              <div className="flex justify-between gap-4 border-t border-border/60 pt-3">
                                <dt className="text-muted-foreground">Tanggal transfer</dt>
                                <dd className="font-semibold">{formatDate(selectedPayout.paidAt)}</dd>
                              </div>
                              <div className="flex justify-between gap-4">
                                <dt className="text-muted-foreground">Referensi transfer</dt>
                                <dd className="font-mono text-xs font-semibold">
                                  {selectedPayout.transferRef ?? "Belum tersedia"}
                                </dd>
                              </div>
                            </dl>

                            <DialogFooter>
                              <Button variant="outline" onClick={() => setSelectedPayout(null)}>
                                Tutup
                              </Button>
                            </DialogFooter>
                          </>
                        )}
                      </DialogContent>
                    </Dialog>
                  </div>
                )}
              </>
            )
          )}
        </main>
      </div>
    </div>
  );
}
