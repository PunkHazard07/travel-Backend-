import type { FlightPassenger, IdentityDocument, Guardian, PassengerKind, AgeCategory } from "../Model/booking.js";
import { BookingError } from "./bookingError.js";
import { INFANT_MAX_AGE, LONE_TRAVELLER_MIN_AGE, MAX_PASSENGERS, UNACCOMPANIED_FARE_TYPE, } from "./flightSearchPassengers.js";

export interface PassengerIssue {
    index: number;
    field: string;
    message: string;
}

const ADULT_MIN_AGE = 18;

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

interface OfferSlot {
    id: string;
    kind: PassengerKind;
    age: number | null;
    fareType: string | null;
}

interface Parsed {
    givenName: string;
    familyName: string;
    title: string;
    gender: "m" | "f";
    bornOn: string;
    age: number | null;
    email: string;
    phoneNumber: string;
    identityDocument?: IdentityDocument;
    guardian?: Guardian;
}

export const ageCategoryOf = (age: number): AgeCategory =>
    age <= INFANT_MAX_AGE ? "infant" : age < LONE_TRAVELLER_MIN_AGE ? "child" : age < ADULT_MIN_AGE ? "teenager" : "adult";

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

// Duffel's offer lists one slot per traveller with an id, a type and the age the offer was priced for.
// `type` and `age` can each be null, so fall back to the other one.
const slotsFromOffer = (offer: any): OfferSlot[] => {
    if (!Array.isArray(offer?.passengers) || offer.passengers.length === 0) {
        throw new BookingError(502, "PROVIDER_BAD_RESPONSE", "The flight offer has no passenger data.");
    }
    return offer.passengers.map((slot: any): OfferSlot => {
        const age = Number.isInteger(slot?.age) ? (slot.age as number) : null;
        const kind = toKind(slot?.type) ?? (age === null ? null : age < 2 ? "infant" : age < 12 ? "child" : "adult");
        if (!kind || typeof slot?.id !== "string" || !slot.id) {
            throw new BookingError(502, "PROVIDER_BAD_RESPONSE", "The flight offer has unusable passenger data.");
        }
        const fareType = typeof slot?.fare_type === "string" && slot.fare_type ? (slot.fare_type as string) : null;
        return { id: slot.id, kind, age, fareType };
    });
};

// Duffel measures a child's age on the departure date of the FINAL slice. A passport has to cover the whole trip.
const travelDates = (offer: any, now: Date): { finalDeparture: YMD; tripEnd: YMD } => {
    const dateOf = (value: unknown): YMD | null => (typeof value === "string" ? parseYMD(value.slice(0, 10)) : null);
    const slices: any[] = Array.isArray(offer?.slices) ? offer.slices : [];

    const all: YMD[] = [];
    for (const slice of slices) {
        for (const segment of Array.isArray(slice?.segments) ? slice.segments : []) {
            const date = dateOf(segment?.departing_at);
            if (date) all.push(date);
        }
    }
    all.sort(compareYMD);

    const today = parseYMD(now.toISOString().slice(0, 10)) as YMD;
    const tripEnd = all.length > 0 ? all[all.length - 1] : today;
    const finalDeparture = dateOf(slices[slices.length - 1]?.segments?.[0]?.departing_at) ?? tripEnd;
    return { finalDeparture, tripEnd };
};

const describeSlot = (slot: OfferSlot) => ({ type: slot.kind, age: slot.age });

