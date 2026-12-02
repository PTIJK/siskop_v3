import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  SYSTEM_MAPPING_KINDS,
  type Account,
  type AccountMapping,
  type GenerateStandardCoaResult,
  type LoanConfig,
  type SavingConfig
} from "@siskop/types";
import { apiFetch, apiDelete, apiPost, ApiRequestError } from "@/api/client";
import { usePermissions } from "@/hooks/usePermissions";
import { useSubscription } from "@/hooks/useEntitlements";
import { useToast } from "@/hooks/use-toast";
import { DataTable, type ColumnDef } from "@/components/shared/DataTable";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { FormError } from "@/components/shared/FormError";
import { EntitlementNotice } from "@/components/shared/EntitlementNotice";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Plus, Sparkles } from "lucide-react";
import { UnpostedJournalBanner } from "./UnpostedJournalBanner";

const SOURCE_TYPES = ["SAVING_CONFIG", "LOAN_CONFIG", "SYSTEM"] as const;
// Per-config kinds (a mapping belongs to one saving/loan config) vs. the
// tenant-wide SYSTEM kinds Toko postings resolve through — a SYSTEM/DEPOSIT or
// config-scoped SALE_REVENUE mapping would never be read, so the dropdown only
// offers the kinds that make sense for the chosen source.
const CONFIG_KINDS = [
  "DEPOSIT",
  "WITHDRAWAL",
  "SAVING_INTEREST",
  "DISBURSEMENT",
  "PAYMENT_PRINCIPAL",
  "PAYMENT_INTEREST",
  "PAYMENT_PENALTY"
] as const;
const TRANSACTION_KINDS = [...CONFIG_KINDS, ...SYSTEM_MAPPING_KINDS] as const;

const KIND_LABEL: Record<(typeof TRANSACTION_KINDS)[number], string> = {
  DEPOSIT: "Setoran simpanan",
  WITHDRAWAL: "Penarikan simpanan",
  SAVING_INTEREST: "Bunga simpanan",
  DISBURSEMENT: "Pencairan pinjaman",
  PAYMENT_PRINCIPAL: "Angsuran pokok",
  PAYMENT_INTEREST: "Angsuran bunga",
  PAYMENT_PENALTY: "Denda keterlambatan",
  SALE_REVENUE: "Penjualan toko (tunai/transfer)",
  SALE_COGS: "Harga pokok penjualan toko",
  SALE_RECEIVABLE: "Penjualan toko (kredit anggota)",
  MEMBER_CREDIT_REPAYMENT: "Pelunasan kredit anggota",
  STOCK_PURCHASE: "Pembelian / restok stok toko"
};

const schema = z.object({
  sourceType: z.enum(SOURCE_TYPES),
  sourceId: z.string().optional(),
  transactionKind: z.enum(TRANSACTION_KINDS),
  debitAccountId: z.string().min(1, "Pilih akun debit"),
  creditAccountId: z.string().min(1, "Pilih akun kredit")
});
type FormValues = z.infer<typeof schema>;

