import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TenantSetupStep } from "@siskop/types";
import { getWorkspaceSetup, skipWorkspaceSetupStep } from "../src/modules/config/workspace-setup.js";
import { skipWorkspaceSetupSchema } from "../src/modules/config/schema.js";

const mocks = vi.hoisted(() => ({
  findUniqueOrThrow: vi.fn(), updateMany: vi.fn(), entitlements: vi.fn(), mode: vi.fn(), userCount: vi.fn()
}));
vi.mock("../src/lib/db.js", () => {
  const tx = { tenant: { findUniqueOrThrow: mocks.findUniqueOrThrow, updateMany: mocks.updateMany }, user: { count: mocks.userCount } };
  return { db: { $transaction: (work: (client: typeof tx) => unknown) => work(tx) } };
});
vi.mock("../src/lib/pricing/entitlements.js", () => ({ getTenantEntitlements: mocks.entitlements }));
vi.mock("../src/lib/pricing/flags.js", () => ({ enforcementMode: mocks.mode }));

type State = {
  setupStep: TenantSetupStep | null; modalDisetor: string | null;
  trialRequestedAt?: Date | null;
  savingConfigs: { id: string }[]; loanConfigs: { id: string }[];
};
let tenants: Map<string, State>;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userCount.mockResolvedValue(0);
  mocks.mode.mockReturnValue("on");
  mocks.entitlements.mockResolvedValue({ hasFeature: () => true, limits: { savingTypes: 2, loanTypes: 2 } });
  tenants = new Map([
    ["tenant-a", { setupStep: "CAPITAL", modalDisetor: null, savingConfigs: [], loanConfigs: [] }],
    ["tenant-b", { setupStep: "SAVINGS", modalDisetor: "0", savingConfigs: [], loanConfigs: [] }]
  ]);
  mocks.findUniqueOrThrow.mockImplementation(async ({ where }: { where: { id: string } }) => {
    const tenant = tenants.get(where.id);
    if (!tenant) throw new Error("Tenant missing");
    return { ...tenant };
  });
  mocks.updateMany.mockImplementation(async ({ where, data }: {
    where: { id: string; setupStep: TenantSetupStep }; data: { setupStep: TenantSetupStep | null }
  }) => {
    const tenant = tenants.get(where.id);
    if (!tenant || tenant.setupStep !== where.setupStep) return { count: 0 };
    tenant.setupStep = data.setupStep;
    return { count: 1 };
  });
});

