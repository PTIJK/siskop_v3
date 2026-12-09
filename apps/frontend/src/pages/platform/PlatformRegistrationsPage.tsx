import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, Clock, XCircle } from "lucide-react";
import type { RegistrationApplicationList, RegistrationApplicationRow, RegistrationApplicationStatus } from "@siskop/types";
import { apiFetch } from "@/api/client";
import { useAuth } from "@/stores/auth";
import { formatTanggalPendek } from "@/lib/format";
import { DataTable, type ColumnDef } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import {
  kindLabel,
  listPath,
  locationLabel,
  PAGE_SIZE,
  principleLabel,
  STATUS_FILTERS,
  statusLabel,
  type StatusFilter
} from "./registrations/view";

const STATUS_BADGE = {
  PENDING: { variant: "secondary", Icon: Clock },
  APPROVED: { variant: "default", Icon: CheckCircle2 },
  REJECTED: { variant: "destructive", Icon: XCircle }
} as const;

function StatusBadge({ status }: { status: RegistrationApplicationStatus }) {
  const { variant, Icon } = STATUS_BADGE[status];
  return (
    <Badge variant={variant} className="gap-1">
      <Icon className="h-3 w-3" aria-hidden="true" />
      {statusLabel(status)}
    </Badge>
  );
}

const columns: ColumnDef<RegistrationApplicationRow>[] = [
  { header: "Tanggal daftar", cell: ({ row: { original: r } }) => formatTanggalPendek(r.submittedAt) },
  { header: "Nama koperasi", cell: ({ row: { original: r } }) => <span className="font-medium">{r.tenantName}</span> },
  { header: "NIK koperasi", cell: ({ row: { original: r } }) => <span className="tabular-nums">{r.cooperativeNik ?? "-"}</span> },
  { header: "Jenis", cell: ({ row: { original: r } }) => kindLabel(r.cooperativeKind) },
  { header: "Prinsip", cell: ({ row: { original: r } }) => principleLabel(r.operationType) },
  { header: "Kota/Provinsi", cell: ({ row: { original: r } }) => locationLabel(r.city, r.province) },
  { header: "Paket", cell: ({ row: { original: r } }) => r.packageName },
  { header: "Status", cell: ({ row: { original: r } }) => <StatusBadge status={r.status} /> }
];

export function PlatformRegistrationsPage() {
  const role = useAuth((s) => s.user?.role);
  const navigate = useNavigate();
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);

  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ["platform", "registrations", status, q.trim(), page],
    queryFn: () => apiFetch<RegistrationApplicationList>(listPath({ status, q, page })),
    enabled: role === "super_admin"
  });

  if (role !== "super_admin") return <Navigate to="/dashboard" replace />;

  const filtered = status !== "ALL" || q.trim() !== "";

  return (
    <div className="space-y-6">
      <PageHeader title="Pendaftaran Koperasi" description="Semua pendaftaran dari halaman daftar, terbaru di atas." />
      <DataTable
        label="Pendaftaran koperasi"
        columns={columns}
        data={data?.items ?? []}
        getRowKey={(r) => r.id}
        onRowClick={(r) => navigate(`/platform/registrations/${r.id}`)}
        isLoading={isPending}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        onRetry={refetch}
        emptyMessage={filtered ? "Tidak ada pendaftaran yang cocok" : "Belum ada pendaftaran"}
        emptyDescription={filtered ? "Ubah filter atau kata kunci pencarian." : "Pendaftaran baru muncul di sini."}
        search={{
          value: q,
          onChange: (value) => {
            if (value === q) return;
            setQ(value);
            setPage(1);
          },
          placeholder: "Cari nama atau NIK koperasi"
        }}
        chips={{
          label: "Filter status",
          value: status,
          options: STATUS_FILTERS.map((f) => (f.value === "PENDING" ? { ...f, count: data?.pendingCount } : f)),
          onChange: (value) => {
            setStatus(value as StatusFilter);
            setPage(1);
          }
        }}
        pagination={{ page, limit: PAGE_SIZE, total: data?.total ?? 0, onPageChange: setPage }}
      />
    </div>
  );
}
