import type { BookingDocument } from "../Model/booking.js";
import DuffelService from "../Config/duffel.js";
import { type ProviderOutcome } from "./hotelProvider.js";
import { buildDuffelOrderPayload, DuffelPayloadError } from "./duffelOrderPayload.js";
import { classifyDuffelError, classifyDuffelOrder, summariseOrder } from "./duffelOrderOutcome.js";

const duffel = new DuffelService();

/**
 * Books a flight with Duffel (instant order, paid from the Duffel balance) and classifies the result.
 * Matches the "confirmed, failed, unknown" pattern from hotelProvider.ts.
 */
export const bookFlight = async (booking: BookingDocument): Promise<ProviderOutcome> => {
    let payload;
    try {
        payload = buildDuffelOrderPayload(booking);
    } catch (error: any) {
        if (error instanceof DuffelPayloadError) {
            console.error(`Could not build the Duffel order for booking ${booking._id}: ${error.code} (${error.message})`);
            return { outcome: "failed", reason: error.code };
        }
        console.error(`Unexpected error building the Duffel order for booking ${booking._id}:`, error);
        return { outcome: "unknown", reason: "unexpected_error" };
    }

    try {
        const result = await duffel.createOrder(payload);

        if (!result.success) {
            console.error(`Duffel order creation failed for booking ${booking._id}:`, result.error);
            return classifyDuffelError(result.error);
        }

        console.log(`Duffel order response for booking ${booking._id}:`, JSON.stringify(summariseOrder(result.data)));
        return classifyDuffelOrder(result.data);
    } catch (error: any) {
        console.error(`Unexpected error booking flight ${booking._id}:`, error);
        return { outcome: "unknown", reason: "unexpected_error" };
    }
};
