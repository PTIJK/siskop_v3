import { provinceName, type RegistrationApplicationRow, type RegistrationApplicationStatus } from "@siskop/types";

export const PAGE_SIZE = 25;

export type StatusFilter = RegistrationApplicationStatus | "ALL";

const STATUS_LABEL: Record<RegistrationApplicationStatus, string> = {
  PENDING: "Menunggu",
  APPROVED: "Disetujui",
  REJECTED: "Ditolak"
};

export const statusLabel = (status: RegistrationApplicationStatus) => STATUS_LABEL[status];

export const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: "ALL", label: "Semua" },
  ...(Object.keys(STATUS_LABEL) as RegistrationApplicationStatus[]).map((value) => ({ value, label: STATUS_LABEL[value] }))
];

export const principleLabel = (type: RegistrationApplicationRow["operationType"]) =>
  type === "SYARIAH" ? "Syariah" : "Konvensional";

export const kindLabel = (kind: RegistrationApplicationRow["cooperativeKind"]) => kind ?? "-";

export function locationLabel(city: string | null, province: string | null): string {
  return [city, province ? provinceName(province) : null].filter(Boolean).join(", ") || "-";
}

export function listPath({ status, q, page }: { status: StatusFilter; q: string; page: number }): string {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (status !== "ALL") params.set("status", status);
  if (q.trim()) params.set("q", q.trim());
  return `/platform/registrations?${params.toString()}`;
}
