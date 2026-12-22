"use client";

import { Calendar, ChevronDown, Download, ListFilter, Search, Tag, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ReviewCategory,
  ReviewQueueResponse,
  ReviewStatus,
  ReviewableExpense,
} from "@senda/shared";
import { REVIEW_CATEGORIES, REVIEW_STATUSES } from "@senda/shared";

import {
  REVIEW_QUEUE_URL,
  reviewExpenseApproveUrl,
  reviewExpenseDetailUrl,
  reviewExpenseReturnUrl,
} from "@/lib/business-api";

// ─── Types ─────────────────────────────────────────────────────────────────

interface ReviewQueueProps {
  initialData?: ReviewQueueResponse;
}

type StatusFilter = ReviewStatus | "all";
type CategoryFilter = ReviewCategory | "all";

// ─── Helpers ───────────────────────────────────────────────────────────────

const STATUS_STYLE: Record<ReviewStatus, string> = {
  pending: "bg-[#f4ecd8] text-[#8a6730]",
  returned: "bg-[#f8e6e3] text-[#a24b45]",
  approved: "bg-[#e5f2e6] text-[#2f7a46]",
};

const STATUS_LABEL: Record<ReviewStatus, string> = {
  pending: "Pending",
  returned: "Returned",
  approved: "Approved",
};

const CATEGORY_LABEL: Record<ReviewCategory | "all", string> = {
  all: "All",
  meals: "Meals",
  software: "Software",
  travel: "Travel",
  equipment: "Equipment",
  marketing: "Marketing",
  other: "Other",
};

function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(cents);
}

function formatDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

// ─── Main component ────────────────────────────────────────────────────────

