import { describe, expect, it } from "vitest";
import { activationMessage } from "@/features/onboarding/registration";
import { approveDescription, rejectionProblem, shownProblem } from "./decision";

describe("rejection input", () => {
  it("requires a reason, and a note only for Lainnya", () => {
    expect(rejectionProblem("", "")).toBe("Pilih alasan penolakan.");
    expect(rejectionProblem("PENDAFTARAN_GANDA", "")).toBe("");
    expect(rejectionProblem("LAINNYA", "   ")).toBe("Catatan wajib diisi untuk alasan Lainnya.");
    expect(rejectionProblem("LAINNYA", "Alamat fiktif")).toBe("");
  });
});

describe("the message under the rejection form", () => {
  it("appears only after a send attempt and disappears once the input is fixed", () => {
    expect(shownProblem(false, "", "")).toBe("");
    expect(shownProblem(true, "LAINNYA", "")).toBe("Catatan wajib diisi untuk alasan Lainnya.");
    expect(shownProblem(true, "LAINNYA", "Alamat fiktif")).toBe("");
  });
});

describe("what approving will do", () => {
  it("describes the trial for Free and the invoice for paid packages", () => {
    expect(approveDescription("Koperasi A", "free")).toContain("Trial 3 hari");
    expect(approveDescription("Koperasi A", "small")).toContain("harga katalog saat ini");
  });
});

describe("what the applicant is told on the form", () => {
  it("never promises access or an invoice before approval", () => {
    expect(activationMessage("free", false)).toBe("Trial gratis 3 hari dimulai setelah persetujuan admin platform.");
    expect(activationMessage("free", true)).toContain("Faktur dikirim setelah disetujui");
    expect(activationMessage("small", true)).toContain("harga final mengikuti faktur");
    expect(activationMessage("small", false)).toBe("Paket aktif setelah pendaftaran disetujui admin platform.");
  });
});
