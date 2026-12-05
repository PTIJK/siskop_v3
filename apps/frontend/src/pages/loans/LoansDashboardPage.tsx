import { FinancialApprovalList, useApprovalQueue } from "@/features/financial-approval/FinancialApprovalList";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { InstallmentFrequency, KOLCategory, LoanConfig } from "@siskop/types";
import { apiFetch, apiFetchPage } from "@/api/client";
import { formatRupiah } from "@/lib/format";
import { usePermissions } from "@/hooks/usePermissions";
import { DataTable, type ColumnDef } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { KOLBadge, KOL_ORDER, kolText } from "@/components/shared/KOLBadge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AlertTriangle, Plus } from "lucide-react";

interface LoanRow {
  id: string;
  member: { memberId: string; fullName: string; identityUnverified?: boolean };
  loanConfig: { name: string };
  principalAmount: string;
  totalAmount: string;
  monthlyPayment: string;
  remainingAmount: string;
  termMonths: number;
  status: string;
  kolCategory: string;
}

const LIMIT = 20;
const FREQUENCY = { DAILY: "harian", WEEKLY: "mingguan", MONTHLY: "bulanan" };

function LoansTable({
  status,
  search,
  onSearchChange,
  loanConfigId,
  kolCategory,
  unitId
}: {
  status?: string;
  search: string;
  onSearchChange: (value: string) => void;
  loanConfigId?: string;
  kolCategory?: KOLCategory;
  unitId?: string;
}) {
  const navigate = useNavigate();
  const [page, setPage] = useState(1);

  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ["loans", { page, search, status, loanConfigId, kolCategory, unitId }],
    placeholderData: keepPreviousData,
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
      if (search) params.set("search", search);
      if (status) params.set("status", status);
      if (loanConfigId) params.set("loanConfigId", loanConfigId);
      if (kolCategory) params.set("kolCategory", kolCategory);
      if (unitId) params.set("unitId", unitId);
      return apiFetchPage<LoanRow[]>(`/loans?${params}`);
    }
  });

  const rows = data?.items ?? [];
  const total = data?.meta.total ?? 0;
  const columns: ColumnDef<LoanRow>[] = [
    {
      header: "Anggota",
      cell: ({ row: { original } }) => (
        <div>
          <p className="font-medium">{original.member.fullName}</p>
          <p className="font-mono text-xs text-muted-foreground">{original.member.memberId}</p>
        </div>
      )
    },
    { header: "Jenis Pembiayaan", cell: ({ row: { original } }) => original.loanConfig.name },
    { header: "Pokok", cell: ({ row: { original } }) => formatRupiah(original.principalAmount) },
    { header: "Total", cell: ({ row: { original } }) => formatRupiah(original.totalAmount) },
    { header: "Angsuran/bln", cell: ({ row: { original } }) => formatRupiah(original.monthlyPayment) },
    {
      header: "Sisa",
      cell: ({ row: { original } }) => <span className="font-semibold text-warning">{formatRupiah(original.remainingAmount)}</span>
    },
    { header: "Tenor", cell: ({ row: { original } }) => original.termMonths + " bln" },
    { header: "Status", cell: ({ row: { original } }) => <Badge variant="outline">{original.status}</Badge> },
    { header: "KOL", cell: ({ row }) => <KOLBadge category={row.original.kolCategory} /> }
  ];

  return (
    <DataTable
      label="Daftar pinjaman"
      columns={columns}
      data={rows}
      isLoading={isPending}
      isError={isError}
      errorMessage={error?.message}
      onRetry={() => { void refetch(); }}
      pagination={{ page, limit: LIMIT, total, onPageChange: setPage }}
      getRowKey={(row) => row.id}
      onRowClick={(row) => navigate(`/loans/${row.id}`)}
      emptyMessage="Belum ada data pinjaman"
      search={{ value: search, onChange: (value) => { setPage(1); onSearchChange(value); }, placeholder: "Cari nama, ID anggota..." }}
    />
  );
}

