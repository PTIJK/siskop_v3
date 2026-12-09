import { Link } from "react-router-dom";
import { ArrowRight } from "lucide-react";
import type { ReferralSummary } from "@siskop/types";
import { formatRupiah } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { hasReferralActivity } from "./dashboardView";

interface ReferralPanelProps {
  referrals: ReferralSummary;
  totalTenants: number;
  revenueThisMonth: string;
}

export function ReferralPanel({ referrals, totalTenants, revenueThisMonth }: ReferralPanelProps) {
  const rupiah = (amount: string) => formatRupiah(Number(amount));
  const tenantSharePct =
    totalTenants > 0 ? Math.round((referrals.referredTenants / totalTenants) * 100) : 0;
  const revMonth = Number(revenueThisMonth);
  const revSharePct =
    revMonth > 0 ? Math.round((Number(referrals.referredRevenueThisMonth) / revMonth) * 100) : 0;

  const rows = [
    {
      label: "Mitra aktif",
      value: referrals.activePartners.toLocaleString("id-ID"),
      note: `${referrals.referredTenants.toLocaleString("id-ID")} koperasi (${tenantSharePct}%)`
    },
    {
      label: "Omzet rujukan (bln ini)",
      value: rupiah(referrals.referredRevenueThisMonth),
      note: revMonth > 0 ? `${revSharePct}% dari omzet bulan ini` : `Total ${rupiah(referrals.referredRevenueTotal)}`
    },
    {
      label: "Komisi bulan ini",
      value: rupiah(referrals.commissionThisMonth),
      note: "Akrual bulan berjalan"
    },
    {
      label: "Kewajiban komisi",
      value: rupiah(referrals.commissionOutstanding),
      note: "Belum dibayarkan ke mitra"
    }
  ];

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base">Kanal Referral &amp; Mitra</CardTitle>
          {referrals.pendingApplications > 0 ? (
            <Badge variant="warn">{referrals.pendingApplications} menunggu</Badge>
          ) : null}
        </div>
        <p className="text-xs text-muted-foreground">Kontribusi akuisisi mitra &amp; kewajiban komisi</p>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col justify-between gap-3">
        {!hasReferralActivity(referrals) ? (
          <p className="flex h-[160px] items-center justify-center text-sm text-muted-foreground">
            Belum ada mitra atau koperasi rujukan.
          </p>
        ) : (
          <dl className="divide-y divide-border text-sm">
            {rows.map((row) => (
              <div key={row.label} className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
                <dt className="min-w-0">
                  <span className="block font-medium text-foreground">{row.label}</span>
                  <span className="block text-[11.5px] text-muted-foreground">{row.note}</span>
                </dt>
                <dd className="shrink-0 text-right font-bold tabular-nums text-foreground">{row.value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-xs font-semibold">
          <Link className="inline-flex items-center gap-1 text-primary hover:underline" to="/platform/partners">
            Kelola mitra <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
          <Link className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline" to="/platform/payouts">
            Pembayaran komisi <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
