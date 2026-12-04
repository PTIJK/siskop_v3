import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, apiPut, ApiRequestError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useFinancialVerification } from "@/features/financial-approval/useFinancialVerification";
import { AuthenticatorCancelled } from "@/features/onboarding/components/useAuthenticator";

const endpoint = "/platform/security/staff-mfa";
const queryKey = ["platform", "security", "staff-mfa"] as const;
type StaffMfaPolicy = { required: boolean };

export function StaffMfaSettings() {
  const client = useQueryClient();
  const verification = useFinancialVerification();
  const policy = useQuery({ queryKey, queryFn: () => apiFetch<StaffMfaPolicy>(endpoint) });
  const change = useMutation({
    mutationFn: async (required: boolean) => apiPut<StaffMfaPolicy>(endpoint, { required, idToken: await verification.verify() }),
    onSuccess: (data) => { client.setQueryData(queryKey, data); }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Autentikator staf</CardTitle>
        <CardDescription>
          Atur apakah admin platform, admin koperasi, dan staf yang mengelola akses wajib memakai kode autentikator saat masuk.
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
        {policy.data && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-sm font-medium">{policy.data.required ? "Wajib" : "Opsional"}</p>
            <Button type="button" variant="outline" disabled={change.isPending}
              onClick={() => change.mutate(!policy.data.required)}>
              {policy.data.required ? "Jadikan opsional" : "Wajibkan autentikator"}
            </Button>
          </div>
        )}
        {change.isError && !(change.error instanceof AuthenticatorCancelled) && (
          <p role="alert" className="text-sm text-destructive">
            {change.error instanceof ApiRequestError ? change.error.message : "Pengaturan belum tersimpan. Coba lagi."}
          </p>
        )}
        <p className="text-sm text-muted-foreground">
          Perubahan memerlukan kode autentikator baru. Akun yang sudah memasang autentikator tetap diminta kode saat masuk.
        </p>
      </CardContent>
      {verification.dialog}
    </Card>
  );
}
