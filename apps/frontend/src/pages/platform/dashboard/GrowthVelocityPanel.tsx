import { useId, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MemberPoint, PlatformGrowthPoint } from "@siskop/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { bucketLabel } from "./dashboardView";

type TabKey = "tenants" | "newMembers" | "totalMembers";

const TABS: { key: TabKey; label: string }[] = [
  { key: "tenants", label: "Koperasi & Staf" },
  { key: "newMembers", label: "Anggota Baru" },
  { key: "totalMembers", label: "Total Anggota" }
];

interface GrowthVelocityPanelProps {
  growth: PlatformGrowthPoint[];
  members: { series: MemberPoint[]; total: number };
}

export function GrowthVelocityPanel({ growth, members }: GrowthVelocityPanelProps) {
  const [tab, setTab] = useState<TabKey>("tenants");
  const gradId = useId();

  const chartData: { label: string; primary: number; secondary?: number }[] =
    tab === "tenants"
      ? growth.map((r) => ({ label: bucketLabel(r.bucket), primary: r.tenants, secondary: r.users }))
      : members.series.map((r) => ({
          label: bucketLabel(r.bucket),
          primary: tab === "newMembers" ? r.newMembers : r.totalMembers
        }));

  const primaryName =
    tab === "tenants" ? "Koperasi baru" : tab === "newMembers" ? "Anggota baru" : "Total anggota";

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Kecepatan Pertumbuhan</CardTitle>
            <p className="text-xs text-muted-foreground">
              Akuisisi koperasi, staf, dan total anggota ({members.total.toLocaleString("id-ID")})
            </p>
          </div>
          <div className="flex gap-1" role="tablist" aria-label="Metrik pertumbuhan">
            {TABS.map((item) => (
              <Button
                key={item.key}
                type="button"
                size="sm"
                role="tab"
                aria-selected={tab === item.key}
                variant={tab === item.key ? "default" : "outline"}
                onClick={() => setTab(item.key)}
              >
                {item.label}
              </Button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex-1">
        {chartData.length === 0 ? (
          <p className="flex h-[240px] items-center justify-center text-sm text-muted-foreground">
            Belum ada data pada rentang ini.
          </p>
        ) : (
          <div role="img" aria-label={`Grafik ${primaryName}`} className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(var(--chart-3))" stopOpacity={0.28} />
                    <stop offset="95%" stopColor="hsl(var(--chart-3))" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" minTickGap={20} />
                <YAxis tick={{ fontSize: 11 }} width={44} allowDecimals={false} />
                <Tooltip
                  formatter={(v, name) => [Number(v).toLocaleString("id-ID"), String(name)]}
                  contentStyle={{
                    borderRadius: "10px",
                    borderColor: "hsl(var(--border))",
                    backgroundColor: "hsl(var(--popover))",
                    color: "hsl(var(--popover-foreground))",
                    fontSize: "12px"
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="primary"
                  name={primaryName}
                  stroke="hsl(var(--chart-3))"
                  strokeWidth={2}
                  fill={`url(#${gradId})`}
                />
                {tab === "tenants" ? (
                  <Area
                    type="monotone"
                    dataKey="secondary"
                    name="Staf baru"
                    stroke="hsl(var(--chart-2))"
                    strokeWidth={2}
                    strokeDasharray="4 3"
                    fill="none"
                  />
                ) : null}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
