import {
  API_ROUTES,
  reviewExpenseApprovePath,
  reviewExpenseDetailPath,
  reviewExpenseReturnPath,
  supplierPaymentFundEscrowPath,
  supplierPaymentReleaseMilestonePath,
} from "@senda/shared";

export const SUPPLIER_PAYMENTS_URL = `/senda-api${API_ROUTES.businessSupplierPayments}`;
export const REVIEW_QUEUE_URL = `/senda-api${API_ROUTES.businessReviewQueue}`;

export function fundEscrowUrl(paymentId: string): string {
  return `/senda-api${supplierPaymentFundEscrowPath(paymentId)}`;
}

export function releaseMilestoneUrl(paymentId: string): string {
  return `/senda-api${supplierPaymentReleaseMilestonePath(paymentId)}`;
}

export function reviewExpenseDetailUrl(expenseId: string): string {
  return `/senda-api${reviewExpenseDetailPath(expenseId)}`;
}

export function reviewExpenseApproveUrl(expenseId: string): string {
  return `/senda-api${reviewExpenseApprovePath(expenseId)}`;
}

export function reviewExpenseReturnUrl(expenseId: string): string {
  return `/senda-api${reviewExpenseReturnPath(expenseId)}`;
}

export const BUSINESS_API = {
  sep10Challenge: `/senda-api${API_ROUTES.sep10Challenge}`,
  sep10Token: `/senda-api${API_ROUTES.sep10Token}`,
  session: `/senda-api${API_ROUTES.businessSession}`,
} as const;
