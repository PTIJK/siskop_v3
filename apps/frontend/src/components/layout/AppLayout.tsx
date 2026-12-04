import { SetupFinishing, isFinishingStep } from "./SetupFinishing";
import type { WorkspaceSetup } from "@siskop/types";
import { nexcoopEmailLink } from "@siskop/types";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, ApiRequestError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useTenantAccessConfig } from "@/features/tenant-access/api";
import { tenantSlug } from "@/features/workspace-domain/host";
import { Outlet, Navigate, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/stores/auth";
import { SetupTimeline } from "./SetupTimeline";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { AccessBanner } from "./AccessBanner";
import { CommandPalette } from "./CommandPalette";
import { BrandStyle } from "./BrandStyle";
import { Toaster } from "../ui/toaster";
import { HandoffSessionGate } from "@/features/tenant-access/HandoffSessionGate";
import { Suspense, useCallback, useEffect, useState } from "react";
import { PageLoading } from "../shared/LoadingSpinner";

const RAIL_KEY = "siskop.sidebar.rail";

function readRail(): boolean {
  try {
    return localStorage.getItem(RAIL_KEY) === "1";
  } catch {
    return false;
  }
}

export function AppLayout() {
  const accessConfig = useTenantAccessConfig();
  const user = useAuth((s) => s.user);
  const isPlatformAdmin = useAuth((s) => s.user?.role === "super_admin");
  const location = useLocation();
  const navigate = useNavigate();
  const { toast } = useToast();
  const trial = useQuery({
    queryKey: ["trial-access", user?.tenantId],
    queryFn: () => apiFetch<{ state: string; endsAt: string | null }>("/config/trial"),
    enabled: Boolean(user) && !isPlatformAdmin,
    refetchInterval: 15000,
    retry: false
  });
  const trialBlocked = trial.data?.state === "PENDING_APPROVAL" || trial.data?.state === "PAYMENT_ONLY";
  const canConfigureSetup = Boolean(user?.permissions?.config?.update);
  const checkingSetup = !trialBlocked && Boolean(user) && !isPlatformAdmin;
  const setup = useQuery({
    queryKey: ["workspace-setup", user?.tenantId],
    queryFn: async () => {
      try {
        return await apiFetch<WorkspaceSetup>("/config/setup");
      } catch (error) {
        // The setup endpoint may be absent while the previous backend version is still running.
        if (error instanceof ApiRequestError && error.status === 404 && error.message === "Endpoint not found") {
          return { setupStep: null };
        }
        throw error;
      }
    },
    enabled: checkingSetup
  });

  async function refreshSetup() {
    const result = await setup.refetch();
    if (result.isError) throw result.error;
    if (result.isSuccess && result.data.setupStep === null) {
      toast({ title: "Pengaturan awal selesai" });
      navigate("/dashboard", { replace: true });
    }
  }
  const [rail, setRail] = useState(readRail);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const closeMobile = useCallback((open: boolean) => setMobileOpen(open), []);

  useEffect(() => {
    // Ctrl/Cmd+K from anywhere in the shell; the palette itself closes on Esc.
    const onKey = (event: KeyboardEvent) => {
      if ((!checkingSetup || !setup.data?.setupStep) && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [checkingSetup, setup.data?.setupStep]);

  const toggleRail = () =>
    setRail((value) => {
      const next = !value;
      try {
        localStorage.setItem(RAIL_KEY, next ? "1" : "0");
      } catch {
        // Not persisted when storage is blocked; the toggle still works for this visit.
      }
      return next;
    });

  if (tenantSlug() !== null && new URLSearchParams(location.search).get('handoff') === '1')
    return <HandoffSessionGate />;

  // The access token lives only in memory (stores/auth.ts), so it's always
  // null right after a hard reload — but `user` is cached in localStorage and
  // available synchronously, so the shell renders from it immediately instead
  // of blanking behind a spinner while waiting on a token. Nothing here needs
  // to kick off the refresh itself: Sidebar's useIsMultiUnit() (and whichever
  // page query fires first) will 401 once with no token and transparently
  // refresh-and-retry via withAuthRetry (api/client.ts) — same shared,
  // deduped refresh call as a token expiring mid-session. If that refresh
  // genuinely fails (dead session), those queries clear() the auth store,
  // `user` becomes null, and this redirects to /login on the next render.
  if (tenantSlug() === null && !isPlatformAdmin) {
    if (accessConfig.isPending) return <p role="status" className="p-8">Memeriksa alamat koperasi…</p>;
    if (accessConfig.isError) return <p role="alert" className="p-8">Belum dapat memeriksa akses. <button onClick={() => void accessConfig.refetch()}>Coba lagi</button></p>;
    if (accessConfig.data?.enabled) return <Navigate to="/login" replace />;
  }
  if (!user) return <Navigate to="/login" replace />;

  // Platform admins are attached to a real tenant's role purely to satisfy a
  // DB FK (see modules/platform/service.ts) — that must not let them browse
  // into that tenant's business routes by URL, even though their JWT carries
  // real permissions for it. Confine them to /platform/* (+ their own /profile).
  const allowedForPlatformAdmin = location.pathname.startsWith("/platform") || location.pathname === "/profile";
  if (isPlatformAdmin && !allowedForPlatformAdmin) {
    return <Navigate to="/platform/dashboard" replace />;
  }

  const setupStep = checkingSetup ? setup.data?.setupStep : null;

  if (trialBlocked) return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 p-6" role="dialog" aria-modal="true" aria-labelledby="trial-heading">
      <h1 id="trial-heading" className="text-2xl font-semibold">{trial.data?.state === "PENDING_APPROVAL" ? "Menunggu persetujuan trial" : "Masa trial berakhir"}</h1>
      <p>{trial.data?.state === "PENDING_APPROVAL" ? "Admin platform sedang memverifikasi pendaftaran koperasi Anda." : "Lanjutkan berlangganan untuk membuka kembali workspace dan data koperasi Anda."}</p>
      {trial.data?.state === "PAYMENT_ONLY" && <p>Data workspace dihapus 2 hari setelah trial berakhir jika pembayaran belum dikonfirmasi.</p>}
      <p className="text-sm text-muted-foreground">{trial.data?.state === "PAYMENT_ONLY" ? "Pembayaran online sedang disiapkan. Hubungi tim NexCoop melalui email untuk informasi pembayaran." : "Hubungi tim NexCoop melalui email jika membutuhkan bantuan pendaftaran."}</p>
      <Button asChild><a href={nexcoopEmailLink(trial.data?.state === "PAYMENT_ONLY" ? "Perpanjangan trial NexCoop" : "Bantuan pendaftaran NexCoop",
        `Halo tim NexCoop,\n\nID koperasi: ${user?.tenantId}\nNama pengurus: ${user?.name}\n\nMohon bantuan untuk melanjutkan pendaftaran atau langganan.\n`)}>
        {trial.data?.state === "PAYMENT_ONLY" ? "Hubungi tim untuk pembayaran" : "Hubungi tim untuk bantuan"}
      </a></Button>
      <Button variant="outline" onClick={() => void trial.refetch()}>Periksa status</Button>
    </main>
  );

  const preparingOpeningData = canConfigureSetup && setupStep === "DATA" &&
    (location.pathname.startsWith("/impor-excel") || location.pathname === "/config" || location.pathname === "/journal/new" || location.pathname === "/reports/accounting");
  if (setupStep && !preparingOpeningData && location.pathname !== "/dashboard") {
    return <Navigate to="/dashboard" replace />;
  }

  return (
    <div data-setup-shell className="flex min-h-screen bg-background">
      <a
        href="#konten"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-toast focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-primary-foreground"
      >
        Lewati ke konten
      </a>
      <Sidebar rail={rail} mobileOpen={mobileOpen} onMobileOpenChange={closeMobile} setupLocked={Boolean(setupStep)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          rail={rail}
          onToggleRail={toggleRail}
          onOpenMenu={() => setMobileOpen(true)}
          onOpenPalette={() => setPaletteOpen(true)}
        />
        <AccessBanner />
        <main id="konten" tabIndex={-1} className="w-full max-w-[1500px] flex-1 px-4 pb-10 pt-[22px] outline-none min-[901px]:px-6">
          {checkingSetup && setup.isError && (
            <div role="status" className="mb-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              Panduan pengaturan awal belum dapat dimuat.
              <Button size="sm" variant="outline" onClick={() => void setup.refetch()}>Coba lagi</Button>
            </div>
          )}
          {preparingOpeningData && <Button className="mb-4" variant="outline" onClick={() => navigate("/dashboard")}>Kembali ke Buka buku</Button>}
          {setupStep && !preparingOpeningData ? (
            !canConfigureSetup ? <section className="space-y-2">
              <h1 className="text-2xl font-semibold">Buku koperasi belum dibuka</h1>
              <p>Pengurus masih menyiapkan data awal. Coba lagi setelah pengurus membuka buku.</p>
              <Button variant="outline" onClick={() => void setup.refetch()}>Periksa status</Button>
            </section> :
            isFinishingStep(setupStep) ? <SetupFinishing key={setupStep} step={setupStep} onRefresh={refreshSetup} /> : <SetupTimeline setupStep={setupStep} completedSteps={setup.data?.completedSteps}
              unavailableSteps={setup.data?.unavailableSteps} onRefresh={refreshSetup} />
          ) : (
            <Suspense fallback={<PageLoading />}>
              <Outlet />
            </Suspense>
          )}
        </main>
      </div>
      <BrandStyle />
      <CommandPalette open={!setupStep && paletteOpen} onOpenChange={setPaletteOpen} />
      <Toaster />
    </div>
  );
}
