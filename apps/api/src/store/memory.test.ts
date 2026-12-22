import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import type { BusinessDashboardFilters } from "@senda/shared";
import { createMemoryBusinessStore } from "./memory.js";
import { canonicalPaymentMetadata, ledgerMilestone } from "./payment-metadata.js";

const FILTERS: BusinessDashboardFilters = {
  region: "global",
  range: "12",
  categoryPeriod: "current",
};

const NEW_PAYMENT = {
  supplierName: "Taller Norte",
  stellarAccount: `G${"A".repeat(55)}`,
  country: "AR" as const,
  amountUsd: 100,
  dueOn: "2026-11-01",
};

function canonicalDigest(detail: typeof NEW_PAYMENT): string {
  const canonical = `{"amountUsd":100,"country":"AR","dueOn":"2026-11-01","stellarAccount":"${detail.stellarAccount}","supplierName":"Taller Norte"}`;
  assert.equal(canonicalPaymentMetadata(detail), canonical);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

test("an empty book keeps the monthly cap and has no payments", async () => {
  const store = createMemoryBusinessStore();
  const dashboard = await store.getDashboard(FILTERS);

  assert.equal(store.monthlyCapUsd(), 50000);
  assert.deepEqual(Object.keys(dashboard.company).sort(), ["countries", "name"]);
  assert.equal(dashboard.company.name, "");
  assert.equal(dashboard.kpis.balance.value, 0);
  assert.equal(dashboard.kpis.spend.value, 0);
  assert.equal(dashboard.kpis.international.value, 0);
  assert.deepEqual(dashboard.kpis.payable, { value: 0, invoices: 0 });
  assert.equal(dashboard.upcomingPayments.length, 0);
  assert.equal(dashboard.activity.length, 0);
});

test("a new payment stores a 64-hex sha256 and reads it back", async () => {
  const store = createMemoryBusinessStore();
  const expected = canonicalDigest(NEW_PAYMENT);
  const created = store.addSupplierPayment(NEW_PAYMENT);
  const stored = store.readSupplierPayment(created.id);
  const dashboard = await store.getDashboard(FILTERS);
  const listed = dashboard.upcomingPayments.find((payment) => payment.id === created.id);
  const milestone = ledgerMilestone(created.id);

  assert.match(created.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.match(expected, /^[0-9a-f]{64}$/);
  assert.equal(created.metadataSha256, expected);
  assert.equal(stored?.metadataSha256, expected);
  assert.equal(stored?.supplier, "Taller Norte");
  assert.equal(stored?.status, "pending");
  assert.equal(stored?.fundTxHash, null);
  assert.equal(listed?.supplier, "Taller Norte");
  assert.equal(listed && "metadataSha256" in listed, false);
  assert.equal(milestone.description, "Pago");
  assert.equal(milestone.engagementId, created.id);
  assert.equal(JSON.stringify(milestone).includes("Taller Norte"), false);
  assert.equal(dashboard.kpis.balance.value, 0);
  assert.equal(dashboard.kpis.spend.value, 0);
  assert.equal(dashboard.kpis.international.value, 0);
  assert.deepEqual(dashboard.kpis.payable, { value: 100, invoices: 1 });
  assert.equal(dashboard.activity[0]?.kind, "supplierPayment");
  assert.equal(dashboard.activity[0]?.counterparty, "Taller Norte");
  assert.equal(dashboard.activity[0]?.amount, -100);
  assert.equal(dashboard.activity[0]?.from, "AR");
  assert.equal(dashboard.activity[0]?.to, "AR");
  assert.equal(dashboard.cashFlow.length, 0);
  assert.equal(dashboard.countryVolumes.length, 0);
});

test("a funding claim is a synchronous check-and-set and does not replace a contract id", async () => {
  const store = createMemoryBusinessStore();
  const created = store.addSupplierPayment(NEW_PAYMENT);
  const first = store.claimSupplierFunding(created.id);
  const second = store.claimSupplierFunding(created.id);
  const [won, lost] = await Promise.all([first, second]);

  assert.equal(won?.id, created.id);
  assert.notEqual(won?.fundingClaimedAt, null);
  assert.equal(lost, null);
  assert.equal(await store.saveDeployedEscrow(created.id, "contract-a"), true);
  assert.equal(await store.saveDeployedEscrow(created.id, "contract-b"), false);
  assert.equal(store.readSupplierPayment(created.id)?.escrowContractId, "contract-a");
  await store.releaseSupplierFunding(created.id);
  assert.equal(store.readSupplierPayment(created.id)?.fundingClaimedAt, null);
  assert.equal(await store.saveDeployedEscrow(created.id, "contract-c"), false);
  assert.equal(store.readSupplierPayment(created.id)?.escrowContractId, "contract-a");
});

test("a used nonce cannot be reused", () => {
  const store = createMemoryBusinessStore();
  const now = new Date("2026-10-25T12:00:00.000Z");
  const later = new Date("2026-10-25T12:05:00.000Z");
  const nonce = {
    nonce: "sep10-once",
    account: `G${"B".repeat(55)}`,
    expiresAt: "2026-10-25T12:15:00.000Z",
  };

  store.rememberNonce(nonce);
  assert.equal(store.nonceIsFree(nonce.nonce, now), true);
  assert.equal(store.consumeNonce(nonce.nonce, now), true);
  assert.equal(store.nonceIsFree(nonce.nonce, later), false);
  assert.equal(store.consumeNonce(nonce.nonce, later), false);
  assert.equal(store.consumeNonce("missing-nonce", now), false);
  assert.throws(() => store.rememberNonce(nonce), /ya existe/);
});

// ─── Review queue store tests ──────────────────────────────────────────────

import { DEMO_BOOK } from "./seed.js";

function reviewStore() {
  return createMemoryBusinessStore(structuredClone(DEMO_BOOK));
}

const ALL_FILTERS = { search: "", status: "all" as const, category: "all" as const, dateFrom: "", dateTo: "", page: 1, pageSize: 20 };

test("listExpenses returns all seeded expenses", async () => {
  const store = reviewStore();
  const result = await store.listExpenses(ALL_FILTERS);
  assert.ok(result.total >= 6);
  assert.equal(result.page, 1);
  assert.equal(result.pageSize, 20);
});

test("listExpenses filters by status=pending", async () => {
  const store = reviewStore();
  const result = await store.listExpenses({ ...ALL_FILTERS, status: "pending" });
  assert.ok(result.items.every((e) => e.status === "pending"));
  assert.ok(result.items.length >= 4);
});

test("listExpenses filters by category=software", async () => {
  const store = reviewStore();
  const result = await store.listExpenses({ ...ALL_FILTERS, category: "software" });
  assert.ok(result.items.every((e) => e.category === "software"));
  assert.ok(result.items.length >= 2);
});

test("listExpenses filters by search text", async () => {
  const store = reviewStore();
  const result = await store.listExpenses({ ...ALL_FILTERS, search: "figma" });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0]?.merchant, "Figma");
});

