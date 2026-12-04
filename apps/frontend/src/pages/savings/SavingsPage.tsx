import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { apiFetchPage } from "@/api/client";
import { formatRupiah } from "@/lib/format";
import { usePermissions } from "@/hooks/usePermissions";
import { DataTable, type ColumnDef } from "@/components/shared/DataTable";
import { PageHeader } from "@/components/shared/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChevronRight, PiggyBank } from "lucide-react";
import type { MemberSavingsSummary } from "@siskop/types";

const LIMIT = 20;

export function SavingsPage() {
  const navigate = useNavigate();
  const { can } = usePermissions();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");

  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ["savings", { page, search, typeFilter }],
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiFetchPage<MemberSavingsSummary[]>(
        `/savings/by-member?page=${page}&limit=${LIMIT}${search ? `&search=${encodeURIComponent(search)}` : ""}${
          typeFilter ? `&type=${typeFilter}` : ""
        }`
      )
  });

  const live = data?.items ?? [];
  const total = data?.meta.total ?? 0;
  const columns: ColumnDef<MemberSavingsSummary>[] = [
    {
      header: "Anggota",
      cell: ({ row: { original } }) => (
        <div>
          <button
            type="button"
            className="font-medium hover:underline"
            onClick={(e) => {
              e.stopPropagation();
              navigate(`/members/${original.memberId}`);
            }}
          >
            {original.fullName}
          </button>
          <p className="font-mono text-xs text-muted-foreground">{original.memberNumber}</p>
        </div>
      )
    },
    { header: "No. Rekening Anggota", cell: ({ row }) => <span className="font-mono text-xs">{row.original.accountNumber}</span> },
    {
      header: "Rekening Simpanan",
      cell: ({ row: { original } }) => (
        <div className="flex flex-wrap gap-1">
          {original.savings.map((s) => (
            <Badge key={s.id} variant="secondary" className="text-xs">
              {s.type}
            </Badge>
          ))}
        </div>
      )
    },
    {
      header: "Total Saldo",
      className: "text-right",
      cell: ({ row: { original } }) => <span className="font-semibold">{formatRupiah(original.totalBalance)}</span>
    }
  ];
  const renderAccounts = (row: MemberSavingsSummary) => (
    <ul className="divide-y">
      {row.savings.map((s) => (
        <li key={s.id}>
          <button
            type="button"
            className="flex w-full items-center gap-3 rounded px-2 py-2 text-left text-sm hover:bg-muted"
            onClick={(e) => {
              e.stopPropagation();
              navigate(`/savings/${s.id}`);
            }}
          >
            <span className="flex-1">{s.name}</span>
            <Badge variant="outline" className="text-xs">
              {s.type}
            </Badge>
            <span className="w-36 text-right font-medium">{formatRupiah(s.balance)}</span>
            <ChevronRight className="h-4 w-4 text-muted-foreground" />
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Simpanan"
        description="Rekening simpanan per anggota. Untuk setor atau tarik, buka Setor dan tarik di menu."
        actions={
          can("savings", "create") && (
            <Button onClick={() => navigate("/savings/new?mode=buka")}>
              <PiggyBank aria-hidden="true" /> Buka rekening
            </Button>
          )
        }
      />

      <div className="flex items-center gap-3">
        <Select
          value={typeFilter || "all"}
          onValueChange={(v) => {
            setTypeFilter(v === "all" ? "" : v);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Semua Jenis" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Semua Jenis</SelectItem>
            <SelectItem value="POKOK">Simpanan Pokok</SelectItem>
            <SelectItem value="WAJIB">Simpanan Wajib</SelectItem>
            <SelectItem value="POKOK_WAJIB">Simpanan Pokok + Wajib</SelectItem>
            <SelectItem value="SUKARELA">Simpanan Sukarela</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <DataTable
        label="Daftar simpanan"
        columns={columns}
        data={live}
        isLoading={isPending}
        isError={isError}
        errorMessage={error?.message}
        onRetry={() => { void refetch(); }}
        search={{
          value: search,
          onChange: (v) => {
            setSearch(v);
            setPage(1);
          },
          placeholder: "Cari nama anggota..."
        }}
        pagination={{ page, limit: LIMIT, total, onPageChange: setPage }}
        getRowKey={(row) => row.memberId}
        canExpandRow={() => true}
        renderExpanded={renderAccounts}
        emptyMessage="Belum ada rekening simpanan"
      />
    </div>
  );
}
