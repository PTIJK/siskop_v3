import { describe, expect, it } from "vitest";
import { NEXCOOP_CONTACT_EMAIL, nexcoopEmailLink } from "@siskop/types";
import { PUBLISHER } from "@/seo/content";

describe("support and billing email", () => {
  it("uses the owner's contact address in public contact information", () => {
    expect(NEXCOOP_CONTACT_EMAIL).toBe("Info@inovasijayakarsa.id");
    expect(PUBLISHER.email).toBe(NEXCOOP_CONTACT_EMAIL);
  });

  it("preserves invoice details and special characters without adding email parameters", () => {
    const subject = "Pembayaran INV-001 & bantuan";
    const body = "Koperasi: Simpan & Maju\nFaktur: INV-001\nCatatan: #tag?bcc=other@example.test";
    const url = new URL(nexcoopEmailLink(subject, body));
    expect(url.pathname).toBe(NEXCOOP_CONTACT_EMAIL);
    expect(url.searchParams.get("subject")).toBe(subject);
    expect(url.searchParams.get("body")).toBe(body);
    expect([...url.searchParams.keys()]).toEqual(["subject", "body"]);
    expect(url.hash).toBe("");
  });
});
