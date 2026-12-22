import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  createSubmissionGate,
  isSupplierPaymentCreated,
  SUPPLIER_PAYMENT_SUCCESS_DURATION_MS,
  SUPPLIER_PAYMENT_SUCCESS_LIVE_REGION,
  supplierPaymentSuccessMessage,
} from "./supplier-payment-feedback";

describe("supplier payment success feedback", () => {
  it("only treats the API's 201 response as a completed registration", () => {
    assert.equal(isSupplierPaymentCreated(201), true);
    assert.equal(isSupplierPaymentCreated(200), false);
    assert.equal(isSupplierPaymentCreated(202), false);
    assert.equal(isSupplierPaymentCreated(400), false);
    assert.equal(isSupplierPaymentCreated(500), false);
  });

  it("identifies the saved supplier and amount and gives a refresh fallback", () => {
    const message = supplierPaymentSuccessMessage("Acme Supplies", 1250);

    assert.match(message, /Acme Supplies/);
    assert.match(message, /US\$\s?1\.250/);
    assert.match(message, /el pago ya quedó guardado/);
    assert.match(message, /actualizá la página/);
  });

  it("uses a polite, atomic live region for screen-reader confirmation", () => {
    assert.deepEqual(SUPPLIER_PAYMENT_SUCCESS_LIVE_REGION, {
      role: "status",
      "aria-live": "polite",
      "aria-atomic": true,
    });
    assert.equal(SUPPLIER_PAYMENT_SUCCESS_DURATION_MS, 8_000);
  });

  it("allows only one submission while a request is in flight", () => {
    const gate = createSubmissionGate();

    assert.equal(gate.tryStart(), true);
    assert.equal(gate.tryStart(), false);
    gate.finish();
    assert.equal(gate.tryStart(), true);
    gate.finish();
  });

  it("releases the submission gate after a failed request so the user can retry", () => {
    const gate = createSubmissionGate();

    assert.equal(gate.tryStart(), true);
    try {
      throw new Error("request failed");
    } catch {
      gate.finish();
    }

    assert.equal(gate.tryStart(), true);
  });
});