test("listExpenses paginates", async () => {
  const store = reviewStore();
  const page1 = await store.listExpenses({ ...ALL_FILTERS, pageSize: 2, page: 1 });
  const page2 = await store.listExpenses({ ...ALL_FILTERS, pageSize: 2, page: 2 });
  assert.equal(page1.items.length, 2);
  assert.equal(page2.items.length, 2);
  assert.notEqual(page1.items[0]?.id, page2.items[0]?.id);
});

test("listExpenses metrics count pending correctly", async () => {
  const store = reviewStore();
  const result = await store.listExpenses(ALL_FILTERS);
  assert.equal(result.metrics.pending, result.items.filter((e) => e.status === "pending").length + (result.total - result.items.length));
  // simpler: metrics.pending matches total pending across all pages
  const allPending = await store.listExpenses({ ...ALL_FILTERS, status: "pending" });
  assert.equal(result.metrics.pending, allPending.total);
});

test("findExpense returns expense by id", async () => {
  const store = reviewStore();
  const expense = await store.findExpense("EXP-1041");
  assert.ok(expense);
  assert.equal(expense.merchant, "Figma");
});

test("findExpense returns null for unknown id", async () => {
  const store = reviewStore();
  const expense = await store.findExpense("EXP-9999");
  assert.equal(expense, null);
});

test("approveExpense sets approved status and audit fields", async () => {
  const store = reviewStore();
  const result = await store.approveExpense("EXP-1041", "Delfina");
  assert.ok(result);
  assert.equal(result.expense.status, "approved");
  assert.equal(result.expense.reviewer, "Delfina");
  assert.ok(result.expense.reviewedAt);
  assert.equal(result.expense.returnReason, null);
});

test("approveExpense returns null when already decided", async () => {
  const store = reviewStore();
  await store.approveExpense("EXP-1041", "Delfina");
  const second = await store.approveExpense("EXP-1041", "Delfina");
  assert.equal(second, null);
});

test("returnExpense sets returned status with reason", async () => {
  const store = reviewStore();
  const result = await store.returnExpense("EXP-1039", "Delfina", "Missing receipt");
  assert.ok(result);
  assert.equal(result.expense.status, "returned");
  assert.equal(result.expense.returnReason, "Missing receipt");
  assert.ok(result.expense.reviewedAt);
});

test("returnExpense returns null when already decided", async () => {
  const store = reviewStore();
  await store.returnExpense("EXP-1039", "Delfina", "Missing receipt");
  const second = await store.returnExpense("EXP-1039", "Delfina", "Again");
  assert.equal(second, null);
});

test("approve and return cannot conflict on same expense", async () => {
  const store = reviewStore();
  const approved = await store.approveExpense("EXP-1035", "Delfina");
  assert.ok(approved);
  const returned = await store.returnExpense("EXP-1035", "Delfina", "Changed mind");
  assert.equal(returned, null);
});
