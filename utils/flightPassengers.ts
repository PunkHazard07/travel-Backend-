import type { FlightPassenger, IdentityDocument, PassengerKind } from "../Model/booking.js";
import { BookingError } from "./bookingError.js";

export interface PassengerIssue {
    index: number;
    field: string;
    message: string;
}

const MAX_PASSENGERS = 9;

const INFANT_MAX_AGE_AT_LAST_FLIGHT = 1;
const CHILD_MIN_AGE_AT_FIRST_FLIGHT = 2;
const CHILD_MAX_AGE_AT_LAST_FLIGHT = 17;
const ADULT_MIN_AGE_AT_FIRST_FLIGHT = 12;

const TITLES = ["mr", "ms", "mrs", "miss", "dr"];
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M}' .-]*$/u;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+[1-9]\d{6,14}$/;
const DOCUMENT_NUMBER_PATTERN = /^[A-Za-z0-9]{4,20}$/;
const COUNTRY_PATTERN = /^[A-Z]{2}$/;

interface YMD {
    y: number;
    m: number;
    d: number;
}

const parseYMD = (value: string): YMD | null => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
        return { y, m, d };
};

const compareYMD = (a: YMD, b: YMD): number => a.y - b.y || a.m - b.m || a.d - b.d;

const ageOn = (born: YMD, on: YMD): number => {
    let age = on.y - born.y;
    if (on.m < born.m || (on.m === born.m && on.d < born.d)) age -= 1;
    return age;
};

const str = (value: unknown): string => (typeof value === "string" ? value.trim(): "");

const firstOf = (source: any, ...keys: string[]): string => {
    for (const key of keys) {
        const value = str(source?.[key]);
        if (value) return value;
    }
    return "";
};

const toKind = (raw: unknown): PassengerKind | null => {
    const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (value === "adult") return "adult";
    if (value === "child") return "child";
    if (value === "infant" || value === "infant_without_seat") return "infant";
    return null;
};

const slotKind = (slot: any): PassengerKind | null => {
    const byType = toKind(slot?.type);
    if (byType) return byType;
    if (Number.isInteger(slot?.age)) {
        if (slot.age < 2) return "infant";
        if (slot.age < 12) return "child";
        return "adult";
    }
    return null;
};

const travelWindow = (offer: any, now: Date): { first: YMD; last: YMD } => {
    const dates: YMD[] = [];
    const slices = Array.isArray(offer?.slices) ? offer.slices : [];
    for (const slice of slices) {
        const segments = Array.isArray(slice?.segments) ? slice.segments : [];
        for (const segment of segments) {
            if (typeof segment?.departing_at === "string") {
                const parsed = parseYMD(segment.departing_at.slice(0, 10));
                if (parsed) dates.push(parsed);
            }
        }
    }
    if (dates.length === 0) {
        const today = parseYMD(now.toISOString().slice(0, 10)) as YMD;
        return { first: today, last: today };
    }
    dates.sort(compareYMD);
    return { first: dates[0], last: dates[dates.length - 1] };
};

const slotsFromOffer = (offer: any): Record<PassengerKind, string[]> => {
    const slots: Record<PassengerKind, string[]> = { adult: [], child: [], infant: [] };
    if (!Array.isArray(offer?.passengers) || offer.passengers.length === 0) {
        throw new BookingError(502, "PROVIDER_BAD_RESPONSE", "The flight offer has no passenger data.");
    }
    for (const slot of offer.passengers) {
        const kind = slotKind(slot);
        if (!kind || typeof slot?.id !== "string" || !slot.id) {
            throw new BookingError(502, "PROVIDER_BAD_RESPONSE", "The flight offer has unusable passenger data.");
        }
        slots[kind].push(slot.id);
    }
    return slots;
};

const countKinds = (kinds: PassengerKind[]): Record<PassengerKind, number> => {
    const counts: Record<PassengerKind, number> = { adult: 0, child: 0, infant: 0 };
    for (const kind of kinds) counts[kind] += 1;
    return counts;
};

type Draft = Omit<FlightPassenger, "duffelId" | "infantPassengerId">;

