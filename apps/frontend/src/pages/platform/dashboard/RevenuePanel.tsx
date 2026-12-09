import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { RevenueSummary } from "@siskop/types";
import { formatAngkaRingkas, formatRupiah } from "@/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { bucketLabel, deltaLabel } from "./dashboardView";

export function RevenuePanel({ revenue }: { revenue: RevenueSummary }) {
  const data = revenue.series.map((p) => ({ label: bucketLabel(p.month), amount: Number(p.amount) }));
  const total12m = data.reduce((sum, p) => sum + p.amount, 0);

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <CardTitle className="text-base">Tren Pendapatan (12 Bulan)</CardTitle>
            <p className="text-xs text-muted-foreground">
              Faktur langganan lunas · Total 12 bulan {formatRupiah(total12m)}
            </p>
          </div>
          <div className="text-right tabular-nums">
            <p className="text-sm font-bold text-foreground">{formatRupiah(Number(revenue.thisMonth))}</p>
            <p className="text-[11px] text-muted-foreground">{deltaLabel(revenue.deltaPct)}</p>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex-1">
        {total12m === 0 ? (
          <p className="flex h-[220px] items-center justify-center text-sm text-muted-foreground">
            Belum ada pembayaran tercatat.
          </p>
        ) : (
          <div
            role="img"
            aria-label={`Pendapatan bulan ini ${formatRupiah(Number(revenue.thisMonth))}, ${deltaLabel(revenue.deltaPct)}`}
            className="h-[220px]"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={16} />
                <YAxis tick={{ fontSize: 11 }} width={52} tickFormatter={(v: number) => formatAngkaRingkas(v)} />
                <Tooltip
                  formatter={(v) => [formatRupiah(Number(v)), "Pendapatan"]}
                  contentStyle={{
                    borderRadius: "10px",
                    borderColor: "hsl(var(--border))",
                    backgroundColor: "hsl(var(--popover))",
                    color: "hsl(var(--popover-foreground))",
                    fontSize: "12px"
                  }}
                />
                <Bar dataKey="amount" name="Pendapatan" fill="hsl(var(--chart-3))" radius={[5, 5, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
