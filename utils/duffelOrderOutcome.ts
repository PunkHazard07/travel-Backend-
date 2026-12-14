import type { ProviderOutcome } from "./hotelProvider.js";
import type { ProviderLookupResult } from "./providerLookup.js";

// Statuses that don't prove "Duffel refused this order": our own key/permissions (401, 403),
// timeouts (408, 425) and rate limits (429). Nothing may have been refused, so nobody gets refunded
// on these; they wait for a person or a retry.
const NOT_A_REFUSAL = new Set([401, 403, 408, 425, 429]);

const short = (text: string): string => text.slice(0, 200);

export const REQUIRE_TICKETS_TO_CONFIRM = false;

export interface ClassifyOptions {
    requireTickets?: boolean;
}

export const summariseOrder = (order: any): Record<string, any> => ({
    order_id: order?.id ?? null,
    booking_reference: order?.booking_reference ?? null,
    awaiting_payment: order?.payment_status?.awaiting_payment ?? null,
    paid_at: order?.payment_status?.paid_at ?? null,
    document_count: Array.isArray(order?.documents) ? order.documents.length : 0,
    total_amount: order?.total_amount ?? null,
    total_currency: order?.total_currency ?? null,
});

// An order is confirmed once Duffel says it is paid (payment_status.awaiting_payment === false) and the airline
// has given a booking reference (the PNR the customer uses to check in). Anything short of that is "unknown",
// and the order id is kept so it can be looked up later.
export const classifyDuffelOrder = (order: any, { requireTickets = REQUIRE_TICKETS_TO_CONFIRM }: ClassifyOptions = {}): ProviderOutcome => {
    if (!order || typeof order.id !== "string" || !order.id) {
        return { outcome: "unknown", reason: "order_response_missing_id" };
    }

    const summary = summariseOrder(order);
    const paid = order.payment_status?.awaiting_payment === false;
    const hasReference = typeof order.booking_reference === "string" && order.booking_reference.length > 0;
    const ticketed = Array.isArray(order.documents) && order.documents.length > 0;

    if (paid && hasReference && (ticketed || !requireTickets)) {
        return { outcome: "confirmed", providerBookingId: order.id, providerData: summary };
    }

    const reason = !order.payment_status ? "order_without_payment_status" : !paid ? "order_awaiting_payment" : !hasReference ? "order_paid_but_no_booking_reference" : "order_paid_but_no_documents_yet";
        return { outcome: "unknown", reason, providerBookingId: order.id, providerData: summary };
};

export const classifyDuffelError = (error: any): ProviderOutcome => {
    const status = Number(error?.status);
    const code = error?.code ? String(error.code) : "unknown_code";
    const message = String(error?.message ?? "unexpected");

    if (Number.isFinite(status) && status >= 400 && status < 500 && !NOT_A_REFUSAL.has(status)) {
        return { outcome: "failed", reason: short(`provider_rejected: ${code} : ${message}`) };
    }

    return { outcome: "unknown", reason: short(`provider_error: ${Number.isFinite(status)? status : "no_status"} ${code}: ${message}`) };
};

// Reads an existing Duffel order for the recovery sweeper.
export const mapOrderToLookup = (order: any): ProviderLookupResult => {
    if (!order || typeof order.id !== "string" || !order.id) {
        return { result: "error", reason: "lookup_order_without_id" };
    }

    const summary = { ...summariseOrder(order), recoveredVia: "lookup" };

    if (order.cancelled_at) {
        return { result: "found", providerStatus: "cancelled", providerBookingId: order.id, providerData: summary };
    }

    const outcome = classifyDuffelOrder(order);
    return {
        result: "found",
        providerStatus: outcome.outcome === "confirmed" ? "confirmed" : "pending",
        providerBookingId: order.id,
        providerData: summary
    };
};