export function ReviewQueue({ initialData }: ReviewQueueProps) {
  // Filters
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;

  // Data
  const [data, setData] = useState<ReviewQueueResponse | null>(initialData ?? null);
  const [loading, setLoading] = useState(initialData == null);
  const [error, setError] = useState<string | null>(null);

  // Detail / action panel
  const [selectedExpense, setSelectedExpense] = useState<ReviewableExpense | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Action state
  const [actionLoading, setActionLoading] = useState(false);
  const [returnReason, setReturnReason] = useState("");
  const [showReturnForm, setShowReturnForm] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Debounce search
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedQuery(query);
      setPage(1);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query]);

  // Fetch list
  const fetchExpenses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        status: statusFilter,
        category: categoryFilter,
        page: String(page),
        pageSize: String(PAGE_SIZE),
      });
      if (debouncedQuery.length > 0) params.set("search", debouncedQuery);

      const response = await fetch(`${REVIEW_QUEUE_URL}?${params.toString()}`);
      if (response.status === 401) {
        window.location.href = "/empresas/login";
        return;
      }
      if (!response.ok) {
        throw new Error("No se pudo cargar la cola de revisión.");
      }
      const json = (await response.json()) as ReviewQueueResponse;
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado.");
    } finally {
      setLoading(false);
    }
  }, [debouncedQuery, statusFilter, categoryFilter, page]);

  // Initial fetch only when no initial data, or whenever filters change
  const isFirstRender = useRef(true);
  useEffect(() => {
    if (isFirstRender.current && initialData != null) {
      isFirstRender.current = false;
      return;
    }
    isFirstRender.current = false;
    void fetchExpenses();
  }, [fetchExpenses, initialData]);

  // Open detail panel
  async function openExpense(expense: ReviewableExpense) {
    setSelectedExpense(expense);
    setDetailError(null);
    setActionError(null);
    setShowReturnForm(false);
    setReturnReason("");
    if (expense.status !== "pending") return; // already decided, no need to re-fetch
    setDetailLoading(true);
    try {
      const response = await fetch(reviewExpenseDetailUrl(expense.id));
      if (!response.ok) throw new Error("No se pudo cargar el detalle.");
      const json = (await response.json()) as { expense: ReviewableExpense };
      setSelectedExpense(json.expense);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Error inesperado.");
    } finally {
      setDetailLoading(false);
    }
  }

  // Approve
  async function handleApprove() {
    if (!selectedExpense) return;
    setActionLoading(true);
    setActionError(null);
    try {
      const response = await fetch(reviewExpenseApproveUrl(selectedExpense.id), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewer: "me" }),
      });
      if (!response.ok) {
        const body = (await response.json()) as { error?: string };
        throw new Error(body.error ?? "No se pudo aprobar el gasto.");
      }
      const json = (await response.json()) as { expense: ReviewableExpense };
      setSelectedExpense(json.expense);
      void fetchExpenses();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Error inesperado.");
    } finally {
      setActionLoading(false);
    }
  }

  // Return
  async function handleReturn() {
    if (!selectedExpense || returnReason.trim().length === 0) return;
    setActionLoading(true);
    setActionError(null);
    try {
      const response = await fetch(reviewExpenseReturnUrl(selectedExpense.id), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reviewer: "me", reason: returnReason.trim() }),
      });
      if (!response.ok) {
        const body = (await response.json()) as { error?: string };
        throw new Error(body.error ?? "No se pudo devolver el gasto.");
      }
      const json = (await response.json()) as { expense: ReviewableExpense };
      setSelectedExpense(json.expense);
      setShowReturnForm(false);
      setReturnReason("");
      void fetchExpenses();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Error inesperado.");
    } finally {
      setActionLoading(false);
    }
  }

  // CSV export — uses only the current filtered data
  function exportCsv() {
    if (!data) return;
    const header = ["ID", "Submitted by", "Merchant", "Detail", "Date", "Amount (USD)", "Status"];
    const lines = data.items.map((row) =>
      [
        row.id,
        row.submitter,
        row.merchant,
        row.detail,
        row.date,
        String(row.amountUsd),
        STATUS_LABEL[row.status],
      ]
        .map((value) => `"${value.replaceAll('"', '""')}"`)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...lines].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `review-queue-page-${page}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const metrics = data?.metrics;
  const rows = data?.items ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mx-auto w-full max-w-[1080px]">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[1.7rem] font-medium tracking-tight text-[#1d2420]">Review queue</h1>
          <p className="mt-1 text-sm text-[#7b847e]">Approve or return expenses your team submitted.</p>
        </div>
        <button
          type="button"
          onClick={exportCsv}
          disabled={!data || rows.length === 0}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#e1e4df] bg-white px-3 py-2 text-sm text-[#24302b] hover:bg-[#f7f8f6] disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Download className="size-3.5" aria-hidden />
          Export CSV
        </button>
      </div>

      {/* Metrics */}
      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        <Stat
          label="Waiting for review"
          value={metrics ? String(metrics.pending) : "—"}
          note={metrics ? `${formatUsd(metrics.pendingAmountUsd)} in total` : ""}
        />
        <Stat
          label="Returned today"
          value={metrics ? String(metrics.returnedToday) : "—"}
          note={metrics?.returnedToday === 1 ? "1 expense returned" : `${metrics?.returnedToday ?? 0} expenses returned`}
        />
        <Stat
          label="Approved this month"
          value={metrics ? String(metrics.approvedThisMonth) : "—"}
          note={metrics ? `${formatUsd(metrics.approvedAmountThisMonth)} approved` : ""}
        />
      </div>

      {/* Search & Filters */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <label className="relative block min-w-[16rem] flex-1 sm:max-w-sm">
          <span className="sr-only">Search merchant, person or ID</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#8b938e]" aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search merchant, person or ID"
            className="h-10 w-full rounded-lg border border-[#e1e4df] bg-white pr-3 pl-9 text-sm text-[#1d2420] outline-none placeholder:text-[#8b938e] focus:border-[#2f8f62]"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <FilterSelect
            icon={<ListFilter className="size-3.5" aria-hidden />}
            value={statusFilter}
            onChange={(v) => { setStatusFilter(v as StatusFilter); setPage(1); }}
            options={[
              { value: "all", label: "Status: All" },
              ...REVIEW_STATUSES.map((s) => ({ value: s, label: `Status: ${STATUS_LABEL[s]}` })),
            ]}
          />
          <FilterSelect
            icon={<Tag className="size-3.5" aria-hidden />}
            value={categoryFilter}
            onChange={(v) => { setCategoryFilter(v as CategoryFilter); setPage(1); }}
            options={[
              { value: "all", label: "Category: All" },
              ...REVIEW_CATEGORIES.map((c) => ({ value: c, label: `Category: ${CATEGORY_LABEL[c]}` })),
            ]}
          />
        </div>
      </div>

      {/* Table */}
      <div className="mt-4 overflow-hidden rounded-2xl border border-[#e4e6e1] bg-white">
        {error && (
          <div className="border-b border-[#eef0ec] px-4 py-3 text-sm text-[#a24b45]">{error}</div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-sm">
            <thead className="bg-[#f6f7f4] text-[0.68rem] tracking-[0.08em] text-[#8b938e] uppercase">
              <tr>
                <th className="px-4 py-3 font-medium">ID</th>
                <th className="px-4 py-3 font-medium">Submitted by</th>
                <th className="px-4 py-3 font-medium">Merchant</th>
                <th className="px-4 py-3 font-medium">Date</th>
                <th className="px-4 py-3 text-right font-medium">Amount</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3">
                  <span className="sr-only">Action</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#8b938e]">
                    Loading…
                  </td>
                </tr>
              )}
              {!loading && rows.length === 0 && !error && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#8b938e]">
                    No expenses match the current filters.
                  </td>
                </tr>
              )}
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className={`border-t border-[#eef0ec] ${loading ? "opacity-50" : ""}`}
                >
                  <td className="px-4 py-3.5 text-[#5f6863]">{row.id}</td>
                  <td className="px-4 py-3.5">
                    <span className="flex items-center gap-2.5">
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#6e8f7c] text-[0.65rem] font-medium text-white">
                        {row.submitterInitials}
                      </span>
                      {row.submitter}
                    </span>
                  </td>
                  <td className="px-4 py-3.5">
                    <span className="block font-medium text-[#1d2420]">{row.merchant}</span>
                    <span className="text-xs text-[#8b938e]">{row.detail}</span>
                  </td>
                  <td className="px-4 py-3.5 text-[#5f6863]">{formatDate(row.date)}</td>
                  <td className="px-4 py-3.5 text-right font-medium text-[#1d2420]">
                    {formatUsd(row.amountUsd)}
                  </td>
                  <td className="px-4 py-3.5">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[row.status]}`}
                    >
                      <span className="size-1.5 rounded-full bg-current" aria-hidden />
                      {STATUS_LABEL[row.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <button
                      type="button"
                      onClick={() => openExpense(row)}
                      className={
                        row.status === "pending"
                          ? "rounded-lg border border-[#e1e4df] bg-white px-3 py-1.5 text-sm text-[#24302b] hover:bg-[#f7f8f6]"
                          : "px-3 py-1.5 text-sm text-[#5f6863] hover:text-[#1d2420]"
                      }
                    >
                      {row.status === "pending" ? "Review" : "View"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#eef0ec] px-4 py-3">
          <p className="text-sm text-[#8b938e]">
            {loading
              ? "Loading…"
              : `Showing ${rows.length === 0 ? 0 : (page - 1) * PAGE_SIZE + 1}–${(page - 1) * PAGE_SIZE + rows.length} of ${total} expenses`}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-lg border border-[#e1e4df] bg-white px-3 py-1.5 text-sm text-[#24302b] hover:bg-[#f7f8f6] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="rounded-lg border border-[#e1e4df] bg-white px-3 py-1.5 text-sm text-[#24302b] hover:bg-[#f7f8f6] disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      </div>

      {/* Detail / review panel */}
      {selectedExpense && (
        <ExpenseDetailPanel
          expense={selectedExpense}
          loading={detailLoading}
          error={detailError}
          actionLoading={actionLoading}
          actionError={actionError}
          showReturnForm={showReturnForm}
          returnReason={returnReason}
          onReturnReasonChange={setReturnReason}
          onShowReturnForm={() => setShowReturnForm(true)}
          onCancelReturn={() => { setShowReturnForm(false); setReturnReason(""); }}
          onApprove={handleApprove}
          onReturn={handleReturn}
          onClose={() => { setSelectedExpense(null); setActionError(null); setShowReturnForm(false); }}
        />
      )}
    </div>
  );
}

// ─── Expense detail panel ─────────────────────────────────────────────────

interface DetailPanelProps {
  expense: ReviewableExpense;
  loading: boolean;
  error: string | null;
  actionLoading: boolean;
  actionError: string | null;
  showReturnForm: boolean;
  returnReason: string;
  onReturnReasonChange: (value: string) => void;
  onShowReturnForm: () => void;
  onCancelReturn: () => void;
  onApprove: () => void;
  onReturn: () => void;
  onClose: () => void;
}

function ExpenseDetailPanel({
  expense,
  loading,
  error,
  actionLoading,
  actionError,
  showReturnForm,
  returnReason,
  onReturnReasonChange,
  onShowReturnForm,
  onCancelReturn,
  onApprove,
  onReturn,
  onClose,
}: DetailPanelProps) {
  const isPending = expense.status === "pending";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Expense ${expense.id}`}
      className="fixed inset-0 z-40 flex items-end justify-end bg-black/20 sm:items-start sm:pt-16"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="relative flex h-full w-full max-w-md flex-col overflow-y-auto bg-white shadow-xl sm:h-auto sm:max-h-[80dvh] sm:rounded-2xl">
        {/* Panel header */}
        <div className="flex items-center justify-between border-b border-[#eef0ec] px-6 py-4">
          <div>
            <p className="text-xs text-[#8b938e] uppercase tracking-wider">{expense.id}</p>
            <h2 className="mt-0.5 text-base font-medium text-[#1d2420]">{expense.merchant}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1 text-[#8b938e] hover:bg-[#f7f8f6] hover:text-[#1d2420]"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 px-6 py-4">
          {loading && <p className="text-sm text-[#8b938e]">Loading…</p>}
          {error && <p className="text-sm text-[#a24b45]">{error}</p>}

          <Field label="Submitted by" value={`${expense.submitter}`} />
          <Field label="Detail" value={expense.detail} />
          <Field label="Date" value={formatDate(expense.date)} />
          <Field label="Amount" value={formatUsd(expense.amountUsd)} />
          <div>
            <p className="text-xs text-[#8b938e]">Status</p>
            <span
              className={`mt-1 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs ${STATUS_STYLE[expense.status]}`}
            >
              <span className="size-1.5 rounded-full bg-current" aria-hidden />
              {STATUS_LABEL[expense.status]}
            </span>
          </div>
          {expense.reviewer && (
            <Field label="Reviewed by" value={expense.reviewer} />
          )}
          {expense.reviewedAt && (
            <Field
              label="Reviewed at"
              value={new Date(expense.reviewedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}
            />
          )}
          {expense.returnReason && (
            <Field label="Return reason" value={expense.returnReason} />
          )}
        </div>

        {/* Actions */}
        {isPending && (
          <div className="border-t border-[#eef0ec] px-6 py-4 space-y-3">
            {actionError && (
              <p className="text-sm text-[#a24b45]">{actionError}</p>
            )}
            {!showReturnForm ? (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onApprove}
                  disabled={actionLoading}
                  className="flex-1 rounded-lg bg-[#2f8f62] px-4 py-2 text-sm font-medium text-white hover:bg-[#267a52] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {actionLoading ? "Processing…" : "Approve"}
                </button>
                <button
                  type="button"
                  onClick={onShowReturnForm}
                  disabled={actionLoading}
                  className="flex-1 rounded-lg border border-[#e1e4df] bg-white px-4 py-2 text-sm text-[#24302b] hover:bg-[#f7f8f6] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Return
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="block">
                  <span className="text-xs text-[#5f6863]">Return reason</span>
                  <textarea
                    value={returnReason}
                    onChange={(e) => onReturnReasonChange(e.target.value)}
                    rows={3}
                    placeholder="Missing itemized receipt…"
                    className="mt-1 w-full rounded-lg border border-[#e1e4df] px-3 py-2 text-sm text-[#1d2420] outline-none placeholder:text-[#8b938e] focus:border-[#2f8f62]"
                  />
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={onReturn}
                    disabled={actionLoading || returnReason.trim().length === 0}
                    className="flex-1 rounded-lg bg-[#a24b45] px-4 py-2 text-sm font-medium text-white hover:bg-[#8f3f3a] disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {actionLoading ? "Processing…" : "Confirm return"}
                  </button>
                  <button
                    type="button"
                    onClick={onCancelReturn}
                    disabled={actionLoading}
                    className="rounded-lg border border-[#e1e4df] bg-white px-4 py-2 text-sm text-[#24302b] hover:bg-[#f7f8f6] disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-[#8b938e]">{label}</p>
      <p className="mt-0.5 text-sm text-[#1d2420]">{value}</p>
    </div>
  );
}

// ─── Sub-components ────────────────────────────────────────────────────────

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <section className="rounded-2xl border border-[#e4e6e1] bg-white px-4 py-4">
      <h2 className="text-sm text-[#5f6863]">{label}</h2>
      <p className="mt-2 text-3xl font-medium tracking-tight text-[#1d2420]">{value}</p>
      <p className="mt-1 text-sm text-[#8b938e]">{note}</p>
    </section>
  );
}

interface FilterSelectProps {
  icon: React.ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}

function FilterSelect({ icon, value, onChange, options }: FilterSelectProps) {
  return (
    <label className="relative inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-lg border border-[#e1e4df] bg-white px-3 text-sm text-[#24302b] hover:bg-[#f7f8f6]">
      {icon}
      <span>{options.find((o) => o.value === value)?.label ?? value}</span>
      <ChevronDown className="size-3.5 text-[#8b938e]" aria-hidden />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="absolute inset-0 cursor-pointer opacity-0"
        aria-label={options[0]?.label ?? "Filter"}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
