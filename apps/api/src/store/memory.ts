import {
  type ReviewQueueFilters,
  type ReviewQueueResponse,
  type ReviewableExpense,
  type ReviewDecisionResponse,
} from "@senda/shared";
import { buildDashboard } from "../dashboard/project.js";
import { emptyCompanyBook } from "./seed.js";
import { supplierPaymentWrite } from "./supplier-payment-write.js";
import type {
  BusinessStore,
  CompanyBook,
  FundedSupplierPayment,
  NewSupplierPayment,
  ReleasedSupplierPayment,
  Sep10Nonce,
  StoredExpenseReview,
  StoredSupplierPayment,
} from "./types.js";

export interface MemoryBusinessStore extends BusinessStore {
  monthlyCapUsd(): number;
  addSupplierPayment(input: NewSupplierPayment): StoredSupplierPayment;
  readSupplierPayment(id: string): StoredSupplierPayment | null;
  rememberNonce(nonce: Omit<Sep10Nonce, "usedAt">): void;
  consumeNonce(nonce: string, now: Date): boolean;
  nonceIsFree(nonce: string, now: Date): boolean;
}

function copyPayment(payment: StoredSupplierPayment): StoredSupplierPayment {
  return { ...payment };
}

/**
 * Check-and-set with no await between the read and the write, so two
 * overlapping calls in this process cannot both hold the payment.
 */
function claimFunding(state: CompanyBook, id: string): StoredSupplierPayment | null {
  const payment = state.payments.find((item) => item.id === id);
  if (!payment || payment.status !== "pending" || payment.fundingClaimedAt != null) {
    return null;
  }
  payment.fundingClaimedAt = new Date().toISOString();
  return copyPayment(payment);
}

function releaseFunding(state: CompanyBook, id: string): void {
  const payment = state.payments.find((item) => item.id === id);
  if (!payment || payment.status !== "pending" || payment.fundingClaimedAt == null) return;
  payment.fundingClaimedAt = null;
}

function claimRelease(state: CompanyBook, id: string): StoredSupplierPayment | null {
  const payment = state.payments.find((item) => item.id === id);
  const contractId = payment?.escrowContractId?.trim() ?? "";
  const existingRelease = payment?.releaseTxHash?.trim() ?? "";
  if (
    !payment ||
    payment.status !== "approved" ||
    contractId.length === 0 ||
    existingRelease.length > 0 ||
    payment.releaseClaimedAt != null
  ) {
    return null;
  }
  payment.releaseClaimedAt = new Date().toISOString();
  return copyPayment(payment);
}

function clearRelease(state: CompanyBook, id: string): void {
  const payment = state.payments.find((item) => item.id === id);
  if (!payment || payment.status !== "approved" || payment.releaseClaimedAt == null) return;
  payment.releaseClaimedAt = null;
}

function heldPayment(state: CompanyBook, id: string): StoredSupplierPayment | null {
  const payment = state.payments.find((item) => item.id === id);
  if (!payment || payment.status !== "pending" || payment.fundingClaimedAt == null) return null;
  return payment;
}

/** Writes the contract id only while it is still null. Synchronous check-and-set. */
function persistDeployedEscrow(state: CompanyBook, id: string, escrowContractId: string): boolean {
  const payment = heldPayment(state, id);
  if (!payment) return false;
  if (payment.escrowContractId === escrowContractId) {
    payment.deployTxHash = null;
    return true;
  }
  if (payment.escrowContractId != null) return false;
  payment.escrowContractId = escrowContractId;
  payment.deployTxHash = null;
  return true;
}

function persistPendingHash(
  state: CompanyBook,
  id: string,
  kind: "deploy" | "fund",
  txHash: string,
): boolean {
  const payment = heldPayment(state, id);
  if (!payment) return false;
  if (kind === "deploy") {
    if (payment.escrowContractId != null) return false;
    if (payment.deployTxHash === txHash) return true;
    if (payment.deployTxHash != null) return false;
    payment.deployTxHash = txHash;
    return true;
  }
  if (payment.escrowContractId == null) return false;
  if (payment.pendingFundTxHash === txHash) return true;
  if (payment.pendingFundTxHash != null) return false;
  payment.pendingFundTxHash = txHash;
  return true;
}

