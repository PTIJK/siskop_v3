import { describe, expect, it } from "vitest";
import { kindLabel, listPath, locationLabel, principleLabel, statusLabel } from "./view";

describe("registration list view", () => {
  it("labels statuses and principles the way the form does", () => {
    expect(statusLabel("PENDING")).toBe("Menunggu");
    expect(statusLabel("APPROVED")).toBe("Disetujui");
    expect(statusLabel("REJECTED")).toBe("Ditolak");
    expect(principleLabel("SYARIAH")).toBe("Syariah");
    expect(principleLabel("KONVENSIONAL")).toBe("Konvensional");
  });

  it("shows a dash for anything not recorded", () => {
    expect(kindLabel(null)).toBe("-");
    expect(locationLabel(null, null)).toBe("-");
  });

  it("joins city and province name", () => {
    expect(locationLabel("Surabaya", "35")).toBe("Surabaya, Jawa Timur");
    expect(locationLabel("Surabaya", null)).toBe("Surabaya");
  });

  it("builds a server-side query, omitting an unset status and blank search", () => {
    expect(listPath({ status: "ALL", q: "  ", page: 1 })).toBe("/platform/registrations?page=1&pageSize=25");
    expect(listPath({ status: "PENDING", q: " melati ", page: 2 })).toBe(
      "/platform/registrations?page=2&pageSize=25&status=PENDING&q=melati"
    );
  });
});