// Turns the client's traveller list into the passengers Duffel expects, with the
// Duffel passenger id for each one taken from the offer itself.
// Throws a BookingError(400) listing every problem found, or 502 if the offer is unusable.
export const validateAndAssignPassengers = (input: unknown, offer: any, now: Date = new Date()): FlightPassenger[] => {
    if (!Array.isArray(input) || input.length === 0 || input.length > MAX_PASSENGERS) {
        throw new BookingError(400, "INVALID_PASSENGERS", `Passengers must be a list of 1 to ${MAX_PASSENGERS} people`);
    }

    const issues: PassengerIssue[] = [];
    const add = (index: number, field: string, message: string) => {
        issues.push({ index, field, message });
    };
    const invalid = () => new BookingError(400, "INVALID_PASSENGERS", "Some passenger details are missing or invalid.", { issues });

    const rawKinds = input.map((p: any, index: number) => {
        const kind = toKind(p?.type ?? p?.passengerType);
        if (!kind) add(index, "type", "type must be adult, child or infant");
        return kind;
    })
    if (issues.length > 0) throw invalid();
    const kinds = rawKinds as PassengerKind[];

    const slots = slotsFromOffer(offer);
    const expected = { adult: slots.adult.length, child: slots.child.length, infant: slots.infant.length };
    const received = countKinds(kinds);
    if (expected.adult !== received.adult || expected.child !== received.child || expected.infant !== received.infant) {
        throw new BookingError(
            400,
            "PASSENGER_COUNT_MISMATCH",
            "The passengers sent don't match the passengers on this flight offer.",
            { expected, received }
        );
    }
    if (expected.infant > expected.adult) {
        throw new BookingError(400, "INFANTS_EXCEED_ADULTS", "Each infant must travel with a different adult.");
    }

    const { first, last } = travelWindow(offer, now);
    const today = parseYMD(now.toISOString().slice(0, 10)) as YMD;
    const documentRequired = offer?.passenger_identity_documents_required === true;

    const drafts: Draft[] = input.map((p: any, index: number) => {
        const kind = kinds[index];

        const givenName = firstOf(p, "firstName", "givenName", "first_name");
        const familyName = firstOf(p, "lastName", "familyName", "last_name");
        if (!givenName || !NAME_PATTERN.test(givenName) || givenName.length > 100) {
            add(index, "firstName", "first name is required and may only contain letters, spaces, apostrophes and hyphens");
        }
        if (!familyName || !NAME_PATTERN.test(familyName) || familyName.length > 100) {
            add(index, "lastName", "last name is required and may only contain letters, spaces, apostrophes and hyphens");
        }

        const title = firstOf(p, "title").toLowerCase().replace(/\.$/, "");
        if (!TITLES.includes(title)) add(index, "title", `title must be one of: ${TITLES.join(", ")}`);

        const genderRaw = firstOf(p, "gender").toLowerCase();
        const gender = genderRaw === "m" || genderRaw === "male" ? "m" : genderRaw === "f" || genderRaw ==="female" ? "f" : "";
        if (!gender) add(index, "gender", "gender must be male or female (m or f)");

        const bornOn = firstOf(p, "dateOfBirth", "bornOn", "born_on");
        const born = parseYMD(bornOn);
        if (!born) {
            add(index, "dateOfBirth", "date of birth must be a real date in YYYY-MM-DD format");
        } else if (compareYMD(born, today) > 0) {
            add(index, "dateOfBirth", "date of birth can't be in the future");
        } else if (kind === "infant" && ageOn(born, last) > INFANT_MAX_AGE_AT_LAST_FLIGHT) {
            add(index, "dateOfBirth", "an infant must be under 2 on the date of the last flight");
        } else if (
            kind === "child" &&
            (ageOn(born, first) < CHILD_MIN_AGE_AT_FIRST_FLIGHT || ageOn(born, last) > CHILD_MAX_AGE_AT_LAST_FLIGHT)
        ) {
            add(index, "dateOfBirth", "a child must be between 2 and 17 on the flight dates");
        } else if (kind === "adult" && ageOn(born, first) < ADULT_MIN_AGE_AT_FIRST_FLIGHT) {
            add(index, "dateOfBirth", "an adult must be at least 12 on the date of the first flight");
        }

        const email = firstOf(p, "email").toLowerCase();
        const phoneRaw = firstOf(p, "phoneNumber", "phone_number", "phone");
        const phoneNumber = phoneRaw.replace(/[\s\-().]/g, "");
        const contactRequired = kind === "adult";
        if (email ? !EMAIL_PATTERN.test(email) || email.length > 254 : contactRequired) {
            add(index, "email", "a valid email address is required");
        }
        if (phoneRaw ? !PHONE_PATTERN.test(phoneNumber) : contactRequired) {
            add(index, "phoneNumber", "a phone number in international format (e.g. +2348012345678) is required");
        }

        const documentInput = p?.identityDocument ?? {};
        const number = (firstOf(documentInput, "number", "uniqueIdentifier") || firstOf(p, "passportNumber")).toUpperCase();
        const country = (
            firstOf(documentInput, "issuingCountryCode", "issuingCountry") || firstOf(p, "passportIssuingCountry")
        ).toUpperCase();
        const expiresOn = firstOf(documentInput, "expiresOn", "expiryDate") || firstOf(p, "passportExpiryDate");

        let identityDocument: IdentityDocument | undefined;
        if (!number && !country && !expiresOn) {
            if (documentRequired) add(index, "identityDocument", "a passport is required for this flight");
        } else {
            const expires = parseYMD(expiresOn);
            let documentOk = true;
            if (!DOCUMENT_NUMBER_PATTERN.test(number)) {
                add(index, "identityDocument.number", "passport number must be 4 to 20 letters or digits");
                documentOk = false;
            }
            if (!COUNTRY_PATTERN.test(country)) {
                add(index, "identityDocument.issuingCountryCode", "issuing country must be a 2-letter country code");
                documentOk = false;
            }
            if (!expires) {
                add(index, "identityDocument.expiresOn", "passport expiry must be a real date in YYYY-MM-DD format");
                documentOk = false;
            } else if (compareYMD(expires, last) < 0) {
                add(index, "identityDocument.expiresOn", "passport expires before the last flight");
                documentOk = false;
            }
            if (documentOk) {
                identityDocument = {
                    documentType: "passport",
                    uniqueIdentifier: number,
                    issuingCountryCode: country,
                    expiresOn,
                };
            }
        }

        return {
            passengerType: kind,
            title,
            givenName,
            familyName,
            bornOn,
            gender: gender as "m" | "f",
            email,
            phoneNumber,
            ...(identityDocument ? { identityDocument } : {}),
        };
    });

    // Children and infants may share the lead adult's contact details.
    const lead = drafts.find((d) => d.passengerType === "adult" && d.email && PHONE_PATTERN.test(d.phoneNumber));
    drafts.forEach((draft, index) => {
        if (draft.passengerType === "adult") return;
        if (!draft.email && lead) draft.email = lead.email;
        if (!draft.phoneNumber && lead) draft.phoneNumber = lead.phoneNumber;
        if (!draft.email) add(index, "email", "a valid email address is required");
        if (!draft.phoneNumber) add(index, "phoneNumber", "a phone number in international format is required");
    });

    const seenNames = new Map<string, number>();
    drafts.forEach((draft, index) => {
        if (!draft.givenName || !draft.familyName) return;
        const key = `${draft.givenName} ${draft.familyName}`.toLowerCase().replace(/\s+/g, " ");
        if (seenNames.has(key)) {
            add(index, "firstName", "two passengers can't have the same first and last name");
        } else {
            seenNames.set(key, index);
        }
    });

    // Offer slots are the only source of Duffel ids. A client-sent id is honoured
    // only if it is a free slot of the right type; the rest are assigned in order.
    const pools: Record<PassengerKind, string[]> = {
        adult: [...slots.adult],
        child: [...slots.child],
        infant: [...slots.infant],
    };
    const assigned: (string | null)[] = new Array(input.length).fill(null);

    input.forEach((p: any, index: number) => {
        const sent = str(p?.id);
        if (!sent) return;
        const pool = pools[kinds[index]];
        const position = pool.indexOf(sent);
        if (position === -1) {
            add(index, "id", `id isn't an available ${kinds[index]} passenger on this offer`);
            return;
        }
        pool.splice(position, 1);
        assigned[index] = sent;
    });

    input.forEach((_p: unknown, index: number) => {
        if (assigned[index] === null) assigned[index] = pools[kinds[index]].shift() ?? null;
    });

    if (issues.length > 0) throw invalid();

    const passengers: FlightPassenger[] = drafts.map((draft, index) => ({
        duffelId: assigned[index] as string,
        ...draft,
        infantPassengerId: null,
    }));

    const adults = passengers.filter((p) => p.passengerType === "adult");
    const infants = passengers.filter((p) => p.passengerType === "infant");
    infants.forEach((infant, index) => {
        adults[index].infantPassengerId = infant.duffelId;
    });

    return passengers;
};