export function LoansDashboardPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [params] = useSearchParams();
  const kolCategory = KOL_ORDER.find((category) => category === params.get("kolCategory"));
  const unitId = params.get("unitId") ?? undefined;
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");

  const { data: overdue } = useQuery({
    queryKey: ["loans", "overdue"],
    queryFn: () => apiFetch<unknown[]>("/loans/overdue")
  });
  const { data: loanConfigs = [] } = useQuery({
    queryKey: ["loans", "configs"],
    queryFn: () => apiFetch<LoanConfig[]>("/loans/configs")
  });
  const approvals = useApprovalQueue<{
    member: string; product: string; principal: string; total: string; rate: number; count: number;
    frequency: InstallmentFrequency; disbursedAt: string; firstInstallment: string; firstDueAt: string; maturityDate: string; rateNote?: string; notes?: string; force: boolean; acknowledgeBmpp: boolean;
  }>("/loans/approvals", can("loans", "create"));
  const overdueCount = overdue?.length ?? 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pinjaman"
        description="Kelola pinjaman anggota koperasi"
        actions={
          can("loans", "create") && (
            <Button onClick={() => navigate("/loans/new")}>
              <Plus className="mr-2 h-4 w-4" /> Ajukan Pinjaman
            </Button>
          )
        }
      />

      {approvals.data?.enabled && (
        <FinancialApprovalList path="/loans/approvals" title="Persetujuan pencairan" approvals={approvals.data.items}
          canApprove={can("loans", "update")} onApproved={() => { void approvals.refetch(); void queryClient.invalidateQueries({ queryKey: ["loans"] }); }}
          renderSummary={(item) => <>
            <p className="font-medium">{item.member} · {item.product}</p>
            <p className="text-sm">Pokok {formatRupiah(item.principal)} · Total {formatRupiah(item.total)} · Bunga atau margin {item.rate}%</p>
            <p className="text-sm">{item.count} cicilan {FREQUENCY[item.frequency]} · Rencana pencairan {item.disbursedAt}</p>
            <p className="text-sm">Cicilan pertama {formatRupiah(item.firstInstallment)} pada {item.firstDueAt} · Jatuh tempo terakhir {item.maturityDate}</p>
            {item.rateNote && <p className="text-sm">{item.rateNote}</p>}
            {item.notes && <p className="text-sm">{item.notes}</p>}
            {item.force && <p className="text-sm">Pengajuan tambahan untuk anggota dengan pinjaman aktif.</p>}
            {item.acknowledgeBmpp && <p className="text-sm">Pengaju mengonfirmasi peringatan BMPP.</p>}
          </>} />
      )}

      {overdueCount > 0 && (
        <div
          className="flex cursor-pointer items-center gap-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3"
          onClick={() => navigate("/loans/overdue")}
        >
          <AlertTriangle className="h-5 w-5 text-destructive" />
          <div className="flex-1">
            <p className="text-sm font-medium text-destructive">{overdueCount} anggota memiliki pinjaman bermasalah (MACET/DIRAGUKAN)</p>
          </div>
          <span className="text-xs text-destructive underline">Lihat detail →</span>
        </div>
      )}

      <div className="flex items-center gap-3">
        <Select value={typeFilter || "all"} onValueChange={(v) => setTypeFilter(v === "all" ? "" : v)}>
          <SelectTrigger className="w-56">
            <SelectValue placeholder="Semua Jenis Pembiayaan" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua Jenis Pembiayaan</SelectItem>
            {loanConfigs.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {kolCategory ? (
        <section aria-label="Pinjaman aktif menurut KOL" className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <Badge variant="outline">Pinjaman aktif · {kolText(kolCategory)}</Badge>
            <Button asChild variant="outline" size="sm">
              <Link to="/loans">Hapus filter KOL</Link>
            </Button>
          </div>
          <LoansTable key={JSON.stringify([typeFilter, kolCategory, unitId])} status="ACTIVE"
            search={search} onSearchChange={setSearch} loanConfigId={typeFilter} kolCategory={kolCategory} unitId={unitId} />
        </section>
      ) : (
        <Tabs defaultValue="all">
          <TabsList>
            <TabsTrigger value="all">Semua Pinjaman</TabsTrigger>
            <TabsTrigger value="active">Aktif</TabsTrigger>
            <TabsTrigger value="completed">Lunas</TabsTrigger>
          </TabsList>
          <TabsContent value="all" className="mt-4">
            <LoansTable key={typeFilter} search={search} onSearchChange={setSearch} loanConfigId={typeFilter} />
          </TabsContent>
          <TabsContent value="active" className="mt-4">
            <LoansTable key={typeFilter} status="ACTIVE" search={search} onSearchChange={setSearch} loanConfigId={typeFilter} />
          </TabsContent>
          <TabsContent value="completed" className="mt-4">
            <LoansTable key={typeFilter} status="COMPLETED" search={search} onSearchChange={setSearch} loanConfigId={typeFilter} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
