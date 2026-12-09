import { useState } from "react";
import type { RegionRow } from "@siskop/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { topRegions } from "./dashboardView";

const METRICS = [
  { key: "tenants", label: "Koperasi" },
  { key: "members", label: "Anggota" },
  { key: "users", label: "Staf" }
] as const;

export function RegionPanel({ regions }: { regions: RegionRow[] }) {
  const [metric, setMetric] = useState<(typeof METRICS)[number]["key"]>("tenants");
  const rows = topRegions(regions, 8);
  const total = regions.reduce((sum, r) => sum + r[metric], 0);
  const maxVal = Math.max(1, ...rows.map((r) => r[metric]));

  return (
    <Card className="flex flex-col">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Sebaran Wilayah</CardTitle>
            <p className="text-xs text-muted-foreground">Peringkat provinsi koperasi &amp; porsi pasar</p>
          </div>
          <div className="flex gap-1" role="group" aria-label="Ukuran sebaran">
            {METRICS.map((m) => (
              <Button
                key={m.key}
                type="button"
                size="sm"
                variant={metric === m.key ? "default" : "outline"}
                aria-pressed={metric === m.key}
                onClick={() => setMetric(m.key)}
              >
                {m.label}
              </Button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex-1">
        {rows.length === 0 ? (
          <p className="flex h-[220px] items-center justify-center text-sm text-muted-foreground">Belum ada koperasi.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="h-8 text-xs">Provinsi</TableHead>
                <TableHead className="h-8 text-xs">Distribusi</TableHead>
                <TableHead className="h-8 text-right text-xs">Jumlah</TableHead>
                <TableHead className="h-8 text-right text-xs">Porsi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const value = row[metric];
                const pct = total > 0 ? Math.round((value / total) * 100) : 0;
                const barWidth = Math.max(4, Math.round((value / maxVal) * 100));
                return (
                  <TableRow key={row.code ?? "unset"}>
                    <TableCell className="py-2 text-xs font-medium">
                      {row.code === null ? (
                        <span className="italic text-muted-foreground">{row.name}</span>
                      ) : (
                        row.name
                      )}
                    </TableCell>
                    <TableCell className="w-[34%] py-2">
                      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-[hsl(var(--chart-3))]"
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                    </TableCell>
                    <TableCell className="py-2 text-right text-xs font-semibold tabular-nums">
                      {value.toLocaleString("id-ID")}
                    </TableCell>
                    <TableCell className="py-2 text-right text-xs tabular-nums text-muted-foreground">
                      {pct}%
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
