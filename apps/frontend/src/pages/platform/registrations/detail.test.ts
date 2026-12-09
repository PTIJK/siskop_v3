import { describe, expect, it } from "vitest";
import type { RegistrationApplicationDetail } from "@siskop/types";
import { detailSections } from "./detail";

const blank: RegistrationApplicationDetail = {
  id: "a1",
  status: "PENDING",
  submittedAt: "2026-12-08T03:00:00.000Z",
  cooperative: {
    nik: null, name: "Koperasi Uji", registrationNo: "BH-1", address: null, province: null, city: null,
    kind: null, operationType: "KONVENSIONAL", firstUnitType: null, referralCode: null
  },
  registry: { status: null, source: null, name: null, registrationNo: null },
  admin: { name: null, email: null, nik: null, nikUnreadable: false },
  package: { code: "free", name: "Free", billingCycle: null, quotedAmountPerCycle: null, features: [], addons: [], supportPlan: null },
  documents: [],
  decision: { decidedAt: null, decidedBy: null, reason: null, note: null }
};

const values = (detail: RegistrationApplicationDetail, title: string) =>
  Object.fromEntries(detailSections(detail).find((s) => s.title === title)!.rows);

describe("registration detail sections", () => {
  it("has the five sections in order", () => {
    expect(detailSections(blank).map((s) => s.title)).toEqual([
      "Data koperasi", "Akun pengurus", "Paket", "Dokumen", "Riwayat keputusan"
    ]);
  });

  it("uses the form's labels and a dash for everything blank", () => {
    const cooperative = values(blank, "Data koperasi");
    for (const label of [
      "NIK koperasi", "Alamat koperasi", "Provinsi", "Kota/Kabupaten", "Jenis koperasi",
      "Unit usaha pertama", "Kode mitra", "Hasil Cek NIK"
    ]) {
      expect(cooperative[label], label).toBe("-");
    }
    expect(cooperative["Nama koperasi"]).toBe("Koperasi Uji");
    expect(cooperative["Prinsip operasional"]).toBe("Konvensional");
    expect(values(blank, "Akun pengurus")).toEqual({ "Nama pengurus": "-", "NIK pengurus": "-", "Email pengurus": "-" });
  });

  it("formats filled values", () => {
    const filled: RegistrationApplicationDetail = {
      ...blank,
      status: "APPROVED",
      cooperative: { ...blank.cooperative, province: "35", firstUnitType: "JASA", kind: "KSU" },
      registry: { status: "MISMATCH", source: "ODS", name: "Nama Registry", registrationNo: "BH-9" },
      package: {
        ...blank.package, billingCycle: "MONTHLY", quotedAmountPerCycle: "150000",
        addons: [{ item: "MEMBERS", qty: 100 }], features: ["Akuntansi"]
      },
      decision: { decidedAt: "2026-12-09T03:00:00.000Z", decidedBy: "Rina", reason: null, note: null }
    };
    const cooperative = values(filled, "Data koperasi");
    expect(cooperative.Provinsi).toBe("Jawa Timur");
    expect(cooperative["Unit usaha pertama"]).toBe("Pasar");
    expect(cooperative["Hasil Cek NIK"]).toBe("Berbeda dari ODS: Nama Registry · BH-9");
    const pack = values(filled, "Paket");
    expect(pack.Periode).toBe("Bulanan");
    expect(pack["Harga saat mendaftar"]).toMatch(/150\.000/);
    expect(pack["Tambahan kuota"]).toBe("Anggota +100");
    expect(pack["Fitur pilihan"]).toBe("Akuntansi");
    expect(values(filled, "Riwayat keputusan")).toMatchObject({ Status: "Disetujui", "Diputuskan oleh": "Rina" });
  });

  it("explains an unreadable NIK and that no document is uploaded", () => {
    const detail = { ...blank, admin: { ...blank.admin, nikUnreadable: true } };
    expect(values(detail, "Akun pengurus")["NIK pengurus"]).toBe("Tersimpan tetapi tidak dapat dibaca. Periksa kunci enkripsi.");
    expect(values(detail, "Dokumen")).toEqual({ Dokumen: "Tidak diunggah. Foto dibaca di perangkat pendaftar." });
  });
});
