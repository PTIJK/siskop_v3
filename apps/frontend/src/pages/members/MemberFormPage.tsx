import { useEffect, useState } from "react";
import { KtpDocument, useKtpPreview } from "./ktp-preview";
import { useQueryClient } from "@tanstack/react-query";
import { SUBSCRIPTION_KEY } from "@/hooks/useEntitlements";
import { useNavigate, useParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import type { Member } from "@siskop/types";
import { apiFetch, apiPost, apiPut, apiUpload, ApiRequestError } from "@/api/client";
import { PageHeader } from "@/components/shared/PageHeader";
import { FormError } from "@/components/shared/FormError";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import { Upload, X } from "lucide-react";

const memberSchema = z.object({
  fullName: z.string().min(2, "Nama minimal 2 karakter"),
  nik: z.string().length(16, "NIK harus 16 digit").regex(/^\d+$/, "NIK hanya angka"),
  address: z.string().min(10, "Alamat minimal 10 karakter"),
  birthPlace: z.string().min(2, "Tempat lahir wajib diisi"),
  birthDate: z.string().min(1, "Tanggal lahir wajib diisi"),
  occupation: z.string().min(2, "Pekerjaan wajib diisi")
});

const unverifiedSchema = memberSchema.extend({
  nik: memberSchema.shape.nik.or(z.literal("")),
  address: memberSchema.shape.address.or(z.literal("")),
  birthPlace: memberSchema.shape.birthPlace.or(z.literal("")),
  birthDate: memberSchema.shape.birthDate.or(z.literal("")),
  occupation: memberSchema.shape.occupation.or(z.literal(""))
});

type MemberForm = z.infer<typeof memberSchema>;

export function MemberFormPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = !!id;
  const navigate = useNavigate();
  const client = useQueryClient();
  const { toast } = useToast();
  const [apiError, setApiError] = useState("");
  const [ktpFile, setKtpFile] = useState<File | null>(null);
  const [storedKtp, setStoredKtp] = useState<string | null>(null);
  const [localKtp, setLocalKtp] = useState<string | null>(null);
  const storedPreview = useKtpPreview(storedKtp);
  const ktpPreview = ktpFile ? localKtp : storedPreview?.url;
  const ktpType = ktpFile?.type ?? storedPreview?.type;

  useEffect(() => {
    if (!ktpFile) return;
    const url = URL.createObjectURL(ktpFile);
    setLocalKtp(url);
    return () => {
      URL.revokeObjectURL(url);
      setLocalKtp(null);
    };
  }, [ktpFile]);
  const [memberInfo, setMemberInfo] = useState<{ memberId: string; accountNumber: string } | null>(null);
  const [isPengurus, setIsPengurus] = useState(false);
  const [isPengawas, setIsPengawas] = useState(false);
  const [identityUnverified, setIdentityUnverified] = useState(false);
  const [verifyIdentity, setVerifyIdentity] = useState(false);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting }
  } = useForm<MemberForm>({ resolver: zodResolver(identityUnverified && !verifyIdentity ? unverifiedSchema : memberSchema) });

  useEffect(() => {
    if (!isEdit) return;
    apiFetch<Member>(`/members/${id}`)
      .then((m) => {
        reset({
          fullName: m.fullName,
          nik: m.nik ?? "",
          address: m.address,
          birthPlace: m.birthPlace,
          birthDate: m.birthDate ? m.birthDate.split("T")[0] : "",
          occupation: m.occupation
        });
        setIdentityUnverified(Boolean(m.identityUnverified));
        setIsPengurus(m.isPengurus);
        setIsPengawas(m.isPengawas);
        setMemberInfo({ memberId: m.memberId, accountNumber: m.accountNumber });
        setStoredKtp(m.ktpPhotoUrl ?? null);
      })
      .catch((err) => {
        const message = err instanceof ApiRequestError ? err.message : "Terjadi kesalahan";
        toast({ title: "Gagal memuat data anggota", description: message, variant: "destructive" });
        navigate("/members");
      });
  }, [id, isEdit]);

  const handleKtpChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setKtpFile(file);
  };

  const onSubmit = async (data: MemberForm) => {
    setApiError("");
    try {
      let memberId = id;
      const fields = identityUnverified && !verifyIdentity
        ? Object.fromEntries(Object.entries(data).filter(([, value]) => value.trim() !== "")) : data;
      const payload = { ...fields, isPengurus, isPengawas, ...(verifyIdentity && { verifyIdentity: true }) };
      if (isEdit) {
        await apiPut(`/members/${id}`, payload);
        toast({ title: "Data anggota berhasil diperbarui" });
      } else {
        const created = await apiPost<Member>("/members", payload);
        void client.invalidateQueries({ queryKey: SUBSCRIPTION_KEY });
        memberId = created.id;
        toast({ title: "Anggota berhasil ditambahkan" });
      }

      if (ktpFile && memberId) {
        const form = new FormData();
        form.append("ktp", ktpFile);
        await apiUpload(`/members/${memberId}/upload-ktp`, form);
      }

      if (identityUnverified) await client.invalidateQueries({ queryKey: ["members"] });
      navigate(`/members/${memberId}`);
    } catch (err) {
      setApiError(err instanceof ApiRequestError ? err.message : "Terjadi kesalahan");
    }
  };

  const requiredMark = !identityUnverified || verifyIdentity ? " *" : "";

  return (
    <div className="space-y-6">
      <PageHeader
        title={isEdit ? "Edit Anggota" : "Tambah Anggota"}
        breadcrumb={[{ label: "Anggota", href: "/members" }, { label: isEdit ? "Edit" : "Tambah" }]}
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Data Pribadi</CardTitle>
          {memberInfo && (
            <div className="flex flex-wrap gap-3 pt-1">
              <Badge variant="outline">ID: {memberInfo.memberId}</Badge>
              <Badge variant="outline">No. Rek: {memberInfo.accountNumber}</Badge>
              {identityUnverified && <Badge variant="warn">Belum terverifikasi</Badge>}
            </div>
          )}
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
            {apiError && <FormError error={apiError} />}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="fullName">Nama Lengkap *</Label>
                <Input id="fullName" placeholder="Budi Santoso" {...register("fullName")} />
                {errors.fullName && <p className="text-xs text-destructive">{errors.fullName.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="nik">NIK (16 digit){requiredMark}</Label>
                <Input id="nik" placeholder="3201234567890123" maxLength={16} {...register("nik")} />
                {errors.nik && <p className="text-xs text-destructive">{errors.nik.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="occupation">Pekerjaan{requiredMark}</Label>
                <Input id="occupation" placeholder="Pedagang" {...register("occupation")} />
                {errors.occupation && <p className="text-xs text-destructive">{errors.occupation.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="birthPlace">Tempat Lahir{requiredMark}</Label>
                <Input id="birthPlace" placeholder="Jakarta" {...register("birthPlace")} />
                {errors.birthPlace && <p className="text-xs text-destructive">{errors.birthPlace.message}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="birthDate">Tanggal Lahir{requiredMark}</Label>
                <Input id="birthDate" type="date" {...register("birthDate")} />
                {errors.birthDate && <p className="text-xs text-destructive">{errors.birthDate.message}</p>}
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="address">Alamat{requiredMark}</Label>
                <Textarea id="address" placeholder="Jl. Merdeka No. 1, RT 01/RW 02, Jakarta" rows={3} {...register("address")} />
                {errors.address && <p className="text-xs text-destructive">{errors.address.message}</p>}
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label>Foto KTP (opsional)</Label>
                <div className="flex items-start gap-4">
                  <label className="flex cursor-pointer items-center gap-2 rounded-md border border-dashed px-4 py-3 text-sm text-muted-foreground hover:border-primary hover:text-primary">
                    <Upload className="h-4 w-4" />
                    Pilih file (JPG, PNG, PDF — maks 2MB)
                    <input
                      type="file"
                      accept="image/jpeg,image/png,application/pdf"
                      className="hidden"
                      onChange={handleKtpChange}
                    />
                  </label>
                  {storedPreview?.url === null && !ktpFile && <p role="alert" className="text-sm text-destructive">Dokumen KTP tidak dapat dimuat.</p>}
                  {ktpPreview && (
                    <div className="relative">
                      <KtpDocument url={ktpPreview} type={ktpType} className="h-20 w-32 rounded-md border object-cover" />
                      <button
                        type="button"
                        onClick={() => {
                          setKtpFile(null);
                          setStoredKtp(null);
                        }}
                        aria-label="Hapus foto KTP"
                        className="absolute -right-3 -top-3 flex h-8 w-8 items-center justify-center rounded-full bg-destructive text-destructive-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-2 rounded-md border p-3">
              <p className="text-xs text-muted-foreground">
                Pengurus/pengawas dikenai batas pinjaman pihak terkait maksimal 10% dari modal disetor koperasi
                (Permenkop UKM 8/2023).
              </p>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="isPengurus"
                  checked={isPengurus}
                  onCheckedChange={(checked) => setIsPengurus(checked === true)}
                />
                <Label htmlFor="isPengurus" className="font-normal">
                  Anggota adalah Pengurus
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="isPengawas"
                  checked={isPengawas}
                  onCheckedChange={(checked) => setIsPengawas(checked === true)}
                />
                <Label htmlFor="isPengawas" className="font-normal">
                  Anggota adalah Pengawas
                </Label>
              </div>
            </div>

            {identityUnverified && <div className="flex items-center gap-2">
              <Checkbox id="verifyIdentity" checked={verifyIdentity} onCheckedChange={(checked) => setVerifyIdentity(checked === true)} />
              <Label htmlFor="verifyIdentity">Identitas telah diperiksa</Label>
            </div>}
            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="outline" onClick={() => navigate(-1)}>
                Batal
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? "Menyimpan..." : isEdit ? "Perbarui" : "Simpan"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
