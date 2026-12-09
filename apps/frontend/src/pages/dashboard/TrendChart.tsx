import { useId, useState, type ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatAngkaRingkas, formatRupiah } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export interface TrendSeries {
  key: string;
  name: string;
  color: string;
  dashed?: boolean;
}

interface TrendChartProps {
  title: string;
  description?: string;
  data: { month: string; [key: string]: number | string }[];
  series: TrendSeries[];
  height?: number;
  isLoading?: boolean;
  isError?: boolean;
  filter?: ReactNode;
}

function summarize(data: TrendChartProps["data"], series: TrendSeries[]): string {
  if (data.length === 0) return "Belum ada data.";
  const first = data[0];
  const last = data[data.length - 1];
  if (!first || !last) return "Belum ada data.";
  return series
    .map((s) => `${s.name}: ${formatRupiah(Number(first[s.key] ?? 0))} (${first.month}) → ${formatRupiah(Number(last[s.key] ?? 0))} (${last.month})`)
    .join(". ");
}

function Tip({ active, payload, label }: { active?: boolean; payload?: { name?: string; value: number; color?: string }[]; label?: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-border/80 bg-popover/95 px-3 py-2 shadow-lg backdrop-blur-md">
      <p className="mb-1 text-xs font-semibold text-muted-foreground">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2 text-xs font-bold tabular-nums text-foreground">
          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: p.color }} aria-hidden="true" />
          <span className="font-normal text-muted-foreground">{p.name}:</span>
          {formatRupiah(p.value)}
        </p>
      ))}
    </div>
  );
}

export function TrendChart({ title, description, data, series, height = 220, isLoading, isError, filter }: TrendChartProps) {
  const [asTable, setAsTable] = useState(false);
  const tableId = useId();
  const gradPrefix = useId().replace(/:/g, "");

  return (
    <div className="rounded-xl border border-border bg-card/90 p-5 shadow-sm backdrop-blur-md dark:border-white/[0.08] dark:bg-card/85">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-foreground">{title}</h3>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {!asTable && (
            <div className="flex items-center gap-3 text-xs">
              {series.map((s) => (
                <span key={s.key} className="inline-flex items-center gap-1.5 font-medium text-muted-foreground">
                  <span
                    className="inline-block h-2 w-3.5 rounded-full"
                    style={{ backgroundColor: s.color, opacity: s.dashed ? 0.75 : 1 }}
                    aria-hidden="true"
                  />
                  {s.name}
                </span>
              ))}
            </div>
          )}
          {filter}
          <button
            type="button"
            aria-pressed={asTable}
            aria-controls={tableId}
            onClick={() => setAsTable((v) => !v)}
            className="rounded-lg border border-border/70 bg-background/60 px-2.5 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-muted dark:border-white/10"
          >
            {asTable ? "Grafik" : "Tabel"}
          </button>
        </div>
      </div>

      <div id={tableId}>
        {isLoading ? (
          <Skeleton className="w-full rounded-xl" style={{ height }} />
        ) : isError ? (
          <p className="py-10 text-center text-xs text-muted-foreground">Grafik belum bisa dimuat.</p>
        ) : data.length === 0 ? (
          <p className="py-10 text-center text-xs text-muted-foreground">Belum ada transaksi pada periode ini.</p>
        ) : asTable ? (
          <Table aria-label={title} containerClassName="max-h-[220px] overflow-auto">
            <TableHeader>
              <TableRow>
                <TableHead className="h-8 text-xs">Bulan</TableHead>
                {series.map((s) => (
                  <TableHead key={s.key} className="h-8 text-right text-xs">
                    {s.name}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((row) => (
                <TableRow key={row.month}>
                  <TableCell className="py-1.5 text-xs">{row.month}</TableCell>
                  {series.map((s) => (
                    <TableCell key={s.key} className="py-1.5 text-right text-xs tabular-nums">
                      {formatRupiah(Number(row[s.key] ?? 0))}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div role="img" aria-label={`${title}. ${summarize(data, series)}`}>
            <ResponsiveContainer width="100%" height={height}>
              <AreaChart data={data} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  {series.map((s, idx) => (
                    <linearGradient key={s.key} id={`${gradPrefix}-${idx}`} x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={s.color} stopOpacity={idx === 0 ? 0.28 : 0.14} />
                      <stop offset="95%" stopColor={s.color} stopOpacity={0.01} />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} tickLine={false} axisLine={false} dy={4} />
                <YAxis tickFormatter={formatAngkaRingkas} tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} width={58} tickLine={false} axisLine={false} />
                <Tooltip content={<Tip />} />
                {series.map((s, idx) => (
                  <Area
                    key={s.key}
                    type="monotone"
                    dataKey={s.key}
                    name={s.name}
                    stroke={s.color}
                    strokeWidth={2.5}
                    strokeDasharray={s.dashed ? "5 4" : undefined}
                    fill={`url(#${gradPrefix}-${idx})`}
                    dot={{ r: 3, strokeWidth: 1.5 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
