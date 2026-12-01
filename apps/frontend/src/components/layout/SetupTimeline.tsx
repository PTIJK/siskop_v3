import { useRef, useState } from "react";
import type { TenantSetupStep, WorkspaceSetup } from "@siskop/types";
import { apiPost } from "@/api/client";
import { Check, Lock, ArrowRight, Pencil } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from "@/components/ui/dialog";
import { ModalDisetorConfigTab } from "@/pages/config/ModalDisetorConfigTab";
import { SavingConfigsTab } from "@/pages/config/SavingConfigsTab";
import { LoanConfigsTab } from "@/pages/config/LoanConfigsTab";

interface StepDef {
  key: TenantSetupStep;
  title: string;
  description: string;
  cta: string;
  dialogTitle: string;
  dialogDescription: string;
}

const STEPS: StepDef[] = [
  {
    key: "CAPITAL",
    title: "Informasi Modal Disetor",
    description:
      "Catat total modal yang sudah disetor. Nominal ini belum menambah saldo kas atau pembukuan.",
    cta: "Isi Informasi Modal",
    dialogTitle: "Informasi Modal Disetor",
    dialogDescription: "Simpan nominal modal disetor koperasi untuk melanjutkan ke langkah berikutnya."
  },
  {
    key: "SAVINGS",
    title: "Pengaturan Simpanan",
    description:
      "Tambahkan minimal satu jenis simpanan (Pokok, Wajib, atau Sukarela) beserta imbal hasil tahunannya.",
    cta: "Atur Simpanan",
    dialogTitle: "Pengaturan Simpanan",
    dialogDescription: "Tambahkan minimal satu jenis simpanan agar koperasi siap menerima setoran anggota."
  },
  {
    key: "LOANS",
    title: "Pengaturan Pinjaman",
    description:
      "Tambahkan minimal satu produk pinjaman (Konvensional atau Syariah) beserta bunga/margin dan tenor maksimal.",
    cta: "Atur Pinjaman",
    dialogTitle: "Pengaturan Pinjaman",
    dialogDescription: "Tambahkan minimal satu jenis pinjaman untuk menyelesaikan pengaturan awal."
  }
];

interface SetupTimelineProps {
  setupStep: TenantSetupStep;
  completedSteps?: WorkspaceSetup["completedSteps"];
  unavailableSteps?: WorkspaceSetup["unavailableSteps"];
  onRefresh: () => Promise<void>;
}

