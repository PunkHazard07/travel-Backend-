// Cabin classes accepted by Duffel's `cabin_class` (offer request) and returned on
// each offer's segment passengers.
export const DUFFEL_CABIN_CLASSES = ["first", "business", "premium_economy", "economy"] as const;

export type DuffelCabinClass = (typeof DUFFEL_CABIN_CLASSES)[number];

// What we search for when the caller sends no cabin at all (the behaviour before this fix).
export const DEFAULT_CABIN_CLASS: DuffelCabinClass = "economy";

export class CabinClassError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "CabinClassError";
    }
}

// Accepts any casing and "-" / space separators ("PREMIUM_ECONOMY", "Premium Economy",
// "premium-economy", "PREMIUMECONOMY"). Returns undefined when the text is not one of
// the four Duffel cabin classes.
export const normalizeCabinClass = (input: unknown): DuffelCabinClass | undefined => {
    if (typeof input !== "string") return undefined;
    const key = input.trim().toLowerCase().replace(/[\s-]+/g, "_");
    if ((DUFFEL_CABIN_CLASSES as readonly string[]).includes(key)) return key as DuffelCabinClass;
    if (key === "premiumeconomy") return "premium_economy";
    return undefined;
};

export const parseCabinClass = (input: unknown): DuffelCabinClass => {
    if (input === undefined || input === null) return DEFAULT_CABIN_CLASS;
    if (typeof input === "string" && input.trim() === "") return DEFAULT_CABIN_CLASS;

    const cabin = normalizeCabinClass(input);
    if (!cabin) {
        throw new CabinClassError(
            `travelClass must be one of: ${DUFFEL_CABIN_CLASSES.join(", ")} (got ${JSON.stringify(input)})`
        );
    }
    return cabin;
};