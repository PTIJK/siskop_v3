/** Bank issuance requires a separate adapter and release. No runtime flag can enable it here. */
export const bankVAProvisioningEnabled = false;

export interface BankVAProfileDraft {
  bank: string;
  environment: "sandbox" | "production";
  namespace: string;
  version: number;
  prefix: string;
  prefixLength: number;
  outputLength: number;
  mode: "CONCAT" | "TEMPLATE" | "PROVIDER_ASSIGNED";
}

/** Configuration validation only. TEMPLATE needs an approved bank-specific implementation. */
export function validateBankVAProfileDraft(profile: BankVAProfileDraft): void {
  if (!profile.bank.trim() || !profile.namespace.trim() || !Number.isInteger(profile.version) || profile.version < 1 ||
      !Number.isInteger(profile.prefixLength) || profile.prefixLength < 0 || !Number.isInteger(profile.outputLength) ||
      profile.outputLength < 1 || !/^[0-9]*$/.test(profile.prefix) || profile.prefix.length !== profile.prefixLength) {
    throw new Error("Konfigurasi profil VA tidak valid");
  }
  if (profile.mode === "CONCAT" && profile.prefixLength + 10 !== profile.outputLength) {
    throw new Error("Panjang VA tidak sesuai dengan gabungan prefix dan nomor anggota");
  }
  if (profile.mode === "TEMPLATE") throw new Error("Template VA memerlukan kontrak bank yang terverifikasi");
}