export function AccountMappingsTab() {
  const { can } = usePermissions();
  const { data: subscription, isPending: subscriptionPending } = useSubscription();
  const { toast } = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [apiError, setApiError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<AccountMapping | null>(null);
  const [autoMapOpen, setAutoMapOpen] = useState(false);
  const queryClient = useQueryClient();

  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ["config", "account-mappings"],
    queryFn: () => apiFetch<AccountMapping[]>("/config/account-mappings"),
    retry: (failureCount, err) => err instanceof ApiRequestError && err.code === "FEATURE_NOT_ENTITLED" ? false : failureCount < 3
  });
  const { data: accounts } = useQuery({
    queryKey: ["config", "accounts"],
    queryFn: () => apiFetch<Account[]>("/config/accounts")
  });
  const { data: savingConfigs } = useQuery({
    queryKey: ["config", "saving-configs"],
    queryFn: () => apiFetch<SavingConfig[]>("/savings/configs")
  });
  const { data: loanConfigs } = useQuery({
    queryKey: ["config", "loan-configs"],
    queryFn: () => apiFetch<LoanConfig[]>("/loans/configs")
  });

  const {
    handleSubmit,
    reset,
    setValue,
    watch,
    formState: { errors, isSubmitting }
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { sourceType: "SAVING_CONFIG", sourceId: "", transactionKind: "DEPOSIT", debitAccountId: "", creditAccountId: "" }
  });
  const values = watch();

  const sourceOptions = values.sourceType === "SAVING_CONFIG" ? savingConfigs ?? [] : values.sourceType === "LOAN_CONFIG" ? loanConfigs ?? [] : [];
  const kindOptions: readonly FormValues["transactionKind"][] = values.sourceType === "SYSTEM" ? SYSTEM_MAPPING_KINDS : CONFIG_KINDS;

  const openCreate = () => {
    setApiError("");
    reset({ sourceType: "SAVING_CONFIG", sourceId: "", transactionKind: "DEPOSIT", debitAccountId: "", creditAccountId: "" });
    setDialogOpen(true);
  };

  const onSubmit = async (values: FormValues) => {
    setApiError("");
    try {
      await apiPost("/config/account-mappings", { ...values, sourceId: values.sourceId || undefined });
      toast({ title: "Pemetaan akun disimpan" });
      setDialogOpen(false);
      void refetch();
    } catch (err) {
      setApiError(err instanceof ApiRequestError ? err.message : "Terjadi kesalahan");
    }
  };

  const onDelete = async () => {
    if (!deleteTarget) return;
    try {
      await apiDelete(`/config/account-mappings/${deleteTarget.id}`);
      toast({ title: "Pemetaan akun dihapus" });
      setDeleteTarget(null);
      void refetch();
    } catch (err) {
      toast({
        title: "Gagal menghapus pemetaan",
        description: err instanceof ApiRequestError ? err.message : "Terjadi kesalahan",
        variant: "destructive"
      });
    }
  };

  const autoMap = async () => {
    try {
      const result = await apiPost<GenerateStandardCoaResult>("/config/accounts/generate-standard", {});
      toast({
        title:
          result.mappingsCreated + result.accountsCreated > 0
            ? `${result.mappingsCreated} pemetaan & ${result.accountsCreated} akun ditambahkan`
            : "Semua pemetaan standar sudah lengkap"
      });
      setAutoMapOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["config"] });
    } catch (err) {
      toast({
        title: "Gagal memetakan otomatis",
        description: err instanceof ApiRequestError ? err.message : "Terjadi kesalahan",
        variant: "destructive"
      });
    }
  };

  const columns: ColumnDef<AccountMapping>[] = [
    { header: "Sumber", cell: ({ row }) => <Badge variant="outline">{row.original.sourceType}</Badge> },
    { header: "Konfigurasi", cell: ({ row }) => row.original.sourceName ?? "—" },
    { header: "Jenis Transaksi", accessorKey: "transactionKind" },
    { header: "Akun Debit", accessorKey: "debitAccountName" },
    { header: "Akun Kredit", accessorKey: "creditAccountName" },
    {
      header: "Aksi",
      cell: ({ row }) =>
        can("accounting", "delete") && (
          <Button size="sm" variant="outline" onClick={() => setDeleteTarget(row.original)}>
            Hapus
          </Button>
        )
    }
  ];

  if (error instanceof ApiRequestError && error.code === "FEATURE_NOT_ENTITLED") {
    return <EntitlementNotice message={error.message} />;
  }

  return (
    <div className="space-y-4">
      <UnpostedJournalBanner />

      <DataTable
        columns={columns}
        data={data ?? []}
        isLoading={isPending}
        isError={isError}
        errorMessage={error instanceof Error ? error.message : undefined}
        onRetry={refetch}
        emptyMessage="Belum ada pemetaan akun — transaksi akan tercatat sebagai belum terposting sampai dipetakan"
        headerActions={
          can("accounting", "create") && (
            <div className="flex gap-2">
              {!subscriptionPending && (!subscription || subscription.features.includes("coa_standard_template")) && <Button variant="outline" onClick={() => setAutoMapOpen(true)}>
                <Sparkles className="mr-2 h-4 w-4" />
                Petakan Otomatis
              </Button>}
              <Button onClick={openCreate}>
                <Plus className="mr-2 h-4 w-4" />
                Tambah Pemetaan
              </Button>
            </div>
          )
        }
      />

      <ConfirmDialog
        open={autoMapOpen}
        onOpenChange={setAutoMapOpen}
        title="Petakan otomatis"
        description="Membuat pemetaan akun default untuk setiap konfigurasi simpanan/pinjaman (dan penjualan toko bila ada unit Toko). Akun standar koperasi yang belum ada ikut ditambahkan. Pemetaan dan akun yang sudah ada tidak akan diubah — aman dijalankan lebih dari sekali."
        confirmLabel="Petakan Otomatis"
        onConfirm={autoMap}
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tambah Pemetaan Akun</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
            {apiError && <FormError error={apiError} />}

            <div className="space-y-1.5">
              <Label>Sumber *</Label>
              <Select
                value={values.sourceType}
                onValueChange={(v: FormValues["sourceType"]) => {
                  setValue("sourceType", v);
                  setValue("sourceId", "");
                  // The previous kind may not exist for the new source — start from that source's first one.
                  setValue("transactionKind", v === "SYSTEM" ? SYSTEM_MAPPING_KINDS[0] : CONFIG_KINDS[0]);
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="SAVING_CONFIG">Konfigurasi Simpanan</SelectItem>
                  <SelectItem value="LOAN_CONFIG">Konfigurasi Pinjaman</SelectItem>
                  <SelectItem value="SYSTEM">Sistem (umum)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {values.sourceType !== "SYSTEM" && (
              <div className="space-y-1.5">
                <Label>Konfigurasi *</Label>
                <Select value={values.sourceId} onValueChange={(v) => setValue("sourceId", v)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Pilih konfigurasi" />
                  </SelectTrigger>
                  <SelectContent>
                    {sourceOptions.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Jenis Transaksi *</Label>
              <Select value={values.transactionKind} onValueChange={(v: FormValues["transactionKind"]) => setValue("transactionKind", v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {kindOptions.map((k) => (
                    <SelectItem key={k} value={k}>
                      {KIND_LABEL[k]} ({k})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Akun Debit *</Label>
                <Select value={values.debitAccountId} onValueChange={(v) => setValue("debitAccountId", v)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Pilih akun" />
                  </SelectTrigger>
                  <SelectContent>
                    {(accounts ?? []).map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.code} — {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.debitAccountId && <p className="text-xs text-destructive">{errors.debitAccountId.message}</p>}
              </div>
              <div className="space-y-1.5">
                <Label>Akun Kredit *</Label>
                <Select value={values.creditAccountId} onValueChange={(v) => setValue("creditAccountId", v)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Pilih akun" />
                  </SelectTrigger>
                  <SelectContent>
                    {(accounts ?? []).map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.code} — {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {errors.creditAccountId && <p className="text-xs text-destructive">{errors.creditAccountId.message}</p>}
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Batal
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? "Menyimpan..." : "Simpan"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteTarget}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Hapus pemetaan akun?"
        description="Transaksi baru untuk konfigurasi dan jenis transaksi ini tidak akan terposting ke jurnal sampai dipetakan ulang."
        variant="destructive"
        onConfirm={onDelete}
      />
    </div>
  );
}
