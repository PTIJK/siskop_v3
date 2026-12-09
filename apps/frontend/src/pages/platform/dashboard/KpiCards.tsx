import type { PlatformDashboard } from "@siskop/types";
import { formatAngkaRingkas, formatRupiah } from "@/lib/format";
import { Card, CardContent } from "@/components/ui/card";
import { deltaLabel } from "./dashboardView";

interface KpiCardsProps {
  kpis: PlatformDashboard["kpis"];
  revenue: PlatformDashboard["revenue"];
  performance: PlatformDashboard["performance"];
}

export function KpiCards({ kpis, revenue, performance }: KpiCardsProps) {
  const mrr = Number(revenue.mrr || kpis.mrr || 0);
  const arr = mrr * 12;
  const arpu = kpis.tenants > 0 ? mrr / kpis.tenants : 0;
  const activeRate = kpis.tenants > 0 ? Math.round((performance.activeTenants30d / kpis.tenants) * 100) : 0;
  const deltaPositive = revenue.deltaPct !== null && revenue.deltaPct >= 0;

  const cards = [
    {
      label: "MRR (Langganan Aktif)",
      value: formatRupiah(mrr),
      sub: `ARR Rp ${formatAngkaRingkas(arr)} · ARPU ${formatRupiah(Math.round(arpu))}`,
      tone: "neutral" as const
    },
    {
      label: "Pendapatan Bulan Ini",
      value: formatRupiah(Number(revenue.thisMonth)),
      sub: deltaLabel(revenue.deltaPct),
      tone: revenue.deltaPct === null ? ("neutral" as const) : deltaPositive ? ("good" as const) : ("bad" as const)
    },
    {
      label: "Koperasi Aktif (30 Hari)",
      value: `${performance.activeTenants30d.toLocaleString("id-ID")} / ${kpis.tenants.toLocaleString("id-ID")}`,
      sub: `Retensi ${activeRate}% · 7 hari: ${performance.activeTenants7d.toLocaleString("id-ID")}`,
      tone: activeRate >= 70 ? ("good" as const) : ("neutral" as const)
    },
    {
      label: "Skala Ekosistem",
      value: `${kpis.members.toLocaleString("id-ID")} anggota`,
      sub: `${kpis.tenants.toLocaleString("id-ID")} koperasi · ${kpis.users.toLocaleString("id-ID")} staf`,
      tone: "neutral" as const
    }
  ];

  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map((card) => (
        <Card key={card.label}>
          <CardContent className="p-4">
            <p className="text-xs font-semibold text-muted-foreground">{card.label}</p>
            <p className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums text-foreground">
              {card.value}
            </p>
            <p
              className={
                card.tone === "good"
                  ? "mt-1 text-xs font-medium text-success tabular-nums"
                  : card.tone === "bad"
                    ? "mt-1 text-xs font-medium text-destructive tabular-nums"
                    : "mt-1 text-xs text-muted-foreground tabular-nums"
              }
            >
              {card.sub}
            </p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
