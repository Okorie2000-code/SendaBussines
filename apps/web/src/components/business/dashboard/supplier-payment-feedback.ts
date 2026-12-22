export const SUPPLIER_PAYMENT_SUCCESS_DURATION_MS = 8_000;

export const SUPPLIER_PAYMENT_SUCCESS_LIVE_REGION = {
  role: "status",
  "aria-live": "polite",
  "aria-atomic": true,
} as const;

export function createSubmissionGate() {
  let active = false;

  return {
    tryStart(): boolean {
      if (active) return false;
      active = true;
      return true;
    },
    finish(): void {
      active = false;
    },
  };
}

export function isSupplierPaymentCreated(status: number): boolean {
  return status === 201;
}

export function supplierPaymentSuccessMessage(supplierName: string, amountUsd: number): string {
  const amount = new Intl.NumberFormat("es-AR", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amountUsd);

  return `Pago registrado para ${supplierName} por ${amount}. Si no aparece en el panel, el pago ya quedó guardado; actualizá la página para verlo.`;
}
