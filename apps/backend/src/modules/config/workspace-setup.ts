import type { SkipWorkspaceSetupRequest, TenantSetupStep, WorkspaceSetup } from "@siskop/types";
import { db, type TxClient } from "../../lib/db.js";
import { getTenantEntitlements } from "../../lib/pricing/entitlements.js";
import { enforcementMode } from "../../lib/pricing/flags.js";

const STEPS: TenantSetupStep[] = ["CAPITAL", "SAVINGS", "LOANS"];
const NEXT: Record<Exclude<TenantSetupStep, "DATA">, TenantSetupStep> = { UNIT: "CAPITAL", CAPITAL: "SAVINGS", SAVINGS: "LOANS", LOANS: "BOOKKEEPING", BOOKKEEPING: "CALENDAR", CALENDAR: "TEAM", TEAM: "DATA" };
const SELECT = {
  setupStep: true, modalDisetor: true, trialRequestedAt: true,
  savingConfigs: { where: { isActive: true }, select: { id: true }, take: 1 },
  loanConfigs: { where: { isActive: true }, select: { id: true }, take: 1 }
} as const;

async function unavailableSteps(tenantId: string): Promise<TenantSetupStep[]> {
  // Off/shadow must continue exposing features that the API still permits.
  if (enforcementMode() !== "on") return [];
  const ent = await getTenantEntitlements(tenantId);
  if (!ent) return [];
  return STEPS.filter((step) => {
    if (step === "CAPITAL") return !ent.hasFeature("paid_in_capital");
    if (step === "SAVINGS") return !ent.hasFeature("config_saving") || ent.limits.savingTypes === 0;
    return !ent.hasFeature("config_loan") || ent.limits.loanTypes === 0;
  });
}

async function reconcile(tx: TxClient, tenantId: string, unavailable: TenantSetupStep[]): Promise<WorkspaceSetup> {
  let tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: SELECT });
  for (let attempt = 0; attempt < STEPS.length; attempt++) {
    const completed: TenantSetupStep[] = [];
    if (tenant.modalDisetor !== null) completed.push("CAPITAL");
    if (tenant.savingConfigs.length) completed.push("SAVINGS");
    if (tenant.loanConfigs.length) completed.push("LOANS");
    const current = tenant.setupStep;
    if (current === "TEAM") {
      const limit = tenant.trialRequestedAt ? 1 : (await getTenantEntitlements(tenantId))?.limits.users;
      if (limit != null && await tx.user.count({ where: { tenantId, isActive: true } }) >= limit) completed.push("TEAM");
    }
    if (!current || current === "DATA" || (!completed.includes(current) && !unavailable.includes(current))) break;
    // Compare-and-set: a concurrent save/deferral can advance the guide, never rewind it.
    await tx.tenant.updateMany({ where: { id: tenantId, setupStep: current }, data: { setupStep: NEXT[current] } });
    tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: SELECT });
  }
  return {
    setupStep: tenant.setupStep,
    completedSteps: STEPS.filter((step) => step === "CAPITAL" ? tenant.modalDisetor !== null :
      step === "SAVINGS" ? tenant.savingConfigs.length > 0 : tenant.loanConfigs.length > 0),
    unavailableSteps: unavailable
  };
}

export async function getWorkspaceSetup(tenantId: string): Promise<WorkspaceSetup> {
  const unavailable = await unavailableSteps(tenantId);
  return db.$transaction((tx) => reconcile(tx, tenantId, unavailable));
}

export async function skipWorkspaceSetupStep(tenantId: string, step: SkipWorkspaceSetupRequest["step"]): Promise<WorkspaceSetup> {
  const unavailable = await unavailableSteps(tenantId);
  return db.$transaction(async (tx) => {
    // Retried clicks carry the original step, so they cannot also skip the next one.
    await tx.tenant.updateMany({ where: { id: tenantId, setupStep: step }, data: { setupStep: NEXT[step] } });
    return reconcile(tx, tenantId, unavailable);
  });
}
