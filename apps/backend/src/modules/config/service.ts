import { queueOrdinaryStaffTotpCleanup } from "../auth/staff-mfa.js";
import { Prisma } from "@prisma/client";
import type { RepostUnpostedResult, UnpostedJournalSummary } from "@siskop/types";
import { db, type TxClient } from "../../lib/db.js";
import { conflict, notFound, validationError } from "../../lib/errors.js";
import { isRepostableSourceType, repostUnpostedEntries } from "../../lib/journal.js";
import { recordAudit } from "../audit-log/service.js";
import { isModalDisetorAuditRequired, MODAL_DISETOR_AUDIT_THRESHOLD_RP } from "../../lib/regulatory-config.js";
import { withoutTenantScope } from "../../lib/tenant-scope.js";
import { COA_TEMPLATE, PASAR_MAPPING_TEMPLATE, SAVING_ACCOUNT_KEYS, SYSTEM_MAPPING_TEMPLATE, type AccountSeed } from "../../lib/coaTemplate.js";
import type {
  CreateAccountInput,
  CreateRoleInput,
  CreateUnitInput,
  UpdateAccountInput,
  UpdateModalDisetorInput,
  UpdateRoleInput,
  UpdateSelfRegistrationInput,
  UpdateUnitInput,
  UpsertAccountMappingInput,
  UpsertShuDistributionConfigInput,
  UpsertWhitelabelConfigInput
} from "./schema.js";

// ── Units ────────────────────────────────────────────────────────────────────

export async function listUnits(tenantId: string) {
  return db.cooperativeUnit.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
}

export async function createUnit(tenantId: string, data: CreateUnitInput) {
  return db.cooperativeUnit.create({
    data: { tenantId, type: data.type, name: data.name, isActive: true }
  });
}

export async function updateUnit(tenantId: string, id: string, data: UpdateUnitInput) {
  return db.$transaction(async (tx) => {
    const unit = await tx.cooperativeUnit.findFirst({ where: { id, tenantId } });
    if (!unit) throw notFound("Unit koperasi tidak ditemukan");

    // CLAUDE.md rule 2b: every tenant has >=1 CooperativeUnit at all times.
    if (data.isActive === false && unit.isActive) {
      const activeCount = await tx.cooperativeUnit.count({ where: { tenantId, isActive: true } });
      if (activeCount <= 1) throw conflict("Koperasi harus memiliki minimal 1 unit aktif");
    }

    const updated = await tx.cooperativeUnit.update({ where: { id, tenantId }, data });
    await recordAudit(tx, {
      action: "unit.update",
      entityType: "CooperativeUnit",
      entityId: id,
      before: { name: unit.name, type: unit.type, isActive: unit.isActive, isHidden: unit.isHidden },
      after: { name: updated.name, type: updated.type, isActive: updated.isActive, isHidden: updated.isHidden }
    });
    return updated;
  });
}

// ── Roles ────────────────────────────────────────────────────────────────────

export async function listRoles(tenantId: string) {
  return db.role.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
}

export async function createRole(tenantId: string, data: CreateRoleInput) {
  return db.$transaction(async (tx) => {
    const role = await tx.role.create({
      data: { tenantId, name: data.name, permissions: data.permissions as unknown as Prisma.InputJsonValue }
    });
    await recordAudit(tx, {
      action: "role.create",
      entityType: "Role",
      entityId: role.id,
      after: { name: role.name, permissions: role.permissions }
    });
    return role;
  });
}

export async function updateRole(tenantId: string, id: string, data: UpdateRoleInput) {
  return db.$transaction(async (tx) => {
    const role = await tx.role.findFirst({ where: { id, tenantId } });
    if (!role) throw notFound("Role tidak ditemukan");

    if (data.permissions !== undefined) await queueOrdinaryStaffTotpCleanup(tx);
    const updated = await tx.role.update({
      where: { id, tenantId },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.permissions !== undefined
          ? { permissions: data.permissions as unknown as Prisma.InputJsonValue }
          : {})
      }
    });

    await recordAudit(tx, {
      action: "role.update",
      entityType: "Role",
      entityId: id,
      before: { name: role.name, permissions: role.permissions },
      after: { name: updated.name, permissions: updated.permissions }
    });

    return updated;
  });
}

