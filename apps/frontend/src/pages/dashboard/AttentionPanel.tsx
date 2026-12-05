import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { AttentionItem, AttentionTone } from "./attention";

const TONE_BADGE: Record<AttentionTone, string> = {
  bad: "bg-destructive/15 text-destructive",
  warn: "bg-warning/15 text-warning",
  info: "bg-info/15 text-info"
};

const TONE_WORD: Record<AttentionTone, string> = {
  bad: "Mendesak",
  warn: "Tinjau",
  info: "Info"
};

function TaskRow({ item }: { item: AttentionItem }) {
  return (
    <li>
      <Link
        to={item.to}
        className="group flex items-start gap-3 rounded-xl border border-border/60 bg-background/55 px-3 py-2.5 transition-colors hover:border-primary/40 hover:bg-background/85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:border-white/10 dark:bg-white/[0.03]"
      >
        <div
          aria-hidden="true"
          className={cn("mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-bold tabular-nums", TONE_BADGE[item.tone])}
        >
          {item.count}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h3 className="text-sm font-semibold leading-snug text-foreground">{item.title}</h3>
            <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold", TONE_BADGE[item.tone])}>
              {TONE_WORD[item.tone]}
            </span>
          </div>
          <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{item.detail}</p>
        </div>
        <ArrowRight
          className="mt-2 h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

interface AttentionPanelProps {
  items: AttentionItem[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}

const VISIBLE = 4;

export function AttentionPanel({ items, isLoading, isError, onRetry }: AttentionPanelProps) {
  const shown = items.slice(0, VISIBLE);
  const rest = items.slice(VISIBLE);
  return (
    <section
      aria-labelledby="attention-heading"
      className="flex h-full flex-col rounded-xl border border-border bg-card/90 p-5 shadow-sm backdrop-blur-md dark:border-white/[0.08] dark:bg-card/85"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="attention-heading" className="text-sm font-bold tracking-tight text-foreground">
          Perlu Keputusan
        </h2>
        {items.length > 0 && (
          <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-semibold tabular-nums text-destructive">
            {items.length} prioritas
          </span>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-2" aria-busy="true" role="status">
          <span className="sr-only">Memuat prioritas</span>
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-14 w-full rounded-xl" />
          ))}
        </div>
      ) : isError ? (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-3.5 text-sm">
          <p className="flex items-center gap-2 font-semibold text-destructive">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            Data belum bisa dimuat
          </p>
          <Button size="sm" variant="outline" onClick={onRetry}>
            Coba lagi
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-1 items-center gap-3 rounded-xl border border-border/60 bg-background/40 p-4 dark:border-white/10">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-foreground">Semua terkendali</p>
            <p className="text-xs text-muted-foreground">Tidak ada tunggakan mendesak atau persetujuan tertunda.</p>
          </div>
        </div>
      ) : (
        <>
          <ul className="space-y-2">
            {shown.map((item) => (
              <TaskRow key={item.id} item={item} />
            ))}
          </ul>
          {rest.length > 0 && (
            <details className="mt-2">
              <summary className="cursor-pointer py-1 text-xs font-semibold text-muted-foreground hover:text-foreground">
                +{rest.length} lainnya
              </summary>
              <ul className="mt-1.5 space-y-2">
                {rest.map((item) => (
                  <TaskRow key={item.id} item={item} />
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </section>
  );
}
