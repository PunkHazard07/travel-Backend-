import mongoose, { Schema, type Document, type Types } from "mongoose";
import { randomBytes } from "crypto";

export const BOOKING_TYPES = ["flight", "hotel"] as const;
export const BOOKING_STATUSES = ["pending", "confirmed", "cancelled", "failed"] as const;
export const PAYMENT_STATUSES = ["unpaid", "paid", "refunded", "processing", "flagged"] as const;

//what the supplier(LiteAPI / Duffel) did with the reservation.
export const FULFILLMENT_STATUSES = ["not_started", "in_progress", "confirmed", "failed", "unknown"] as const;

export type BookingType = (typeof BOOKING_TYPES)[number];
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export type FulfillmentStatus = (typeof FULFILLMENT_STATUSES)[number];

export interface FlightSegment {
    departure: { iataCode?: string; at?: Date };
    arrival: { iataCode?: string; at?: Date };
    carrierCode?: string;
    number?: string;
    duration?: string;
}

export interface FlightItinerary {
    duration?: string;
    segments: FlightSegment[];
}

export interface SelectedService {
    id?: string;
    quantity?: number;
    designator?: string;
    passengerId?: string;
}

export const PASSENGER_KINDS = ["adult", "child", "infant"] as const;
export type PassengerKind = (typeof PASSENGER_KINDS)[number];

export const AGE_CATEGORIES = ["infant", "child", "teenager", "adult"] as const;
export type AgeCategory = (typeof AGE_CATEGORIES)[number];

// Contact for the parent or guardian of a young person travelling with no adult on the booking.
export interface Guardian {
    givenName: string;
    familyName: string;
    email: string;
    phoneNumber: string;
}

export interface IdentityDocument {
    documentType: "passport";
    uniqueIdentifier: string;
    issuingCountryCode: string;
    expiresOn: string;
}

export interface FlightPassenger {
    duffelId: string;
    passengerType: PassengerKind;
    ageCategory?: AgeCategory;
    title: string;
    givenName: string;
    familyName: string;
    bornOn: string;
    gender: "m" | "f";
    email: string;
    phoneNumber: string;
    identityDocument?: IdentityDocument;
    accompanyingAdultId?: string | null;
    guardian?: Guardian;
}

export interface FlightData {
    offerId?: string;
    source: string;
    validatingAirlineCodes: string[];
    itineraries: FlightItinerary[];
    price?: {
        currency?: string;
        total?: number;
        base?: number;
    };
    selectedServices: SelectedService[];
    passengers?: FlightPassenger[];
}

export interface CurrencyConversion {
    from?: string;
    to?: string;
    originalAmount?: number;
    convertedAmount?: number;
}

export interface BookingDocument extends Document {
    userId: Types.ObjectId;
    bookingType: BookingType;
    flightData?: FlightData;
    hotelData: Record<string, any> | null;
    checkInDate?: Date;
    checkOutDate?: Date;
    bookingReference: string;
    provider: string;
    providerBookingId: string | null;
    offerId: string | null;
    prebookId: string | null;
    prebookedAt: Date | null;
    providerData: Record<string, any> | null;
    status: BookingStatus;
    paymentStatus: PaymentStatus;
    fulfillmentStatus: FulfillmentStatus;
    fulfillmentStartedAt: Date | null;
    fulfillmentCheckedAt: Date | null;
    fulfillmentAttempts: number;
    fulfillmentReason: string | null;
    paymentMethod: "paystack" | null;
    paymentReference: string | null;
    authorizationUrl: string | null;
    accessCode: string | null;
    paymentInitiatedAt: Date | null;
    paymentMetadata: Record<string, any> | null;
    currencyConversion?: CurrencyConversion;
    totalPrice: number;
    // Managed by mongoose via `timestamps: true`.
    createdAt: Date;
    updatedAt: Date;
}

