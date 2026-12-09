import { jest, describe, it, expect } from "@jest/globals";

jest.unstable_mockModule("../Model/booking.js", () => ({
  __esModule: true,
  default: {},
}));
jest.unstable_mockModule("../Config/bookingService.js", () => ({
  bookingService: {},
}));

const { outcomeToSet } = await import("../Config/fulfillment.js");

const NOW = new Date("2026-12-08T12:00:00.000Z");

describe("outcomeToSet", () => {
  it("records a confirmed outcome with the provider id and data", () => {
    const set = outcomeToSet(
      { outcome: "confirmed", providerBookingId: "ord_1", providerData: { order_id: "ord_1" } },
      NOW
    );

    expect(set).toMatchObject({
      status: "confirmed",
      fulfillmentStatus: "confirmed",
      providerBookingId: "ord_1",
      providerData: { order_id: "ord_1" },
    });
  });

  it("keeps the provider id and data on an unknown outcome that has them", () => {
    const set = outcomeToSet(
      {
        outcome: "unknown",
        reason: "order_paid_but_no_documents_yet",
        providerBookingId: "ord_1",
        providerData: { order_id: "ord_1" },
      },
      NOW
    );

    expect(set).toMatchObject({
      status: "pending",
      fulfillmentStatus: "unknown",
      fulfillmentReason: "order_paid_but_no_documents_yet",
      providerBookingId: "ord_1",
      providerData: { order_id: "ord_1" },
    });
  });

  it("does not touch the provider fields on an unknown outcome without them", () => {
    const set = outcomeToSet({ outcome: "unknown", reason: "provider_error: 500" }, NOW);

    expect(set).toMatchObject({ status: "pending", fulfillmentStatus: "unknown" });
    expect("providerBookingId" in set).toBe(false);
    expect("providerData" in set).toBe(false);
  });

  it("records a failed outcome without provider fields", () => {
    const set = outcomeToSet({ outcome: "failed", reason: "provider_rejected" }, NOW);

    expect(set).toMatchObject({ status: "failed", fulfillmentStatus: "failed", fulfillmentReason: "provider_rejected" });
    expect("providerBookingId" in set).toBe(false);
  });
});