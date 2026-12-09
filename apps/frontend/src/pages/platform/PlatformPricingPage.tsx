import { useState } from "react";
import { Navigate } from "react-router-dom";
import {
  ArrowRight,
  Calculator,
  CheckCircle2,
  Grid2X2,
  Headphones,
  Layers,
  Package,
  Rocket,
  SlidersHorizontal
} from "lucide-react";
import { useAuth } from "@/stores/auth";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AddonsTab, SupportTab } from "./pricing/AddonsSupportTabs";
import { MatrixTab } from "./pricing/MatrixTab";
import { PackagesTab } from "./pricing/PackagesTab";
import { usePricingDraft } from "./pricing/pricingUi";
import { PublishTab } from "./pricing/PublishTab";
import { RulesTab } from "./pricing/RulesTab";
import { SimulatorTab } from "./pricing/SimulatorTab";

const TABS = [
  { value: "packages", label: "Paket", icon: Package, content: <PackagesTab /> },
  { value: "matrix", label: "Matriks Fitur", icon: Grid2X2, content: <MatrixTab /> },
  { value: "addons", label: "Add-on", icon: Layers, content: <AddonsTab /> },
  { value: "support", label: "Dukungan", icon: Headphones, content: <SupportTab /> },
  { value: "rules", label: "Aturan & Keterangan", icon: SlidersHorizontal, content: <RulesTab /> },
  { value: "simulator", label: "Simulator", icon: Calculator, content: <SimulatorTab /> },
  { value: "publish", label: "Publikasi", icon: Rocket, content: <PublishTab /> }
] as const;

export function PlatformPricingPage() {
  const role = useAuth((s) => s.user?.role);
  const { data } = usePricingDraft();
  const [activeTab, setActiveTab] = useState<string>("packages");

  if (role !== "super_admin") return <Navigate to="/dashboard" replace />;

  const changeCount = data?.changeCount ?? 0;
  const publishedVersion = data?.publishedVersion ?? null;
  const hasPendingChanges = changeCount > 0 || (data !== undefined && publishedVersion === null);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Harga dan paket"
        description="Kelola katalog paket, fitur, add-on, dan aturan penagihan. Semua perubahan disimpan ke draf sebelum dipublikasikan."
        actions={
          data && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="gap-1.5 px-2.5 py-1 text-xs">
                <span
                  className={
                    publishedVersion !== null
                      ? "h-2 w-2 rounded-full bg-emerald-500"
                      : "h-2 w-2 rounded-full bg-amber-500"
                  }
                  aria-hidden="true"
                />
                {publishedVersion === null ? "Belum dipublikasikan" : `Versi aktif: v${publishedVersion}`}
              </Badge>
              {hasPendingChanges && activeTab !== "publish" && (
                <Button size="sm" onClick={() => setActiveTab("publish")}>
                  Tinjau &amp; Publikasikan
                  {changeCount > 0 && (
                    <Badge variant="secondary" className="ml-1.5 px-1.5 py-0 text-[11px]">
                      {changeCount}
                    </Badge>
                  )}
                  <ArrowRight className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>
          )
        }
      />

      {data && hasPendingChanges && activeTab !== "publish" && (
        <Card className="border-amber-300/70 bg-amber-50/70 dark:border-amber-700/60 dark:bg-amber-950/25">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex items-center gap-2.5 text-sm text-amber-950 dark:text-amber-100">
              <Rocket className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <span>
                {publishedVersion === null ? (
                  <>Katalog harga belum pernah dipublikasikan. Publikasikan agar halaman pendaftaran aktif.</>
                ) : (
                  <>
                    Ada <strong>{changeCount} perubahan draf</strong> yang belum berlaku di halaman pendaftaran.
                  </>
                )}
              </span>
            </div>
            <Button size="sm" variant="outline" onClick={() => setActiveTab("publish")}>
              Buka tab Publikasi <ArrowRight className="ml-1.5 h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </CardContent>
        </Card>
      )}

      {data && !hasPendingChanges && activeTab !== "publish" && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          <span>Draf sinkron dengan versi publik v{publishedVersion}.</span>
        </div>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList className="h-auto w-full flex-wrap justify-start gap-1 rounded-xl border bg-muted/50 p-1">
          {TABS.map(({ value, label, icon: Icon }) => (
            <TabsTrigger
              key={value}
              value={value}
              className="gap-1.5 rounded-lg px-3 py-2 text-xs font-medium sm:text-sm"
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{label}</span>
              {value === "publish" && changeCount > 0 && (
                <Badge className="ml-1 px-1.5 py-0 text-[10px] leading-4">{changeCount}</Badge>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
        {TABS.map((t) => (
          <TabsContent key={t.value} value={t.value} className="mt-0">
            {t.content}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