const flightPassengerSchema = new Schema(
    {
        duffelId: { type: String, required: true },
        passengerType: { type: String, enum: PASSENGER_KINDS, required: true },
        ageCategory: { type: String, enum: AGE_CATEGORIES },
        title: { type: String, required: true },
        givenName: { type: String, required: true },
        familyName: { type: String, required: true },
        bornOn: { type: String, required: true },
        gender: { type: String, enum: ["m", "f"], required: true },
        email: { type: String, required: true },
        phoneNumber: { type: String, required: true },
        identityDocument: {
            documentType: { type: String, enum: ["passport"] },
            uniqueIdentifier: String,
            issuingCountryCode: String,
            expiresOn: String
        },
        accompanyingAdultId: { type: String, default: null },
        guardian: {
            givenName: String,
            familyName: String,
            email: String,
            phoneNumber: String,
        },
    },
    { _id: false }
);

const bookingSchema = new Schema<BookingDocument>(
    {
        userId: {
            type: Schema.Types.ObjectId,
            required: true,
            ref: "User",
        },
        bookingType: {
            type: String,
            required: true,
            enum: BOOKING_TYPES,
        },
        flightData: {
            offerId: {
                type: String,
            },
            source: {
                type: String,
                default: "duffel",
            },
            validatingAirlineCodes: [String],
            itineraries: [
                {
                    duration: String,
                    segments: [
                        {
                            departure: {
                                iataCode: String,
                                at: Date,
                            },
                            arrival: {
                                iataCode: String,
                                at: Date,
                            },
                            carrierCode: String,
                            number: String,
                            duration: String,
                        },
                    ],
                },
            ],
            price: {
                currency: String,
                total: Number,
                base: Number,
            },
            selectedServices: [
                {
                    id: String,
                    quantity: Number,
                    designator: String,
                    passengerId: String,
                },
            ],
            passengers: [flightPassengerSchema]
        },
        hotelData: {
            type: Schema.Types.Mixed,
            default: null,
        },
        checkInDate: {
            type: Date,
        },
        checkOutDate: {
            type: Date,
        },
        bookingReference: {
            type: String,
            required: true,
            unique: true,
        },
        provider: {
            type: String,
            default: null,
        },
        providerBookingId: {
            type: String,
            default: null,
        },
        offerId: {
            type: String,
            default: null
        },
        prebookId: {
            type: String,
            default: null,
        },
        prebookedAt: {
            type: Date,
            default: null,
        },
        providerData: {
            type: Schema.Types.Mixed,
            default: null,
        },
        status: {
            type: String,
            default: "pending",
            enum: BOOKING_STATUSES,
        },
        paymentStatus: {
            type: String,
            default: "unpaid",
            enum: PAYMENT_STATUSES,
        },
        fulfillmentStatus: {
            type: String,
            default: "not_started",
            enum: FULFILLMENT_STATUSES,
        },
        fulfillmentStartedAt: {
            type: Date,
            default: null,
        },
        fulfillmentCheckedAt: {
            type: Date,
            default: null,
        },
        fulfillmentAttempts: {
            type: Number,
            default: 0,
        },
        fulfillmentReason: {
            type: String,
            default: null,
        },
        paymentMethod: {
            type: String,
            enum: ["paystack"],
            default: null,
        },
        paymentReference: {
            type: String,
            default: null,
        },
        authorizationUrl: {
            type: String,
            default: null,
        },
        accessCode: {
            type: String,
            default: null,
        },
        paymentInitiatedAt: {
            type: Date,
            default: null,
        },
        paymentMetadata: {
            type: Schema.Types.Mixed,
            default: null,
        },
        currencyConversion: {
            from: String,
            to: String,
            originalAmount: Number,
            convertedAmount: Number,
        },
        totalPrice: {
            type: Number,
            required: true,
        },
    },
    { timestamps: true }
);

bookingSchema.pre("validate", function (next) {
    if (!this.bookingReference) {
        this.bookingReference =
            "BK-" + randomBytes(5).toString("hex").toUpperCase();
    }

    if (this.bookingType === "flight" && !this.flightData) {
        return next(new Error("Flight bookings require flightData"));
    }

    if (this.bookingType === "hotel" && !this.hotelData) {
        return next(new Error("Hotel bookings require hotelData"));
    }
    next();
});

const Booking = mongoose.model<BookingDocument>("Booking", bookingSchema);

export default Booking;