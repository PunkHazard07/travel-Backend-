// The one place that decides whether a flight search's passenger counts and ages are acceptable, and turns
// them into the passenger list Duffel expects.
export const MAX_PASSENGERS = 9;

export const CHILD_MIN_AGE = 2;
export const CHILD_MAX_AGE = 17;
export const INFANT_MIN_AGE = 0;
export const INFANT_MAX_AGE = 1;

// A search with no adult is a search for young people travelling on their own. Duffel only accepts that when every
// one of them is marked `unaccompanied_child`, and we only allow it from this age: younger children need an adult.
export const LONE_TRAVELLER_MIN_AGE = 12;
export const UNACCOMPANIED_FARE_TYPE = "unaccompanied_child";

export class SearchPassengerError extends Error {
    readonly field: string;

    constructor(field: string, message: string) {
        super(message);
        this.name = "SearchPassengerError";
        this.field = field;
    }
}

export interface SearchPassengerInput {
    adults?: unknown;
    children?: unknown;
    infants?: unknown;
    childrenAges?: unknown;
    infantAges?: unknown;
}

export interface SearchPassengers {
    adults: number;
    children: number;
    infants: number;
    childrenAges: number[];
    infantAges: number[];
}

export type DuffelSearchPassenger =
    | { type: "adult" }
    | { age: number }
    | { age: number; fare_type: typeof UNACCOMPANIED_FARE_TYPE };

    const isBlank = (value: unknown): boolean => value === undefined || value === null || value === "";

const wholeNumber = (value: unknown): number => {
    if (typeof value === "number") return value;
    if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim());
    return NaN;
};

const parseCount = (field: string, value: unknown, fallback: number): number => {
    if (isBlank(value)) return fallback;
    const count = wholeNumber(value);
    if (!Number.isInteger(count) || count < 0) {
        throw new SearchPassengerError(field, `${field} must be a whole number of 0 or more`);
    }
    return count;
};

// Accepts a list ([5, 7] or ["5", "7"]) or a comma-separated string ("5,7").
const parseAges = (field: string, value: unknown): number[] => {
    if (isBlank(value)) return [];
    const items = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : null;
    if (!items) throw new SearchPassengerError(field, `${field} must be a list of ages`);
    return items.map((item) => {
        const age = wholeNumber(item);
        if (!Number.isInteger(age)) throw new SearchPassengerError(field, `${field} must only contain whole-number ages`);
        return age;
    });
};

const requireAges = (field: string, label: string, count: number, ages: number[], min: number, max: number) => {
    if (ages.length !== count) {
        throw new SearchPassengerError(
            field,
            `${field} must contain exactly ${count} age${count === 1 ? "" : "s"}, one per ${label} (got ${ages.length})`
        );
    }
    if (ages.some((age) => age < min || age > max)) {
        throw new SearchPassengerError(field, `Each ${label} age must be a whole number from ${min} to ${max}`);
    }
};

// Ages are the passenger's age on the departure date of the final flight (Duffel's rule).
export const parseSearchPassengers = (input: SearchPassengerInput): SearchPassengers => {
    const adults = parseCount("adults", input?.adults, 1);
    const children = parseCount("children", input?.children, 0);
    const infants = parseCount("infants", input?.infants, 0);
    const childrenAges = parseAges("childrenAges", input?.childrenAges);
    const infantAges = parseAges("infantAges", input?.infantAges);

    if (adults + children + infants < 1) {
        throw new SearchPassengerError("adults", "At least one passenger is required");
    }
    requireAges("childrenAges", "child", children, childrenAges, CHILD_MIN_AGE, CHILD_MAX_AGE);
    requireAges("infantAges", "infant", infants, infantAges, INFANT_MIN_AGE, INFANT_MAX_AGE);

    if (infants > adults) {
        throw new SearchPassengerError("infants", "Each infant must travel with a different adult (infants can't outnumber adults)");
    }
    // No adult at all: only allowed for young people old enough to travel on their own.
    if (adults === 0 && childrenAges.some((age) => age < LONE_TRAVELLER_MIN_AGE)) {
        throw new SearchPassengerError(
            "childrenAges",
            `A child under ${LONE_TRAVELLER_MIN_AGE} can't travel without an adult. Add an adult, or search for travellers aged ${LONE_TRAVELLER_MIN_AGE} to ${CHILD_MAX_AGE}`
        );
    }
    if (adults + children + infants > MAX_PASSENGERS) {
        throw new SearchPassengerError("adults", `A search can have at most ${MAX_PASSENGERS} passengers`);
    }

    return { adults, children, infants, childrenAges, infantAges };
};

// Duffel takes either a type or an age for each passenger, never both: adults by type, everyone else by age.
// With no adult in the search Duffel refuses it (422) unless each young traveller is marked `unaccompanied_child`,
// so that marker is added in that case and only in that case (with an adult, it would shrink the offers for nothing).
export const toDuffelSearchPassengers = (passengers: SearchPassengers): DuffelSearchPassenger[] => {
    const travellingAlone = passengers.adults === 0;
    return [
        ...Array.from({ length: passengers.adults }, (): DuffelSearchPassenger => ({ type: "adult" })),
        ...passengers.childrenAges.map(
            (age): DuffelSearchPassenger => (travellingAlone ? { age, fare_type: UNACCOMPANIED_FARE_TYPE } : { age })
        ),
        ...passengers.infantAges.map((age): DuffelSearchPassenger => ({ age })),
    ];
};