// Turns the client's traveller list into the passengers Duffel expects. Each traveller is matched to a
// passenger slot on the offer by age (the offer was priced for specific ages), and the slot gives the Duffel id
// and passenger type. Throws a BookingError (400) listing every problem found, or 502 if the offer is unusable.
export const validateAndAssignPassengers = (input: unknown, offer: any, now: Date = new Date()): FlightPassenger[] => {
    if (!Array.isArray(input) || input.length === 0 || input.length > MAX_PASSENGERS) {
        throw new BookingError(400, "INVALID_PASSENGERS", `Passengers must be a list of 1 to ${MAX_PASSENGERS} people`);
    }

    const issues: PassengerIssue[] = [];
    const add = (index: number, field: string, message: string) => {
        issues.push({ index, field, message });
    };
    const invalid = () => new BookingError(400, "INVALID_PASSENGERS", "Some passenger details are missing or invalid.", { issues });
    
    const slots = slotsFromOffer(offer);
    if (slots.length !== input.length) {
        throw new BookingError(
            400,
            "PASSENGER_COUNT_MISMATCH",
            "The number of passengers doesn't match this flight offer.",
            { expected: slots.length, received: input.length }
        );
    }
    // A slot typed "adult" with an age under 18 is a teenager the airline prices as an adult; only 18+ can take an infant.
    const grownUpSlots = slots.filter((s) => s.kind === "adult" && (s.age === null || s.age >= ADULT_MIN_AGE));
    if (slots.filter((s) => s.kind === "infant").length > grownUpSlots.length) {
        throw new BookingError(400, "INFANTS_EXCEED_ADULTS", "Each infant must travel with a different adult.");
    }

    const { finalDeparture, tripEnd } = travelDates(offer, now);
    const today = parseYMD(now.toISOString().slice(0, 10)) as YMD;
    const documentRequired = offer?.passenger_identity_documents_required === true;

    //pass 1: each traveller's own details
    const parsed: Parsed[] = input.map((p: any, index: number): Parsed => {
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
        const gender = genderRaw === "m" || genderRaw === "male" ? "m" : genderRaw === "f" || genderRaw === "female" ? "f" : "";
        if (!gender) add(index, "gender", "gender must be male or female (m or f)");

        const bornOn = firstOf(p, "dateOfBirth", "bornOn", "born_on");
        const born = parseYMD(bornOn);
        let age: number | null = null;
        if (!born) {
            add(index, "dateOfBirth", "date of birth must be a real date in YYYY-MM-DD format");
        } else if (compareYMD(born, today) > 0) {
            add(index, "dateOfBirth", "date of birth can't be in the future");
        } else {
            age = ageOn(born, finalDeparture);
        }

        const email = firstOf(p, "email").toLowerCase();
        const phoneRaw = firstOf(p, "phoneNumber", "phone_number", "phone");
        const phoneNumber = phoneRaw.replace(/[\s\-().]/g, "");
        if (email && (!EMAIL_PATTERN.test(email) || email.length > 254)) {
            add(index, "email", "email address isn't valid");
        }
        if (phoneRaw && !PHONE_PATTERN.test(phoneNumber)) {
            add(index, "phoneNumber", "phone number must be in international format (e.g. +2348012345678)");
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
            } else if (compareYMD(expires, tripEnd) < 0) {
                add(index, "identityDocument.expiresOn", "passport expires before the end of the trip");
                documentOk = false;
            }
            if (documentOk) {
                identityDocument = { documentType: "passport", uniqueIdentifier: number, issuingCountryCode: country, expiresOn };
            }
        }

        // (pass 3 decides whether it is required or not allowed).
        let guardian: Guardian | undefined;
        const guardianInput = p?.guardian;
        if (guardianInput !== undefined && guardianInput !== null) {
            if (typeof guardianInput !== "object" || Array.isArray(guardianInput)) {
                add(index, "guardian", "guardian must be an object with firstName, lastName, email and phoneNumber");
            } else {
                const guardianGiven = firstOf(guardianInput, "firstName", "givenName", "first_name");
                const guardianFamily = firstOf(guardianInput, "lastName", "familyName", "last_name");
                const guardianEmail = firstOf(guardianInput, "email").toLowerCase();
                const guardianPhone = firstOf(guardianInput, "phoneNumber", "phone_number", "phone").replace(/[\s\-().]/g, "");
                let guardianOk = true;
                if (!guardianGiven || !NAME_PATTERN.test(guardianGiven) || guardianGiven.length > 100) {
                    add(index, "guardian.firstName", "guardian first name is required and may only contain letters, spaces, apostrophes and hyphens");
                    guardianOk = false;
                }
                if (!guardianFamily || !NAME_PATTERN.test(guardianFamily) || guardianFamily.length > 100) {
                    add(index, "guardian.lastName", "guardian last name is required and may only contain letters, spaces, apostrophes and hyphens");
                    guardianOk = false;
                }
                if (!guardianEmail || !EMAIL_PATTERN.test(guardianEmail) || guardianEmail.length > 254) {
                    add(index, "guardian.email", "guardian email address is required and must be valid");
                    guardianOk = false;
                }
                if (!PHONE_PATTERN.test(guardianPhone)) {
                    add(index, "guardian.phoneNumber", "guardian phone number is required, in international format (e.g. +2348012345678)");
                    guardianOk = false;
                }
                if (guardianOk) {
                    guardian = {
                        givenName: guardianGiven,
                        familyName: guardianFamily,
                        email: guardianEmail,
                        phoneNumber: guardianPhone,
                    };
                }
            }
        }

        return {
            givenName,
            familyName,
            title,
            gender: gender as "m" | "f",
            bornOn,
            age,
            email,
            phoneNumber,
            ...(identityDocument ? { identityDocument } : {}),
            ...(guardian ? { guardian } : {}),
        };
    });
    
    const seenPeople = new Map<string, number>();
    parsed.forEach((p, index) => {
        if (!p.givenName || !p.familyName || !p.bornOn) return;
        const key = `${p.givenName} ${p.familyName} ${p.bornOn}`.toLowerCase().replace(/\s+/g, " ");
        if (seenPeople.has(key)) {
            add(index, "firstName", "this passenger appears twice (same name and date of birth)");
        } else {
            seenPeople.set(key, index);
        }
    });

    if (issues.length > 0) throw invalid();

    // Pass 2: match travellers to offer slots by age. A slot with an age needs exactly that age on the final
    // flight date; a slot without one is a plain adult and needs someone aged 18 or over.
    const fits = (slot: OfferSlot, age: number) => (slot.age !== null ? slot.age === age : age >= ADULT_MIN_AGE);
    const free = [...slots];
    const matched: (OfferSlot | null)[] = new Array(input.length).fill(null);

    input.forEach((p: any, index: number) => {
        const sent = str(p?.id);
        if (!sent) return;
        const position = free.findIndex((slot) => slot.id === sent);
        if (position === -1) {
            add(index, "id", "id isn't an available passenger on this offer");
        } else if (!fits(free[position], parsed[index].age as number)) {
            add(index, "id", "id belongs to a passenger of a different age on this offer");
        } else {
            matched[index] = free[position];
            free.splice(position, 1);
        }
    });
    if (issues.length > 0) throw invalid();

    const take = (predicate: (slot: OfferSlot) => boolean): OfferSlot | null => {
        const position = free.findIndex(predicate);
        return position === -1 ? null : free.splice(position, 1)[0];
    };
    input.forEach((_p: unknown, index: number) => {
        if (matched[index]) return;
        const age = parsed[index].age as number;
        matched[index] = take((slot) => slot.age === age) ?? take((slot) => slot.age === null && age >= ADULT_MIN_AGE);
    });

    if (matched.some((slot) => slot === null)) {
        throw new BookingError(
            400,
            "PASSENGER_AGE_MISMATCH",
            "The passengers' ages on the final flight date don't match the ages this offer was priced for.",
            { expected: slots.map(describeSlot), received: parsed.map((p) => p.age), finalFlightDate: finalDeparture }
        );
    }

    const kinds = matched.map((slot) => (slot as OfferSlot).kind);
    const ids = matched.map((slot) => (slot as OfferSlot).id);
    const grownUp = parsed.map((p) => (p.age as number) >= ADULT_MIN_AGE);

    // Nobody on the booking is 18 or over: everyone is travelling on their own, which is only for 12 to 17.
    if (!grownUp.some(Boolean)) {
        parsed.forEach((p, index) => {
            if (kinds[index] === "infant" || (p.age as number) < LONE_TRAVELLER_MIN_AGE) {
                add(
                    index,
                    "dateOfBirth",
                    `without an adult on the booking, every passenger must be aged ${LONE_TRAVELLER_MIN_AGE} to 17 on the final flight date`
                );
            }
        });
        if (issues.length > 0) throw invalid();
    }
    
     // The offer must have been priced the same way our search prices it: with no adult on the booking, the
    // search marks every traveller `unaccompanied_child` (toDuffelSearchPassengers); with an adult it never does.
    // Only a fare type Duffel actually reports on the offer can contradict that. A slot with no fare type is
    // accepted, because nothing on it says it was priced differently.
    const travellingWithoutAdult = !grownUp.some(Boolean);
    const slotFares = matched.map((slot) => (slot as OfferSlot).fareType);
    const fareMismatch = travellingWithoutAdult
        ? slotFares.some((fare) => fare !== null && fare !== UNACCOMPANIED_FARE_TYPE)
        : slotFares.some((fare) => fare === UNACCOMPANIED_FARE_TYPE);
    if (fareMismatch) {
        throw new BookingError(
            400,
            "LONE_TRAVELLER_FARE_MISMATCH",
            travellingWithoutAdult
                ? `Everyone on this booking is travelling without an adult, but the offer wasn't priced as ${UNACCOMPANIED_FARE_TYPE}. Search again with the same passengers.`
                : `This offer was priced as ${UNACCOMPANIED_FARE_TYPE}, but an adult is on the booking. Search again with the same passengers.`,
            { fareTypes: slotFares }
        );
    }

    // Pass 3: who travels with whom, by Duffel passenger id (never by position in the list). A minor
    // names its adult with `accompanyingAdultId`, and that adult must send the same id as its own `id`, so there
    // is never any guessing which adult is meant. "Adult" here means aged 18 or over, whatever the airline's label.
    // Nobody has to name one: a young person travelling alone has no accompanying adult.
    const links: (string | null)[] = new Array(input.length).fill(null);
    const infantOf = new Map<string, number>();

    input.forEach((p: any, index: number) => {
        const named = str(p?.accompanyingAdultId);
        if (!named) return;
        if (grownUp[index]) {
            add(index, "accompanyingAdultId", "only children, teenagers and infants have an accompanying adult");
            return;
        }
        const isThatAdult = (_kind: PassengerKind, j: number) => grownUp[j] && ids[j] === named && str(input[j]?.id) === named;
        if (!kinds.some(isThatAdult)) {
            add(
                index,
                "accompanyingAdultId",
                "must be the id of an adult on this booking, and that adult must send the same id as their own id"
            );
            return;
        }
        if (kinds[index] === "infant") {
            if (infantOf.has(named)) {
                add(index, "accompanyingAdultId", "that adult already has an infant");
                return;
            }
            infantOf.set(named, index);
        }
        links[index] = named;
    });

     // An infant that names no adult. With more than one adult on the booking nothing says which one carries
    // the infant, so the client has to say (no guessing). With exactly one adult there is only one possible
    // adult, so that is the link.
    const adultIndexes = grownUp.map((isAdult, j) => (isAdult ? j : -1)).filter((j) => j !== -1);
        kinds.forEach((kind, index) => {
            if (kind !== "infant" || str(input[index]?.accompanyingAdultId)) return;
                if (adultIndexes.length > 1) {
                    add(
                    index,
                    "accompanyingAdultId",
                    "required when more than one adult is travelling: send the id of the adult who carries this infant (that adult must also send it as their own id)"
                );
            return;
        }
    const only = adultIndexes[0];
        if (only === undefined || infantOf.has(ids[only])) {
            add(index, "accompanyingAdultId", "no adult is available to travel with this infant");
            return;
        }
        infantOf.set(ids[only], index);
        links[index] = ids[only];
    });

    // Adults need their own contact details; anyone under 18 may share the lead adult's. With no adult on the booking,
    // a young traveller must give someone else's contact (a parent or guardian), because Duffel needs both.
    const lead = parsed.find((p, index) => grownUp[index] && p.email && p.phoneNumber);
    parsed.forEach((p, index) => {
        if (grownUp[index]) {
            if (!p.email) add(index, "email", "a valid email address is required");
            if (!p.phoneNumber) add(index, "phoneNumber", "a phone number in international format is required");
            if (p.guardian) {
                add(index, "guardian", "guardian details are only for a passenger travelling without an adult on the booking");
            }
            return;
        }

        if (!travellingWithoutAdult) {
            if (p.guardian) {
                add(index, "guardian", "guardian details are only for a passenger travelling without an adult on the booking");
            }
            if (!p.email && lead) p.email = lead.email;
            if (!p.phoneNumber && lead) p.phoneNumber = lead.phoneNumber;
            if (!p.email) add(index, "email", "a valid email address is required");
            if (!p.phoneNumber) add(index, "phoneNumber", "a phone number in international format is required");
            return;
        }

        if (!p.guardian) {
            // A guardian that was sent but invalid has already been reported in pass 1.
            if (!input[index]?.guardian) {
                add(
                    index,
                    "guardian",
                    "a parent or guardian's first name, last name, email and phone number are required for a passenger travelling without an adult"
                );
            }
            return;
        }
        if (!p.email) p.email = p.guardian.email;
        if (!p.phoneNumber) p.phoneNumber = p.guardian.phoneNumber;
    });
    if (issues.length > 0) throw invalid();

    return parsed.map((p, index): FlightPassenger => ({
        duffelId: ids[index],
        passengerType: kinds[index],
        ageCategory: ageCategoryOf(p.age as number),
        title: p.title,
        givenName: p.givenName,
        familyName: p.familyName,
        bornOn: p.bornOn,
        gender: p.gender,
        email: p.email,
        phoneNumber: p.phoneNumber,
        ...(p.identityDocument ? { identityDocument: p.identityDocument } : {}),
        accompanyingAdultId: links[index],
        ...(p.guardian ? { guardian: p.guardian } : {}),
    }));
};