function clearPendingHash(
  state: CompanyBook,
  id: string,
  kind: "deploy" | "fund",
  txHash: string,
): void {
  const payment = heldPayment(state, id);
  if (!payment) return;
  if (kind === "deploy") {
    if (payment.deployTxHash === txHash) payment.deployTxHash = null;
    return;
  }
  if (payment.pendingFundTxHash === txHash) payment.pendingFundTxHash = null;
}

function nonceRecordIsFree(nonces: Map<string, Sep10Nonce>, nonce: string, now: Date): boolean {
  const record = nonces.get(nonce);
  if (!record || record.usedAt !== null) return false;
  const expiresAt = Date.parse(record.expiresAt);
  return Number.isFinite(expiresAt) && expiresAt > now.getTime();
}

function storedToReviewable(expense: StoredExpenseReview): ReviewableExpense {
  return { ...expense };
}

function matchesReviewFilters(expense: StoredExpenseReview, filters: ReviewQueueFilters): boolean {
  if (filters.status !== "all" && expense.status !== filters.status) return false;
  if (filters.category !== "all" && expense.category !== filters.category) return false;
  if (filters.dateFrom.length > 0 && expense.date < filters.dateFrom) return false;
  if (filters.dateTo.length > 0 && expense.date > filters.dateTo) return false;
  if (filters.search.length > 0) {
    const needle = filters.search.toLocaleLowerCase("en");
    const haystack = [expense.id, expense.submitter, expense.merchant]
      .join(" ")
      .toLocaleLowerCase("en");
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

function computeMetrics(
  expenses: StoredExpenseReview[],
  today: string,
): ReviewQueueResponse["metrics"] {
  const thisMonth = today.slice(0, 7);
  let pending = 0;
  let pendingAmountUsd = 0;
  let returnedToday = 0;
  let approvedThisMonth = 0;
  let approvedAmountThisMonth = 0;
  for (const exp of expenses) {
    if (exp.status === "pending") {
      pending++;
      pendingAmountUsd += exp.amountUsd;
    }
    if (exp.status === "returned" && exp.reviewedAt && exp.reviewedAt.startsWith(today)) {
      returnedToday++;
    }
    if (exp.status === "approved" && exp.reviewedAt && exp.reviewedAt.startsWith(thisMonth)) {
      approvedThisMonth++;
      approvedAmountThisMonth += exp.amountUsd;
    }
  }
  return { pending, pendingAmountUsd, returnedToday, approvedThisMonth, approvedAmountThisMonth };
}

export function createMemoryBusinessStore(
  book: CompanyBook = emptyCompanyBook(),
): MemoryBusinessStore {
  const state = structuredClone(book);
  const nonces = new Map<string, Sep10Nonce>();

  function record(input: NewSupplierPayment) {
    const write = supplierPaymentWrite(input);
    state.payments.push({ ...write.payment });
    state.activity.push({ ...write.activity });
    return write;
  }

  return {
    async getDashboard(filters) {
      return buildDashboard(state, filters);
    },
    monthlyCapUsd() {
      return state.monthlyCapUsd;
    },
    addSupplierPayment(input) {
      return copyPayment(record(input).payment);
    },
    async createSupplierPayment(input) {
      return record(input).created;
    },
    readSupplierPayment(id) {
      const payment = state.payments.find((item) => item.id === id);
      return payment ? copyPayment(payment) : null;
    },
    async findSupplierPayment(id) {
      const payment = state.payments.find((item) => item.id === id);
      return payment ? copyPayment(payment) : null;
    },
    async listExpenses(filters: ReviewQueueFilters): Promise<ReviewQueueResponse> {
      const today = new Date().toISOString().slice(0, 10);
      const matched = state.expenses.filter((e) => matchesReviewFilters(e, filters));
      const total = matched.length;
      const start = (filters.page - 1) * filters.pageSize;
      const items = matched.slice(start, start + filters.pageSize).map(storedToReviewable);
      const metrics = computeMetrics(state.expenses, today);
      return { items, total, page: filters.page, pageSize: filters.pageSize, metrics };
    },
    async findExpense(id: string): Promise<ReviewableExpense | null> {
      const expense = state.expenses.find((e) => e.id === id);
      return expense ? storedToReviewable(expense) : null;
    },
    async approveExpense(id: string, reviewer: string): Promise<ReviewDecisionResponse | null> {
      const expense = state.expenses.find((e) => e.id === id);
      if (!expense) return null;
      if (expense.status !== "pending") return null;
      expense.status = "approved";
      expense.reviewer = reviewer;
      expense.reviewedAt = new Date().toISOString();
      return { expense: storedToReviewable(expense) };
    },
    async returnExpense(id: string, reviewer: string, reason: string): Promise<ReviewDecisionResponse | null> {
      const expense = state.expenses.find((e) => e.id === id);
      if (!expense) return null;
      if (expense.status !== "pending") return null;
      expense.status = "returned";
      expense.reviewer = reviewer;
      expense.reviewedAt = new Date().toISOString();
      expense.returnReason = reason;
      return { expense: storedToReviewable(expense) };
    },
    async supplierFundingSnapshot() {
      return {
        monthlyCapUsd: state.monthlyCapUsd,
        payments: state.payments.map((payment) => ({
          id: payment.id,
          amount: payment.amount,
          fundTxHash: payment.fundTxHash,
          fundedAt: payment.fundedAt,
        })),
      };
    },
    async saveSupplierMetadata(id, metadataSha256) {
      const payment = state.payments.find((item) => item.id === id);
      if (!payment) throw new Error("No se pudo guardar el pago.");
      payment.metadataSha256 = metadataSha256;
    },
    claimSupplierFunding(id) {
      return Promise.resolve(claimFunding(state, id));
    },
    releaseSupplierFunding(id) {
      releaseFunding(state, id);
      return Promise.resolve();
    },
    claimSupplierRelease(id) {
      return Promise.resolve(claimRelease(state, id));
    },
    clearSupplierRelease(id) {
      clearRelease(state, id);
      return Promise.resolve();
    },
    async rememberSep10Nonce(nonce) {
      this.rememberNonce(nonce);
    },
    async consumeSep10Nonce(nonce, account, now) {
      const record = nonces.get(nonce);
      if (!record || record.account !== account || record.usedAt !== null) return false;
      const expiresAt = Date.parse(record.expiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= now.getTime()) return false;
      record.usedAt = now.toISOString();
      return true;
    },
    saveDeployedEscrow(id, escrowContractId) {
      return Promise.resolve(persistDeployedEscrow(state, id, escrowContractId));
    },
    savePendingDeployTx(id, txHash) {
      return Promise.resolve(persistPendingHash(state, id, "deploy", txHash));
    },
    clearPendingDeployTx(id, txHash) {
      clearPendingHash(state, id, "deploy", txHash);
      return Promise.resolve();
    },
    savePendingFundTx(id, txHash) {
      return Promise.resolve(persistPendingHash(state, id, "fund", txHash));
    },
    clearPendingFundTx(id, txHash) {
      clearPendingHash(state, id, "fund", txHash);
      return Promise.resolve();
    },
    async markSupplierFunded(id, funded: FundedSupplierPayment) {
      const payment = heldPayment(state, id);
      if (!payment || payment.escrowContractId !== funded.escrowContractId) {
        throw new Error("No se pudo registrar el fondeo.");
      }
      payment.status = "approved";
      payment.fundTxHash = funded.fundTxHash;
      payment.fundedAt = funded.fundedAt;
      payment.fundingClaimedAt = null;
      payment.deployTxHash = null;
      payment.pendingFundTxHash = null;
    },
    async markSupplierReleased(id, released: ReleasedSupplierPayment) {
      const payment = state.payments.find((item) => item.id === id);
      const contractId = payment?.escrowContractId?.trim() ?? "";
      const existingRelease = payment?.releaseTxHash?.trim() ?? "";
      if (
        !payment ||
        payment.status !== "approved" ||
        contractId.length === 0 ||
        existingRelease.length > 0 ||
        payment.releaseClaimedAt == null
      ) {
        throw new Error("No se pudo registrar la liberación.");
      }
      payment.status = "released";
      payment.releaseTxHash = released.releaseTxHash;
      payment.releaseClaimedAt = null;
    },
    rememberNonce(nonce) {
      if (nonce.nonce.length === 0) {
        throw new Error("El nonce no puede estar vacío.");
      }
      if (nonces.has(nonce.nonce)) {
        throw new Error("Ese nonce ya existe.");
      }
      nonces.set(nonce.nonce, { ...nonce, usedAt: null });
    },
    consumeNonce(nonce, now) {
      if (!nonceRecordIsFree(nonces, nonce, now)) return false;
      const record = nonces.get(nonce);
      if (!record) return false;
      record.usedAt = now.toISOString();
      return true;
    },
    nonceIsFree(nonce, now) {
      return nonceRecordIsFree(nonces, nonce, now);
    },
  };
}