describe("workspace setup", () => {
  it.each([
    { limit: 10, used: 10, next: "DATA" },
    { limit: 10, used: 9, next: "TEAM" },
    { limit: null, used: 20, next: "TEAM" }
  ])("handles team quota $used/$limit without creating users", async ({ limit, used, next }) => {
    tenants.get("tenant-a")!.setupStep = "TEAM";
    mocks.entitlements.mockResolvedValue({ hasFeature: () => true, limits: { users: limit } });
    mocks.userCount.mockResolvedValue(used);
    expect((await getWorkspaceSetup("tenant-a")).setupStep).toBe(next);
    expect((await getWorkspaceSetup("tenant-a")).setupStep).toBe(next);
    if (limit !== null) expect(mocks.userCount).toHaveBeenCalledWith({ where: { tenantId: "tenant-a", isActive: true } });
    else expect(mocks.userCount).not.toHaveBeenCalled();
  });

  it.each(["on", "off"])("skips a full trial team in %s mode even with a larger package quota", async (mode) => {
    Object.assign(tenants.get("tenant-a")!, { setupStep: "TEAM", trialRequestedAt: new Date() });
    mocks.mode.mockReturnValue(mode);
    mocks.entitlements.mockResolvedValue({ hasFeature: () => true, limits: { users: 20 } });
    mocks.userCount.mockResolvedValue(1);
    expect((await getWorkspaceSetup("tenant-a")).setupStep).toBe("DATA");
  });

  it("keeps the capital step until information is entered", async () => {
    expect(await getWorkspaceSetup("tenant-a")).toMatchObject({ setupStep: "CAPITAL", completedSteps: [], unavailableSteps: [] });
  });

  it("skips unavailable capital and zero-quota products without creating any financial data", async () => {
    mocks.entitlements.mockResolvedValue({ hasFeature: () => false, limits: { savingTypes: 0, loanTypes: 0 } });
    expect(await getWorkspaceSetup("tenant-a")).toEqual({
      setupStep: "BOOKKEEPING", completedSteps: [], unavailableSteps: ["CAPITAL", "SAVINGS", "LOANS"]
    });
    expect(tenants.get("tenant-a")?.modalDisetor).toBeNull();
  });

  it("skips zero quotas even when configuration features are included", async () => {
    mocks.entitlements.mockResolvedValue({ hasFeature: () => true, limits: { savingTypes: 0, loanTypes: 0 } });
    expect(await getWorkspaceSetup("tenant-b")).toMatchObject({ setupStep: "BOOKKEEPING", unavailableSteps: ["SAVINGS", "LOANS"] });
  });

  it("skips missing configuration features even with unlimited quotas", async () => {
    mocks.entitlements.mockResolvedValue({ hasFeature: (key: string) => key === "paid_in_capital", limits: { savingTypes: null, loanTypes: null } });
    expect(await getWorkspaceSetup("tenant-b")).toMatchObject({ setupStep: "BOOKKEEPING", unavailableSteps: ["SAVINGS", "LOANS"] });
  });

  it.each(["off", "shadow"])("preserves available steps in %s enforcement mode", async (mode) => {
    mocks.mode.mockReturnValue(mode);
    expect(await getWorkspaceSetup("tenant-b")).toMatchObject({ setupStep: "SAVINGS", unavailableSteps: [] });
    expect(mocks.entitlements).not.toHaveBeenCalled();
  });

  it("does not infer unavailable features when no subscription is found", async () => {
    mocks.entitlements.mockResolvedValue(null);
    expect(await getWorkspaceSetup("tenant-b")).toMatchObject({ setupStep: "SAVINGS", unavailableSteps: [] });
  });

  it("recognizes existing products and zero-valued capital as configured", async () => {
    Object.assign(tenants.get("tenant-a")!, { modalDisetor: "0", savingConfigs: [{ id: "saving-a" }], loanConfigs: [{ id: "loan-a" }] });
    expect(await getWorkspaceSetup("tenant-a")).toMatchObject({ setupStep: "BOOKKEEPING", completedSteps: ["CAPITAL", "SAVINGS", "LOANS"] });
  });

  it("persists deferral and never marks missing products as completed", async () => {
    await skipWorkspaceSetupStep("tenant-b", "SAVINGS");
    expect(await getWorkspaceSetup("tenant-b")).toMatchObject({ setupStep: "LOANS", completedSteps: ["CAPITAL"] });
    await skipWorkspaceSetupStep("tenant-b", "LOANS");
    expect(await getWorkspaceSetup("tenant-b")).toMatchObject({ setupStep: "BOOKKEEPING", completedSteps: ["CAPITAL"] });
    expect(tenants.get("tenant-a")?.setupStep).toBe("CAPITAL");
  });

  it("persists the final setup stages without restarting an already completed workspace", async () => {
    tenants.get("tenant-b")!.setupStep = "BOOKKEEPING";
    for (const [step, next] of [["BOOKKEEPING", "CALENDAR"], ["CALENDAR", "TEAM"], ["TEAM", "DATA"]] as const) {
      await skipWorkspaceSetupStep("tenant-b", step);
      expect((await getWorkspaceSetup("tenant-b")).setupStep).toBe(next);
    }
    expect((await getWorkspaceSetup("tenant-b")).setupStep).toBe("DATA");
  });

  it("does not skip the next step on a repeated or stale request", async () => {
    await skipWorkspaceSetupStep("tenant-b", "SAVINGS");
    await skipWorkspaceSetupStep("tenant-b", "SAVINGS");
    expect(tenants.get("tenant-b")?.setupStep).toBe("LOANS");
    await skipWorkspaceSetupStep("tenant-a", "LOANS");
    expect(tenants.get("tenant-a")?.setupStep).toBe("CAPITAL");
  });

  it("does not restore the guide after a user defers and later creates a product", async () => {
    tenants.get("tenant-a")!.setupStep = null;
    tenants.get("tenant-a")!.savingConfigs = [{ id: "saving-a" }];
    expect(await getWorkspaceSetup("tenant-a")).toMatchObject({ setupStep: null });
  });

  it("validates the step and rejects a caller-supplied tenant", () => {
    expect(skipWorkspaceSetupSchema.safeParse({ step: "CAPITAL" }).success).toBe(false);
    expect(skipWorkspaceSetupSchema.safeParse({ step: "DATA" }).success).toBe(false);
    expect(skipWorkspaceSetupSchema.safeParse({ step: "SAVINGS", tenantId: "tenant-b" }).success).toBe(false);
    expect(skipWorkspaceSetupSchema.safeParse({ step: "SAVINGS" }).success).toBe(true);
  });
});
