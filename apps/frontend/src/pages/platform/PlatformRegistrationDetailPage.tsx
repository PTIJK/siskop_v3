import { Link, Navigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import type { RegistrationApplicationDetail } from "@siskop/types";
import { apiFetch } from "@/api/client";
import { useAuth } from "@/stores/auth";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { detailSections } from "./registrations/detail";
import { statusLabel } from "./registrations/view";
import { RegistrationDecision } from "./registrations/RegistrationDecision";

export function PlatformRegistrationDetailPage() {
  const role = useAuth((s) => s.user?.role);
  const { id = "" } = useParams();
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: ["platform", "registrations", "detail", id],
    queryFn: () => apiFetch<RegistrationApplicationDetail>(`/platform/registrations/${encodeURIComponent(id)}`),
    enabled: role === "super_admin",
    // Holds a person's NIK: drop it from memory as soon as the page is left.
    gcTime: 0
  });

  if (role !== "super_admin") return <Navigate to="/dashboard" replace />;

  return (
    <div className="space-y-6">
      <Button asChild variant="ghost" size="sm">
        <Link to="/platform/registrations">
          <ArrowLeft aria-hidden="true" /> Kembali ke daftar
        </Link>
      </Button>

      {isPending ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : isError ? (
        <div role="alert" className="space-y-3">
          <p className="text-destructive">{error instanceof Error ? error.message : "Data belum bisa dimuat."}</p>
          <Button variant="outline" onClick={() => void refetch()}>
            Coba lagi
          </Button>
        </div>
      ) : (
        <>
          <PageHeader title={data.cooperative.name} description={`Status: ${statusLabel(data.status)}`} />
          <RegistrationDecision detail={data} />
          <div className="grid gap-4 lg:grid-cols-2">
            {detailSections(data).map((section) => (
              <Card key={section.title}>
                <CardHeader>
                  <CardTitle className="text-base">{section.title}</CardTitle>
                </CardHeader>
                <CardContent>
                  <dl className="space-y-3 text-sm">
                    {section.rows.map(([label, value]) => (
                      <div key={label} className="grid gap-1 sm:grid-cols-[180px_1fr]">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="break-words font-medium">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
