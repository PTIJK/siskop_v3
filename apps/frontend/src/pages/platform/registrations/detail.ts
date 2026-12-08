import { provinceName, REJECTION_REASONS, type RegistrationApplicationDetail, type RejectionReason } from "@siskop/types";
import { UNIT_CHOICES } from "@/features/onboarding/registration";
import { formatRupiah } from "@/lib/format";
import { kindLabel, principleLabel, statusLabel } from "./view";

export interface DetailSection {
  title: string;
  rows: [label: string, value: string][];
}

const ADDON_LABEL: Record<string, string> = {
  MEMBERS: "Anggota",
  USERS: "Pengguna",
  SAVING_TYPES: "Jenis simpanan",
  LOAN_TYPES: "Jenis pinjaman"
};

const or = (value: string | null | undefined) => value || "-";

const dateTime = (value: string) =>
  new Intl.DateTimeFormat("id-ID", { dateStyle: "long", timeStyle: "short" }).format(new Date(value));

function registryLabel({ status, source, name, registrationNo }: RegistrationApplicationDetail["registry"]): string {
  const from = source === "JATIM" ? "data Diskop Jatim" : "ODS";
  if (status === "MATCH") return `Cocok dengan ${from}`;
  if (status === "MISMATCH") return `Berbeda dari ${from}: ${or(name)} · ${or(registrationNo)}`;
  if (status === "NOT_FOUND") return "Tidak ditemukan atau registry belum dapat diperiksa";
  if (status === "NOT_CHECKED") return "Tidak diperiksa (NIK tidak diisi)";
  return "-";
}

/** Labels follow the registration form so a reviewer can compare line by line. */
export function detailSections(detail: RegistrationApplicationDetail): DetailSection[] {
  const { cooperative: c, admin, package: pack, decision } = detail;
  const unit = UNIT_CHOICES.find((choice) => choice.type === c.firstUnitType)?.label ?? c.firstUnitType;

  return [
    {
      title: "Data koperasi",
      rows: [
        ["NIK koperasi", or(c.nik)],
        ["Hasil Cek NIK", registryLabel(detail.registry)],
        ["Nama koperasi", c.name],
        ["Nomor badan hukum", c.registrationNo],
        ["Alamat koperasi", or(c.address)],
        ["Provinsi", c.province ? provinceName(c.province) : "-"],
        ["Kota/Kabupaten", or(c.city)],
        ["Jenis koperasi", kindLabel(c.kind)],
        ["Unit usaha pertama", or(unit)],
        ["Prinsip operasional", principleLabel(c.operationType)],
        ["Kode mitra", or(c.referralCode)]
      ]
    },
    {
      title: "Akun pengurus",
      rows: [
        ["Nama pengurus", or(admin.name)],
        ["NIK pengurus", admin.nikUnreadable ? "Tersimpan tetapi tidak dapat dibaca. Periksa kunci enkripsi." : or(admin.nik)],
        ["Email pengurus", or(admin.email)]
      ]
    },
    {
      title: "Paket",
      rows: [
        ["Paket", pack.name],
        ["Periode", pack.billingCycle ? (pack.billingCycle === "MONTHLY" ? "Bulanan" : "Tahunan") : "-"],
        ["Harga saat mendaftar", pack.quotedAmountPerCycle === null ? "-" : formatRupiah(pack.quotedAmountPerCycle)],
        ["Fitur pilihan", or(pack.features.join(", "))],
        ["Tambahan kuota", or(pack.addons.map((a) => `${ADDON_LABEL[a.item] ?? a.item} +${a.qty}`).join(", "))],
        ["Paket dukungan", or(pack.supportPlan)]
      ]
    },
    {
      title: "Dokumen",
      rows: [["Dokumen", "Tidak diunggah. Foto dibaca di perangkat pendaftar."]]
    },
    {
      title: "Riwayat keputusan",
      rows: [
        ["Didaftarkan", dateTime(detail.submittedAt)],
        ["Status", statusLabel(detail.status)],
        ["Diputuskan pada", decision.decidedAt ? dateTime(decision.decidedAt) : "-"],
        ["Diputuskan oleh", or(decision.decidedBy)],
        ["Alasan penolakan", or(decision.reason && (REJECTION_REASONS[decision.reason as RejectionReason] ?? decision.reason))],
        ["Catatan", or(decision.note)]
      ]
    }
  ];
}
