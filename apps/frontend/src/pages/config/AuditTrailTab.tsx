import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { AuditLog } from "@siskop/types";
import { apiFetchPage } from "@/api/client";
import { DataTable, type ColumnDef } from "@/components/shared/DataTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const LIMIT = 20;

/** Local to this tab: nowhere else in the app shows a timestamp down to the minute yet. */
function formatWaktu(iso: string): string {
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

export function AuditTrailTab() {
  const [page, setPage] = useState(1);
  const [reference, setReference] = useState("");
  const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
  if (reference) params.set("reference", reference);

  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ["audit-log", { page, reference }],
    queryFn: () => apiFetchPage<AuditLog[]>(`/audit-log?${params}`)
  });

  const columns: ColumnDef<AuditLog>[] = [
    { header: "Waktu", cell: ({ row }) => formatWaktu(row.original.createdAt) },
    { header: "Pengguna", cell: ({ row }) => row.original.actorName ?? "Sistem" },
    { header: "Aktivitas", accessorKey: "action", className: "font-mono text-xs" },
    { header: "No. transaksi", cell: ({ row }) => <span className="break-all font-mono text-xs">{row.original.reference ?? "—"}</span> },
    {
      header: "Objek",
      cell: ({ row }) =>
        row.original.entityType
          ? `${row.original.entityType}${row.original.entityId ? ` · ${row.original.entityId}` : ""}`
          : "-"
    }
  ];

  return (
    <div className="space-y-4">
      <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
        event.preventDefault();
        setReference(String(new FormData(event.currentTarget).get("reference") ?? "").trim());
        setPage(1);
      }}>
        <div className="w-full max-w-md space-y-1.5">
          <Label htmlFor="audit-reference">No. transaksi</Label>
          <Input id="audit-reference" name="reference" maxLength={128} />
        </div>
        <Button type="submit" variant="outline">Cari</Button>
      </form>
      <DataTable
        columns={columns}
        data={data?.items ?? []}
        isLoading={isPending}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        onRetry={refetch}
        pagination={{ page, limit: LIMIT, total: data?.meta.total ?? 0, onPageChange: setPage }}
        emptyMessage={reference ? "Tidak ada aktivitas dengan nomor transaksi ini" : "Belum ada aktivitas tercatat"}
      />
    </div>
  );
}
