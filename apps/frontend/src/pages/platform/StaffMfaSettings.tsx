import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, apiPut, ApiRequestError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useFinancialVerification } from "@/features/financial-approval/useFinancialVerification";
import { AuthenticatorCancelled } from "@/features/onboarding/components/useAuthenticator";

const endpoint = "/platform/security/staff-mfa";
const queryKey = ["platform", "security", "staff-mfa"] as const;
type StaffMfaPolicy = { required: boolean; cleanupPending: boolean; ordinaryOnlyOff: boolean };

export function StaffMfaSettings() {
  const client = useQueryClient();
  const verification = useFinancialVerification();
  const policy = useQuery({
    queryKey,
    queryFn: () => apiFetch<StaffMfaPolicy>(endpoint),
    refetchInterval: (query) => query.state.data?.cleanupPending ? 15_000 : false
  });
  const change = useMutation({
    mutationFn: async (required: boolean) => apiPut<StaffMfaPolicy>(endpoint, { required, idToken: await verification.verify() }),
    onSuccess: (data) => { client.setQueryData(queryKey, data); }
  });

  const settings = policy.data;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Autentikator staf</CardTitle>
        <CardDescription>
          Saat dinonaktifkan untuk staf biasa, akun email dan kata sandi kembali bisa masuk tanpa kode. Admin platform, pengelola akses dan pengaturan, serta petugas pencairan tetap memakai autentikator.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {policy.isPending && <p role="status" className="text-sm">Memuat pengaturan autentikator…</p>}
        {policy.isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-destructive">Pengaturan autentikator belum dapat dimuat.</p>
            <Button type="button" variant="outline" onClick={() => void policy.refetch()}>Coba lagi</Button>
          </div>
        )}
        {settings && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-sm font-medium">
              {settings.required ? "Wajib" : settings.ordinaryOnlyOff ? "Nonaktif untuk staf biasa" : "Opsional"}
            </p>
            <div className="flex flex-wrap gap-2">
              {!settings.required && (
                <Button type="button" variant="outline" disabled={change.isPending} onClick={() => change.mutate(true)}>
                  Wajibkan autentikator
                </Button>
              )}
              {!settings.ordinaryOnlyOff && (
                <Button type="button" variant="outline" disabled={change.isPending} onClick={() => change.mutate(false)}>
                  Nonaktifkan untuk staf biasa
                </Button>
              )}
            </div>
          </div>
        )}
        {change.isError && !(change.error instanceof AuthenticatorCancelled) && (
          <p role="alert" className="text-sm text-destructive">
            {change.error instanceof ApiRequestError ? change.error.message : "Pengaturan belum tersimpan. Coba lagi."}
          </p>
        )}
        {policy.data?.cleanupPending && (
          <p role="status" className="text-sm text-muted-foreground">Autentikator staf biasa masih diproses. Beberapa akun mungkin masih diminta kode saat masuk.</p>
        )}
        <p className="text-sm text-muted-foreground">
          Perubahan memerlukan kode autentikator baru. Staf yang autentikatornya dilepas harus menyiapkannya kembali jika diwajibkan lagi.
        </p>
      </CardContent>
      {verification.dialog}
    </Card>
  );
}
