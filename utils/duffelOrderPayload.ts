import type { BookingDocument } from "../Model/booking.js";

export type DuffelPayloadErrorCode =
    | "missing_flight_data_or_offer_id"
    | "missing_passengers"
    | "invalid_passenger"
    | "invalid_infant_association"
    | "invalid_total"
    | "invalid_currency";

export class DuffelPayloadError extends Error {
    readonly code: DuffelPayloadErrorCode;

    constructor(code: DuffelPayloadErrorCode, message?: string) {
        super(message ?? code);
        this.name = "DuffelPayloadError";
        this.code = code;
    }
}

export interface DuffelOrderPassenger {
    id: string;
    title: string;
    given_name: string;
    family_name: string;
    born_on: string;
    gender: "m" | "f";
    email: string;
    phone_number: string;
    infant_passenger_id?: string;
    identity_documents?: {
        type: "passport";
        unique_identifier: string;
        issuing_country_code: string;
        expires_on: string;
    }[];
}

export interface DuffelOrderPayload {
    type: "instant";
    selected_offers: string[];
    payments: { type: "balance"; currency: string; amount: string }[];
    passengers: DuffelOrderPassenger[];
    services?: { id: string; quantity: number }[];
    metadata?: { booking_reference: string };
}

// Duffel wants the link on the adult (`infant_passenger_id`); we store it on the infant (`accompanyingAdultId`).
// Every infant must name an adult on this booking, and an adult can carry only one infant.
const infantLinks = (passengers: any[]): Map<string, string> => {
    const links = new Map<string, string>();
    for (const infant of passengers.filter((p) => p?.passengerType === "infant")) {
        const adultId = infant.accompanyingAdultId;
        const adult = passengers.find(
            (p) =>
                p?.passengerType === "adult" &&
                p.duffelId === adultId &&
                (p.ageCategory === undefined || p.ageCategory === null || p.ageCategory === "adult")
        );
        if (typeof adultId !== "string" || !adultId || !adult) {
            throw new DuffelPayloadError("invalid_infant_association", `infant ${infant.duffelId} has no adult on this booking`);
        }
        if (links.has(adultId)) {
            throw new DuffelPayloadError("invalid_infant_association", `adult ${adultId} has more than one infant`);
        }
        links.set(adultId, infant.duffelId);
    }
    return links;
};

const toDuffelPassenger = (p: any, index: number, infantId?: string): DuffelOrderPassenger => {
    const required = [p?.duffelId, p?.title, p?.givenName, p?.familyName, p?.bornOn, p?.gender, p?.email, p?.phoneNumber];
    if (required.some((value) => typeof value !== "string" || !value)) {
        throw new DuffelPayloadError("invalid_passenger", `passenger at index ${index} is missing required details`);
    }

    const passenger: DuffelOrderPassenger = {
        id: p.duffelId,
        title: p.title,
        given_name: p.givenName,
        family_name: p.familyName,
        born_on: p.bornOn,
        gender: p.gender,
        email: p.email,
        phone_number: p.phoneNumber,
    };

    if (infantId) {
        passenger.infant_passenger_id = infantId;
    }

    // Mongoose hands back an (empty) object for an unset nested path, so check the fields, not the object.
    const document = p.identityDocument;
    if (document?.uniqueIdentifier && document?.issuingCountryCode && document?.expiresOn) {
        passenger.identity_documents = [
            {
                type: "passport",
                unique_identifier: document.uniqueIdentifier,
                issuing_country_code: document.issuingCountryCode,
                expires_on: document.expiresOn,
            },
        ];
    }

    return passenger;
};

// Builds the body for Duffel's "create order" call, from stored booking data only.
// Only fields Duffel needs are sent; passport, services and the infant link appear only when there is
// something to say, and the booking reference goes in `metadata` so the order can be traced back.
export const buildDuffelOrderPayload = (
    booking: Pick<BookingDocument, "flightData" | "totalPrice" | "bookingReference">
): DuffelOrderPayload => {
    const flightData: any = booking.flightData;

    if (!flightData || typeof flightData.offerId !== "string" || !flightData.offerId) {
        throw new DuffelPayloadError("missing_flight_data_or_offer_id");
    }

    const passengers: any[] = Array.isArray(flightData.passengers) ? Array.from(flightData.passengers) : [];
    if (passengers.length === 0) {
        throw new DuffelPayloadError("missing_passengers");
    }

    const currency = typeof flightData.price?.currency === "string" ? flightData.price.currency.toUpperCase() : "";
    if (!/^[A-Z]{3}$/.test(currency)) {
        throw new DuffelPayloadError("invalid_currency");
    }

    // The total already includes the extras (flightPricing.computeFlightTotal), in the offer's currency.
    const total = Number(booking.totalPrice);
    if (!Number.isFinite(total) || total <= 0) {
        throw new DuffelPayloadError("invalid_total");
    }

    const links = infantLinks(passengers);

    const payload: DuffelOrderPayload = {
        type: "instant",
        selected_offers: [flightData.offerId],
        payments: [{ type: "balance", currency, amount: total.toFixed(2) }],
        passengers: passengers.map((p, index) => toDuffelPassenger(p, index, links.get(p?.duffelId))),
    };

    const services = (Array.isArray(flightData.selectedServices) ? Array.from(flightData.selectedServices as any[]) : [])
        .filter((service: any) => typeof service?.id === "string" && service.id)
        .map((service: any) => ({
            id: service.id as string,
            quantity: Number.isInteger(service.quantity) && service.quantity > 0 ? (service.quantity as number) : 1,
        }));
    if (services.length > 0) payload.services = services;

    if (booking.bookingReference) {
        payload.metadata = { booking_reference: booking.bookingReference };
    }

    return payload;
};