export async function deleteRole(tenantId: string, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const role = await tx.role.findFirst({ where: { id, tenantId } });
    if (!role) throw notFound("Role tidak ditemukan");

    const usersCount = await tx.user.count({ where: { tenantId, roleId: id } });
    if (usersCount > 0) {
      throw conflict("Role masih digunakan oleh pengguna aktif — pindahkan pengguna ke role lain terlebih dahulu");
    }

    await tx.role.delete({ where: { id, tenantId } });
    await recordAudit(tx, {
      action: "role.delete",
      entityType: "Role",
      entityId: id,
      before: { name: role.name, permissions: role.permissions }
    });
  });
}

// ── Accounts (Chart of Accounts) ───────────────────────────────────────────────

export async function listAccounts(tenantId: string) {
  return db.account.findMany({ where: { tenantId }, orderBy: { code: "asc" } });
}

export async function createAccount(tenantId: string, data: CreateAccountInput) {
  const duplicate = await db.account.findFirst({ where: { tenantId, code: data.code } });
  if (duplicate) throw conflict(`Kode akun ${data.code} sudah digunakan`);

  if (data.parentId) {
    const parent = await db.account.findFirst({ where: { id: data.parentId, tenantId } });
    if (!parent) throw notFound("Akun induk tidak ditemukan");
  }

  return db.account.create({
    data: {
      tenantId,
      code: data.code,
      name: data.name,
      category: data.category,
      normalBalance: data.normalBalance,
      parentId: data.parentId ?? null,
      isHeader: data.isHeader,
      isCashEquivalent: data.isCashEquivalent,
      equityClass: data.equityClass ?? null,
      isDefault: false,
      isActive: true
    }
  });
}

export async function updateAccount(tenantId: string, id: string, data: UpdateAccountInput) {
  const account = await db.account.findFirst({ where: { id, tenantId } });
  if (!account) throw notFound("Akun tidak ditemukan");

  if (data.code !== undefined && data.code !== account.code) {
    const duplicate = await db.account.findFirst({ where: { tenantId, code: data.code, NOT: { id } } });
    if (duplicate) throw conflict(`Kode akun ${data.code} sudah digunakan`);
  }

  if (data.parentId) {
    const parent = await db.account.findFirst({ where: { id: data.parentId, tenantId } });
    if (!parent) throw notFound("Akun induk tidak ditemukan");
  }

  // An equity class only means something on an EKUITAS account: reject one on
  // any other category, and drop the stored one when the account leaves EKUITAS.
  const nextCategory = data.category ?? account.category;
  if (data.equityClass && nextCategory !== "EKUITAS") {
    throw validationError("Klasifikasi ekuitas hanya untuk akun kategori EKUITAS");
  }
  const equityClass = nextCategory !== "EKUITAS" ? null : data.equityClass;

  if (data.isActive === false && account.isActive) {
    const [childCount, mappingCount, journalLineCount] = await Promise.all([
      db.account.count({ where: { tenantId, parentId: id } }),
      db.accountMapping.count({ where: { tenantId, OR: [{ debitAccountId: id }, { creditAccountId: id }] } }),
      db.journalLine.count({ where: { tenantId, accountId: id } })
    ]);
    if (childCount > 0) throw conflict("Akun ini masih memiliki akun anak — nonaktifkan akun anak terlebih dahulu");
    if (mappingCount > 0) {
      throw conflict("Akun ini masih digunakan pada pemetaan akun — hapus pemetaannya terlebih dahulu");
    }
    if (journalLineCount > 0) {
      throw conflict("Akun ini sudah memiliki transaksi jurnal dan tidak dapat dinonaktifkan");
    }
  }

  return db.account.update({
    where: { id, tenantId },
    data: {
      ...(data.code !== undefined ? { code: data.code } : {}),
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.category !== undefined ? { category: data.category } : {}),
      ...(data.normalBalance !== undefined ? { normalBalance: data.normalBalance } : {}),
      ...(data.parentId !== undefined ? { parentId: data.parentId } : {}),
      ...(data.isHeader !== undefined ? { isHeader: data.isHeader } : {}),
      ...(data.isCashEquivalent !== undefined ? { isCashEquivalent: data.isCashEquivalent } : {}),
      ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      ...(equityClass !== undefined ? { equityClass } : {})
    }
  });
}

