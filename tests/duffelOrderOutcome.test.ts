import {
  classifyDuffelError,
  classifyDuffelOrder,
  mapOrderToLookup,
  summariseOrder,
} from "../utils/duffelOrderOutcome.js";

const order = (overrides: any = {}) => ({
  id: "ord_1",
  booking_reference: "ABC123",
  total_amount: "250.50",
  total_currency: "GBP",
  payment_status: { awaiting_payment: false, paid_at: "2026-12-08T10:00:00Z" },
  documents: [{ type: "electronic_ticket", unique_identifier: "1252106312810", passenger_ids: ["pas_a1"] }],
  ...overrides,
});

describe("classifyDuffelOrder", () => {
  it("confirms a paid, ticketed order and keeps a summary", () => {
    const outcome: any = classifyDuffelOrder(order());

    expect(outcome.outcome).toBe("confirmed");
    expect(outcome.providerBookingId).toBe("ord_1");
    expect(outcome.providerData).toEqual({
      order_id: "ord_1",
      booking_reference: "ABC123",
      awaiting_payment: false,
      paid_at: "2026-12-08T10:00:00Z",
      document_count: 1,
      total_amount: "250.50",
      total_currency: "GBP",
    });
  });

  it("does not look at a top-level status field", () => {
    expect(classifyDuffelOrder(order({ status: "pending" })).outcome).toBe("confirmed");
    expect(classifyDuffelOrder(order({ status: "confirmed", payment_status: undefined })).outcome).toBe("unknown");
  });

  it("confirms a paid order with a booking reference even before e-tickets appear", () => {
    for (const documents of [[], undefined]) {
      const outcome: any = classifyDuffelOrder(order({ documents }));

      expect(outcome.outcome).toBe("confirmed");
      expect(outcome.providerBookingId).toBe("ord_1");
      expect(outcome.providerData.document_count).toBe(0);
    }
  });

  it("can be told to wait for e-tickets, staying unknown with the order id kept", () => {
    for (const documents of [[], undefined]) {
      const outcome: any = classifyDuffelOrder(order({ documents }), { requireTickets: true });

      expect(outcome.outcome).toBe("unknown");
      expect(outcome.reason).toBe("order_paid_but_no_documents_yet");
      expect(outcome.providerBookingId).toBe("ord_1");
    }
    expect(classifyDuffelOrder(order(), { requireTickets: true }).outcome).toBe("confirmed");
  });

  it("is unknown, with the order id kept, when paid but the airline gave no booking reference", () => {
    for (const booking_reference of ["", undefined, null]) {
      const outcome: any = classifyDuffelOrder(order({ booking_reference }));

      expect(outcome.outcome).toBe("unknown");
      expect(outcome.reason).toBe("order_paid_but_no_booking_reference");
      expect(outcome.providerBookingId).toBe("ord_1");
    }
  });

  it("is unknown, with the order id kept, while the order is awaiting payment", () => {
    const outcome: any = classifyDuffelOrder(order({ payment_status: { awaiting_payment: true, paid_at: null } }));

    expect(outcome.outcome).toBe("unknown");
    expect(outcome.reason).toBe("order_awaiting_payment");
    expect(outcome.providerBookingId).toBe("ord_1");
  });

  it("is unknown when the payment status is missing", () => {
    const outcome: any = classifyDuffelOrder(order({ payment_status: undefined }));

    expect(outcome.outcome).toBe("unknown");
    expect(outcome.reason).toBe("order_without_payment_status");
  });

  it("is unknown, without an id, when the response has no order id", () => {
    for (const bad of [undefined, null, {}, { id: "" }]) {
      const outcome: any = classifyDuffelOrder(bad);

      expect(outcome.outcome).toBe("unknown");
      expect(outcome.providerBookingId).toBeUndefined();
    }
  });
});

describe("classifyDuffelError", () => {
  it("treats a validation or state rejection as failed", () => {
    for (const status of [400, 404, 422]) {
      const outcome: any = classifyDuffelError({ status, code: "validation_error", message: "bad passenger" });

      expect(outcome.outcome).toBe("failed");
      expect(outcome.reason).toBe("provider_rejected: validation_error: bad passenger");
    }
  });

  it("does not call auth problems, timeouts or rate limits a refusal", () => {
    for (const status of [401, 403, 408, 425, 429]) {
      expect(classifyDuffelError({ status, code: "x", message: "y" }).outcome).toBe("unknown");
    }
  });

  it("treats server and network errors as unknown", () => {
    expect(classifyDuffelError({ status: 500, code: "SERVICE_ERROR", message: "boom" }).outcome).toBe("unknown");
    expect(classifyDuffelError({ status: 503, code: "x", message: "y" }).outcome).toBe("unknown");
    expect(classifyDuffelError({ message: "timeout" }).outcome).toBe("unknown");
    expect(classifyDuffelError(undefined).outcome).toBe("unknown");
  });

  it("keeps the reason short", () => {
    const outcome: any = classifyDuffelError({ status: 422, code: "x", message: "m".repeat(500) });

    expect(outcome.reason.length).toBeLessThanOrEqual(200);
  });
});

describe("mapOrderToLookup", () => {
  it("reports a paid, ticketed order as confirmed", () => {
    const found: any = mapOrderToLookup(order());

    expect(found.result).toBe("found");
    expect(found.providerStatus).toBe("confirmed");
    expect(found.providerBookingId).toBe("ord_1");
    expect(found.providerData.recoveredVia).toBe("lookup");
  });

  it("reports an order that is still awaiting payment as pending", () => {
    const found: any = mapOrderToLookup(order({ payment_status: { awaiting_payment: true, paid_at: null } }));

    expect(found.providerStatus).toBe("pending");
    expect(found.providerBookingId).toBe("ord_1");
  });

  it("reports a cancelled order as cancelled", () => {
    const found: any = mapOrderToLookup(order({ cancelled_at: "2026-12-09T09:00:00Z" }));

    expect(found.providerStatus).toBe("cancelled");
  });

  it("reports an unusable response as an error", () => {
    expect(mapOrderToLookup(undefined)).toEqual({ result: "error", reason: "lookup_order_without_id" });
    expect(mapOrderToLookup({})).toEqual({ result: "error", reason: "lookup_order_without_id" });
  });
});

describe("summariseOrder", () => {
  it("tolerates a missing order", () => {
    expect(summariseOrder(undefined)).toMatchObject({ order_id: null, document_count: 0 });
  });
});