export function SetupTimeline({ setupStep, completedSteps, unavailableSteps = [], onRefresh }: SetupTimelineProps) {
  const [openStep, setOpenStep] = useState<TenantSetupStep | null>(null);
  const [savingActionsEl, setSavingActionsEl] = useState<HTMLDivElement | null>(null);
  const [deferring, setDeferring] = useState(false);
  const [error, setError] = useState("");
  const skipInFlight = useRef(false);
  const steps = STEPS.filter((step) => !unavailableSteps.includes(step.key));

  const currentIdx = Math.max(
    0,
    steps.findIndex((s) => s.key === setupStep)
  );
  const progressPct = steps.length ? Math.round((currentIdx / steps.length) * 100) : 0;
  const activeDialog = openStep ? STEPS.find((s) => s.key === openStep) ?? null : null;

  const handleSaved = async () => {
    await onRefresh();
    setOpenStep(null);
  };

  const defer = async () => {
    if (setupStep === "CAPITAL" || skipInFlight.current) return;
    skipInFlight.current = true;
    setDeferring(true);
    setError("");
    try {
      await apiPost<WorkspaceSetup>("/config/setup/skip", { step: setupStep });
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Belum dapat menyimpan pilihan. Coba lagi.");
    } finally {
      skipInFlight.current = false;
      setDeferring(false);
    }
  };

  return (
    <section aria-label="Pengaturan awal koperasi" className="mx-auto max-w-3xl space-y-6">
      {/* Header banner */}
      <div className="rounded-2xl bg-gradient-to-br from-[#0A6CFF] to-[#12B8F5] p-6 text-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <p className="text-xs font-bold uppercase tracking-wider text-white/85">
              Pengaturan Awal Koperasi
            </p>
            <h1 className="text-2xl font-extrabold tracking-tight">
              Lengkapi pengaturan awal
            </h1>
            <p className="max-w-xl text-sm text-white/90">
              Lengkapi langkah yang tersedia dalam paket Anda. Simpanan dan pinjaman bisa diatur
              nanti melalui Pengaturan agar Anda dapat mulai menggunakan dashboard.
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center rounded-full bg-white/20 px-3.5 py-1.5 text-sm font-bold backdrop-blur-sm">
            Langkah {currentIdx + 1} dari {steps.length}
          </span>
        </div>

        <div className="mt-5">
          <div className="h-2 w-full overflow-hidden rounded-full bg-white/25">
            <div
              className="h-full rounded-full bg-white transition-all duration-300"
              style={{ width: `${Math.max(8, progressPct)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Vertical 1-2-3 timeline */}
      <ol className="space-y-0">
        {steps.map((step, idx) => {
          const isDeferred = idx < currentIdx && completedSteps !== undefined && !completedSteps.includes(step.key);
          const isDone = idx < currentIdx && !isDeferred;
          const isActive = idx === currentIdx;
          const isLocked = idx > currentIdx;
          const isLast = idx === steps.length - 1;

          return (
            <li key={step.key} className="relative flex gap-4 pb-5 last:pb-0">
              {/* Left node + connector */}
              <div className="flex flex-col items-center">
                <div
                  aria-hidden="true"
                  className={cn(
                    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2 text-base font-extrabold transition-colors",
                    isDone && "border-emerald-600 bg-emerald-600 text-white",
                    isActive && "border-primary bg-primary text-primary-foreground shadow-sm",
                    isLocked && "border-border bg-muted text-muted-foreground"
                  )}
                >
                  {isDone ? (
                    <Check className="h-5 w-5" strokeWidth={2.5} />
                  ) : isLocked ? (
                    <Lock className="h-4 w-4" />
                  ) : (
                    idx + 1
                  )}
                </div>
                {!isLast && (
                  <div
                    aria-hidden="true"
                    className={cn(
                      "mt-1.5 w-0.5 flex-1 rounded-full",
                      isDone ? "bg-emerald-500" : "bg-border"
                    )}
                  />
                )}
              </div>

              {/* Right step card */}
              <div
                className={cn(
                  "flex-1 rounded-2xl border p-5 transition-colors",
                  isActive && "border-primary/60 bg-card shadow-sm",
                  isDone && "border-emerald-200 bg-card dark:border-emerald-900/60",
                  isLocked && "border-border bg-muted/40 opacity-75"
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-foreground">{step.title}</h2>
                      {isDone && (
                        <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300">
                          Selesai
                        </Badge>
                      )}
                      {isActive && <Badge>Sedang dikerjakan</Badge>}
                      {isDeferred && <Badge variant="outline">Diatur nanti</Badge>}
                      {isLocked && (
                        <Badge variant="outline" className="text-muted-foreground">
                          Menunggu langkah {idx}
                        </Badge>
                      )}
                    </div>
                    <p className="text-sm text-muted-foreground">{step.description}</p>
                  </div>

                  {isActive && (
                    <div className="flex shrink-0 flex-wrap gap-2">
                      <Button disabled={deferring} onClick={() => setOpenStep(step.key)}>
                        {step.cta}
                        <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden="true" />
                      </Button>
                      {step.key !== "CAPITAL" && (
                        <Button variant="outline" disabled={deferring} onClick={defer}>
                          {deferring ? "Menyimpan…" : "Atur nanti"}
                        </Button>
                      )}
                    </div>
                  )}

                  {(isDone || isDeferred) && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={deferring}
                      onClick={() => setOpenStep(step.key)}
                      className="shrink-0"
                    >
                      <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      {isDeferred ? "Atur" : "Ubah"}
                    </Button>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      {unavailableSteps.length > 0 && <p className="text-sm text-muted-foreground">Langkah yang tidak tersedia dalam paket Anda dilewati otomatis.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {/* Step detail dialog */}
      <Dialog open={openStep !== null} onOpenChange={(open) => !open && setOpenStep(null)}>
        <DialogContent className="max-h-[85dvh] max-w-3xl overflow-y-auto">
          {activeDialog && (
            <>
              <DialogHeader>
                <DialogTitle>{activeDialog.dialogTitle}</DialogTitle>
                <DialogDescription>{activeDialog.dialogDescription}</DialogDescription>
              </DialogHeader>

              <div className="mt-2 space-y-4">
                {openStep === "CAPITAL" && <ModalDisetorConfigTab onSetupSaved={handleSaved} />}
                {openStep === "SAVINGS" && (
                  <>
                    <div ref={setSavingActionsEl} className="flex justify-end" />
                    <SavingConfigsTab
                      actionsTarget={savingActionsEl}
                      onSetupSaved={handleSaved}
                    />
                  </>
                )}
                {openStep === "LOANS" && <LoanConfigsTab onSetupSaved={handleSaved} />}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