export interface GenerateStandardCoaResult {
  accountsCreated: number;
  accountsSkipped: number;
  mappingsCreated: number;
  mappingsSkipped: number;
}

/**
 * Creates any COA_TEMPLATE account the tenant doesn't already have (matched by
 * `code`), then wires default AccountMappings for every existing SavingConfig
 * (Pokok/Wajib -> Ekuitas, Sukarela -> Kewajiban, both vs. Kas — same pairing
 * as prisma/seed.ts#seedAccounting) and LoanConfig (Disbursement/Principal
 * vs. Piutang, Interest/Penalty vs. Pendapatan, all vs. Kas). Additive and
 * idempotent: existing accounts/mappings are left untouched and simply
 * counted as skipped, so this is safe to call more than once — including
 * after a new saving/loan config is added later, to pick up just its mapping.
 *
 * A tenant with an active KONSUMEN unit additionally gets the Toko accounts
 * (Piutang Anggota, Persediaan, Penjualan, HPP) and the four tenant-wide
 * SYSTEM/SALE_* mappings postPosSale() needs, so a POS sale reaches Neraca and
 * Laba Rugi instead of posting as UNPOSTED_MISSING_MAPPING. Re-running after a
 * Toko unit is added later picks these up the same way.
 */
export async function generateStandardCoaInTx(tx: TxClient, tenantId: string): Promise<GenerateStandardCoaResult> {
  await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR NO KEY UPDATE`;
  const existingAccounts = await tx.account.findMany({ where: { tenantId } });
  const idByCode = new Map(existingAccounts.map((a) => [a.code, a.id]));

  // Classify a pre-existing template EKUITAS account the tenant left
  // unclassified (created before equityClass existed). Matched on code AND
  // name: the same code can hold something else entirely (seed-ksu-demo.ts's
  // 3-1000 is "Modal Kerja"), and a wrong class would silently skew Modal
  // Sendiri — an unclassified account is left for an admin instead. Never
  // overrides a class the tenant chose.
  for (const account of existingAccounts) {
    if (account.category !== "EKUITAS" || account.equityClass !== null) continue;
    const seed = COA_TEMPLATE.find((t) => t.code === account.code && t.name === account.name);
    if (!seed?.equityClass) continue;
    await tx.account.update({ where: { id: account.id, tenantId }, data: { equityClass: seed.equityClass } });
  }

  let accountsCreated = 0;
  let accountsSkipped = 0;

  async function createTemplateAccount(acc: AccountSeed): Promise<string> {
    const parentCode = acc.parentKey ? COA_TEMPLATE.find((t) => t.key === acc.parentKey)?.code : undefined;
    const parentId = parentCode ? idByCode.get(parentCode) : undefined;
    const created = await tx.account.create({
      data: {
        tenantId,
        code: acc.code,
        name: acc.name,
        category: acc.category,
        normalBalance: acc.normalBalance,
        isHeader: acc.isHeader ?? false,
        isCashEquivalent: acc.isCashEquivalent ?? false,
        equityClass: acc.equityClass ?? null,
        isDefault: true,
        isActive: true,
        ...(parentId ? { parentId } : {})
      }
    });
    idByCode.set(acc.code, created.id);
    return created.id;
  }

  const isMultiUnit = (await tx.cooperativeUnit.count({ where: { tenantId, isActive: true } })) > 1;
  for (const acc of COA_TEMPLATE) {
    // Unit-specific (Toko) accounts are handled below, only when the tenant has such a unit.
    if (acc.unitType) continue;
    if (acc.multiUnitOnly && !isMultiUnit) continue;
    if (idByCode.has(acc.code)) {
      accountsSkipped += 1;
      continue;
    }
    await createTemplateAccount(acc);
    accountsCreated += 1;
  }

  const accountIdFor = (key: string): string => {
    const code = COA_TEMPLATE.find((t) => t.key === key)?.code;
    const id = code && idByCode.get(code);
    if (!id) throw new Error(`Standard COA template is missing required account "${key}"`);
    return id;
  };

  const kas = accountIdFor("kas");
  const piutang = accountIdFor("piutang_pinjaman");
  const pendapatanBunga = accountIdFor("pendapatan_bunga");
  const pendapatanLain = accountIdFor("pendapatan_lain");
  const bebanBungaSimpanan = accountIdFor("beban_bunga_simpanan");
  const equityOrLiabilityBySavingType = Object.fromEntries(
    Object.entries(SAVING_ACCOUNT_KEYS).map(([type, key]) => [type, accountIdFor(key)])
  );

  const [savingConfigs, loanConfigs] = await Promise.all([
    tx.savingConfig.findMany({ where: { tenantId }, select: { id: true, type: true } }),
    tx.loanConfig.findMany({ where: { tenantId }, select: { id: true } })
  ]);

  let mappingsCreated = 0;
  let mappingsSkipped = 0;

  async function ensureMapping(
    sourceType: "SAVING_CONFIG" | "LOAN_CONFIG",
    sourceId: string,
    transactionKind: "DEPOSIT" | "WITHDRAWAL" | "SAVING_INTEREST" | "DISBURSEMENT" | "PAYMENT_PRINCIPAL" | "PAYMENT_INTEREST" | "PAYMENT_PENALTY",
    debitAccountId: string,
    creditAccountId: string
  ) {
    const existing = await tx.accountMapping.findFirst({ where: { tenantId, sourceType, sourceId, transactionKind } });
    if (existing) {
      mappingsSkipped += 1;
      return existing;
    }
    const mapping = await tx.accountMapping.create({ data: { tenantId, sourceType, sourceId, transactionKind, debitAccountId, creditAccountId } });
    mappingsCreated += 1;
    return mapping;
  }

  for (const config of savingConfigs) {
    const equityOrLiability = equityOrLiabilityBySavingType[config.type];
    if (!equityOrLiability) continue;
    const deposit = await ensureMapping("SAVING_CONFIG", config.id, "DEPOSIT", kas, equityOrLiability);
    await ensureMapping("SAVING_CONFIG", config.id, "WITHDRAWAL", equityOrLiability, kas);
    await ensureMapping("SAVING_CONFIG", config.id, "SAVING_INTEREST", bebanBungaSimpanan, deposit.creditAccountId);
  }

  for (const config of loanConfigs) {
    await ensureMapping("LOAN_CONFIG", config.id, "DISBURSEMENT", piutang, kas);
    await ensureMapping("LOAN_CONFIG", config.id, "PAYMENT_PRINCIPAL", kas, piutang);
    await ensureMapping("LOAN_CONFIG", config.id, "PAYMENT_INTEREST", kas, pendapatanBunga);
    await ensureMapping("LOAN_CONFIG", config.id, "PAYMENT_PENALTY", kas, pendapatanLain);
  }

  // Koperasi pasar plan F4 — always generated, unlike the Toko SYSTEM
  // mappings below: every tenant can potentially run a Kolektor, not just
  // ones with a Toko unit. Redirects a collector transaction's Kas side to
  // Kas di Kolektor (lib/journal.ts#substituteCollectorCash).
  {
    const existing = await tx.accountMapping.findFirst({
      where: { tenantId, sourceType: "SYSTEM", sourceId: null, transactionKind: "COLLECTOR_CASH" }
    });
    if (existing) {
      mappingsSkipped += 1;
    } else {
      await tx.accountMapping.create({
        data: {
          tenantId,
          sourceType: "SYSTEM",
          sourceId: null,
          transactionKind: "COLLECTOR_CASH",
          debitAccountId: kas,
          creditAccountId: accountIdFor("kas_di_kolektor")
        }
      });
      mappingsCreated += 1;
    }
  }

  // Toko: only for a tenant that has an active KONSUMEN unit. Lazy per
  // mapping — a tenant that already wired a SYSTEM/SALE_* mapping by hand (to
  // its own accounts) must not get a second, unused set of Toko accounts, so
  // accounts are only created for a mapping that doesn't exist yet.
  const hasKonsumenUnit = (await tx.cooperativeUnit.count({ where: { tenantId, type: "KONSUMEN", isActive: true } })) > 0;
  if (hasKonsumenUnit) {
    const tokoAccountIds = new Map<string, string>();
    const resolveAccount = async (key: string): Promise<string> => {
      const seed = COA_TEMPLATE.find((t) => t.key === key);
      if (!seed?.unitType) return accountIdFor(key);

      const known = tokoAccountIds.get(key);
      if (known) return known;
      let id = idByCode.get(seed.code);
      if (id) {
        accountsSkipped += 1;
      } else {
        id = await createTemplateAccount(seed);
        accountsCreated += 1;
      }
      tokoAccountIds.set(key, id);
      return id;
    };

    for (const template of SYSTEM_MAPPING_TEMPLATE) {
      const existing = await tx.accountMapping.findFirst({
        where: { tenantId, sourceType: "SYSTEM", sourceId: null, transactionKind: template.transactionKind }
      });
      if (existing) {
        mappingsSkipped += 1;
        continue;
      }
      const debitAccountId = await resolveAccount(template.debitKey);
      const creditAccountId = await resolveAccount(template.creditKey);
      await tx.accountMapping.create({
        data: {
          tenantId,
          sourceType: "SYSTEM",
          sourceId: null,
          transactionKind: template.transactionKind,
          debitAccountId,
          creditAccountId
        }
      });
      mappingsCreated += 1;
    }
  }

  // Pasar: only for a tenant with at least one active Market — not just an
  // active JASA unit, since createMarket is the only thing that ever
  // creates one (lib/units.ts#ensureUnitOfType), so this is the more
  // precise signal. Same lazy-per-mapping shape as the Toko block above.
  const hasMarket = (await tx.market.count({ where: { tenantId, isActive: true } })) > 0;
  if (hasMarket) {
    const pasarAccountIds = new Map<string, string>();
    const resolvePasarAccount = async (key: string): Promise<string> => {
      const seed = COA_TEMPLATE.find((t) => t.key === key);
      if (!seed?.unitType) return accountIdFor(key);

      const known = pasarAccountIds.get(key);
      if (known) return known;
      let id = idByCode.get(seed.code);
      if (id) {
        accountsSkipped += 1;
      } else {
        id = await createTemplateAccount(seed);
        accountsCreated += 1;
      }
      pasarAccountIds.set(key, id);
      return id;
    };

    for (const template of PASAR_MAPPING_TEMPLATE) {
      const existing = await tx.accountMapping.findFirst({
        where: { tenantId, sourceType: "SYSTEM", sourceId: null, transactionKind: template.transactionKind }
      });
      if (existing) {
        mappingsSkipped += 1;
        continue;
      }
      const debitAccountId = await resolvePasarAccount(template.debitKey);
      const creditAccountId = await resolvePasarAccount(template.creditKey);
      await tx.accountMapping.create({
        data: {
          tenantId,
          sourceType: "SYSTEM",
          sourceId: null,
          transactionKind: template.transactionKind,
          debitAccountId,
          creditAccountId
        }
      });
      mappingsCreated += 1;
    }
  }

  return { accountsCreated, accountsSkipped, mappingsCreated, mappingsSkipped };
}

/** Thin wrapper for the HTTP route (`POST /config/accounts/generate-standard`), which has no transaction of its own to join. */
export async function generateStandardCoa(tenantId: string): Promise<GenerateStandardCoaResult> {
  return db.$transaction((tx) => generateStandardCoaInTx(tx, tenantId));
}

// ── Account Mappings ─────────────────────────────────────────────────────────

export async function listAccountMappings(tenantId: string) {
  const mappings = await db.accountMapping.findMany({
    where: { tenantId },
    include: { debitAccount: true, creditAccount: true },
    orderBy: { createdAt: "asc" }
  });

  const configIds = mappings.filter((m) => m.sourceId).map((m) => m.sourceId as string);
  const [savingConfigs, loanConfigs] = await Promise.all([
    db.savingConfig.findMany({ where: { tenantId, id: { in: configIds } } }),
    db.loanConfig.findMany({ where: { tenantId, id: { in: configIds } } })
  ]);
  const nameById = new Map<string, string>();
  for (const c of savingConfigs) nameById.set(c.id, c.name);
  for (const c of loanConfigs) nameById.set(c.id, c.name);

  return mappings.map((m) => ({
    id: m.id,
    tenantId: m.tenantId,
    sourceType: m.sourceType,
    sourceId: m.sourceId,
    sourceName: m.sourceId ? (nameById.get(m.sourceId) ?? null) : null,
    transactionKind: m.transactionKind,
    debitAccountId: m.debitAccountId,
    debitAccountName: m.debitAccount.name,
    creditAccountId: m.creditAccountId,
    creditAccountName: m.creditAccount.name,
    createdAt: m.createdAt
  }));
}

/**
 * Create-or-update: the unique key is (tenantId, sourceType, sourceId,
 * transactionKind), and re-submitting the same key is a normal "change this
 * mapping" edit — not a duplicate to reject.
 */
export async function upsertAccountMapping(tenantId: string, data: UpsertAccountMappingInput) {
  return db.$transaction(async (tx) => {
    const sourceId = data.sourceId ?? null;
    // Share the product lock with type changes, including when no mapping exists yet.
    if (data.sourceType === "SAVING_CONFIG" && sourceId) {
      await tx.$queryRaw`SELECT id FROM "SavingConfig" WHERE id = ${sourceId} AND "tenantId" = ${tenantId} FOR UPDATE`;
    }
    const [debitAccount, creditAccount] = await Promise.all([
      tx.account.findFirst({ where: { id: data.debitAccountId, tenantId } }),
      tx.account.findFirst({ where: { id: data.creditAccountId, tenantId } })
    ]);
    if (!debitAccount) throw notFound("Akun debit tidak ditemukan");
    if (!creditAccount) throw notFound("Akun kredit tidak ditemukan");

    const existing = await tx.accountMapping.findFirst({
      where: { tenantId, sourceType: data.sourceType, sourceId, transactionKind: data.transactionKind }
    });

    if (existing) {
      const updated = await tx.accountMapping.update({
        where: { id: existing.id, tenantId },
        data: { debitAccountId: data.debitAccountId, creditAccountId: data.creditAccountId }
      });
      return { mapping: updated, created: false };
    }

    const created = await tx.accountMapping.create({
      data: {
        tenantId,
        sourceType: data.sourceType,
        sourceId,
        transactionKind: data.transactionKind,
        debitAccountId: data.debitAccountId,
        creditAccountId: data.creditAccountId
      }
    });
    return { mapping: created, created: true };
  });
}

export async function deleteAccountMapping(tenantId: string, id: string): Promise<void> {
  await db.$transaction(async (tx) => {
    const mapping = await tx.accountMapping.findFirst({ where: { id, tenantId } });
    if (!mapping) throw notFound("Pemetaan akun tidak ditemukan");
    if (mapping.sourceType === "SAVING_CONFIG" && mapping.sourceId) {
      await tx.$queryRaw`SELECT id FROM "SavingConfig" WHERE id = ${mapping.sourceId} AND "tenantId" = ${tenantId} FOR UPDATE`;
    }
    const deleted = await tx.accountMapping.deleteMany({ where: { id, tenantId } });
    if (!deleted.count) throw notFound("Pemetaan akun tidak ditemukan");
  });
}

// ── Unposted journal entries ─────────────────────────────────────────────────
// A transaction made before its mapping existed is stored UNPOSTED_MISSING_MAPPING
// and stays out of every report until reposted. Reposting rewrites what past
// periods' reports show, so it's an explicit action, never a side effect of
// saving a mapping.

export async function getUnpostedJournalSummary(tenantId: string): Promise<UnpostedJournalSummary> {
  const groups = await db.journalEntry.groupBy({
    by: ["sourceType"],
    where: { tenantId, status: "UNPOSTED_MISSING_MAPPING" },
    _count: { _all: true }
  });

  const items = groups
    .map((g) => ({ sourceType: g.sourceType, count: g._count._all, repostable: isRepostableSourceType(g.sourceType) }))
    .sort((a, b) => a.sourceType.localeCompare(b.sourceType));
  const repostableCount = items.filter((i) => i.repostable).reduce((sum, i) => sum + i.count, 0);
  return { items, repostableCount };
}

export async function repostUnpostedJournalEntries(tenantId: string): Promise<RepostUnpostedResult> {
  // A tenant can have thousands of unposted sales; the batch itself is a
  // handful of queries, but give the interactive transaction headroom anyway.
  return db.$transaction((tx) => repostUnpostedEntries(tx, tenantId), { timeout: 60_000 });
}

// ── SHU Distribution ─────────────────────────────────────────────────────────
// Feeds the "Pembagian SHU" regulatory report (modules/reports) — a tenant
// with no row here just gets an unconfigured notice on that report, not an error.

export async function getShuDistributionConfig(tenantId: string) {
  return db.shuDistributionConfig.findUnique({ where: { tenantId } });
}

export async function upsertShuDistributionConfig(tenantId: string, data: UpsertShuDistributionConfigInput) {
  return db.shuDistributionConfig.upsert({
    where: { tenantId },
    create: { tenantId, ...data },
    update: data
  });
}

// ── Whitelabel ───────────────────────────────────────────────────────────────
// Read is never gated — a tenant that loses the entitlement (e.g. downgraded
// package) still sees its frozen values; only writes require requireWhitelabelEntitlement.

export async function getWhitelabelConfig(tenantId: string) {
  return db.whitelabelConfig.findUnique({ where: { tenantId } });
}

export async function upsertWhitelabelConfig(tenantId: string, data: UpsertWhitelabelConfigInput) {
  if (data.customDomain) {
    // Global uniqueness check by design: a custom domain must not collide
    // with any *other* tenant's, so this one query legitimately spans all
    // tenants — see lib/tenant-scope.ts.
    const duplicate = await withoutTenantScope(() =>
      db.whitelabelConfig.findFirst({
        where: { customDomain: data.customDomain, NOT: { tenantId } }
      })
    );
    if (duplicate) throw conflict(`Domain ${data.customDomain} sudah digunakan koperasi lain`);
  }

  return db.whitelabelConfig.upsert({
    where: { tenantId },
    create: { tenantId, ...data },
    // A newly submitted customDomain always restarts verification at PENDING;
    // leaving it out of the payload (re-saving colors, say) leaves domainStatus untouched.
    update: { ...data, ...(data.customDomain !== undefined ? { domainStatus: "PENDING" } : {}) }
  });
}

export { getWorkspaceSetup, skipWorkspaceSetupStep } from "./workspace-setup.js";

// ── Modal Disetor ────────────────────────────────────────────────────────────
// Permenkop UKM No. 2/2024 Pasal 12 mandatory-audit threshold (Rp5 miliar)
// compliance field — a general tenant field, independent of the "accounting"
// entitlement. The daily reminder lives in ./audit-threshold.ts.

function serializeModalDisetor(tenant: { modalDisetor: Prisma.Decimal | null; auditThresholdNotifiedAt: Date | null }) {
  return {
    modalDisetor: tenant.modalDisetor?.toString() ?? null,
    auditThreshold: MODAL_DISETOR_AUDIT_THRESHOLD_RP.toString(),
    auditRequired: isModalDisetorAuditRequired(tenant.modalDisetor),
    auditThresholdNotifiedAt: tenant.auditThresholdNotifiedAt
  };
}

export async function getModalDisetor(tenantId: string) {
  const tenant = await db.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { modalDisetor: true, auditThresholdNotifiedAt: true }
  });
  return serializeModalDisetor(tenant);
}

export async function updateModalDisetor(tenantId: string, data: UpdateModalDisetorInput) {
  const modalDisetor = data.modalDisetor === null ? null : new Prisma.Decimal(data.modalDisetor);

  const tenant = await db.$transaction(async (tx) => {
    const saved = await tx.tenant.update({
      where: { id: tenantId },
      data: {
        modalDisetor,
        // Dropping below the threshold re-arms the reminder, so a later
        // re-crossing in the same year notifies again instead of staying silent.
        ...(isModalDisetorAuditRequired(modalDisetor) ? {} : { auditThresholdNotifiedAt: null })
      },
      select: { modalDisetor: true, auditThresholdNotifiedAt: true }
    });
    if (modalDisetor !== null) {
      await tx.tenant.updateMany({ where: { id: tenantId, setupStep: "CAPITAL" }, data: { setupStep: "SAVINGS" } });
    }
    return saved;
  });
  return serializeModalDisetor(tenant);
}

// ── Self Registration ────────────────────────────────────────────────────────
// Gates the public QR self-registration form (modules/members/public-registration.*).

export async function getSelfRegistrationConfig(tenantId: string) {
  const tenant = await db.tenant.findUniqueOrThrow({
    where: { id: tenantId },
    select: { selfRegistrationEnabled: true }
  });
  return tenant;
}

export async function updateSelfRegistrationConfig(tenantId: string, data: UpdateSelfRegistrationInput) {
  return db.tenant.update({
    where: { id: tenantId },
    data: { selfRegistrationEnabled: data.selfRegistrationEnabled },
    select: { selfRegistrationEnabled: true }
  });
}
