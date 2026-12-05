import { Link } from "react-router-dom";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import type { AttentionItem, AttentionSeverity } from "@siskop/types";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { SEVERITY_LABEL } from "./dashboardView";

const VARIANT = { critical: "destructive", warning: "warn", info: "outline" } as const;
const ORDER: Record<AttentionSeverity, number> = { critical: 0, warning: 1, info: 2 };

export function AttentionPanel({ items }: { items: AttentionItem[] }) {
  if (items.length === 0) {
    return (
      <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-4 py-2.5 text-sm">
        <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
        <span className="font-medium text-foreground">Semua indikator bisnis dan sistem dalam kondisi sehat.</span>
      </div>
    );
  }

  const sorted = [...items].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);

  return (
    <Card className="overflow-hidden border-border">
      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-4 py-2">
        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
          Perlu Tindakan Segera ({sorted.length})
        </span>
      </div>
      <CardContent className="p-0">
        <ul className="divide-y divide-border">
          {sorted.map((item) => {
            const inner = (
              <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-muted/40">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Badge variant={VARIANT[item.severity]} className="shrink-0">
                    {SEVERITY_LABEL[item.severity]}
                  </Badge>
                  <span className="truncate font-medium text-foreground">{item.message}</span>
                </div>
                {item.href ? (
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                ) : null}
              </div>
            );
            return (
              <li key={item.id}>
                {item.href ? (
                  <Link to={item.href} className="block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    {inner}
                  </Link>
                ) : (
                  inner
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
