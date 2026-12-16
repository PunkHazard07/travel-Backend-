// Probe 3: does Duffel (test mode, Duffel Airways) reject two passengers with the same name on create order?
// Usage: node scripts/duffelDuplicateNameProbe.mjs
// Needs DUFFEL_KEY in .env and it MUST be a test token (duffel_test_...). Live tokens are refused.
// Optional env: ORIGIN, DEST, DAYS_AHEAD, ONLY (comma list of case ids, e.g. ONLY=A,B)
import { Duffel } from "@duffel/api";
import dotenv from "dotenv";

dotenv.config();

const key = process.env.DUFFEL_KEY;
if (!key) {
  console.error("DUFFEL_KEY is not set");
  process.exit(1);
}
if (!key.startsWith("duffel_test_")) {
  console.error("Refusing to run: DUFFEL_KEY is not a test token (duffel_test_...). This script creates orders.");
  process.exit(1);
}

const duffel = new Duffel({ token: key });

const ORIGIN = process.env.ORIGIN || "LHR";
const DEST = process.env.DEST || "JFK";
const DAYS_AHEAD = Number(process.env.DAYS_AHEAD || 45);
const ONLY = (process.env.ONLY || "")
  .toUpperCase()
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const dep = new Date();
dep.setUTCDate(dep.getUTCDate() + DAYS_AHEAD);
const DEPARTURE = dep.toISOString().slice(0, 10);

const infantDob = (() => {
  const d = new Date(dep);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  d.setUTCDate(d.getUTCDate() - 60);
  return d.toISOString().slice(0, 10);
})();

const adult = (given, family, born = "1990-05-15", extra = {}) => ({
  kind: "adult",
  given,
  family,
  born,
  title: "mr",
  gender: "m",
  ...extra,
});
const infant = (given, family, born = infantDob) => ({ kind: "infant", given, family, born, title: "mr", gender: "m" });

// appRule = what scripts/utils/flightPassengers.ts does today (rejects same given + family + date of birth)
const CASES = [
  { id: "A", name: "same given + family + date of birth", appRule: "blocked",
    pax: [adult("Tunde", "Bello"), adult("Tunde", "Bello")] },
  { id: "B", name: "same given + family, different date of birth", appRule: "allowed",
    pax: [adult("Tunde", "Bello", "1990-05-15"), adult("Tunde", "Bello", "1991-06-20")] },
  { id: "C", name: "same name, only case/extra spaces differ, same date of birth", appRule: "blocked",
    pax: [adult("Tunde", "Bello"), adult("tunde", "  BELLO ")] },
  { id: "D", name: "twins: same family + date of birth, different given names", appRule: "allowed",
    pax: [adult("Tunde", "Bello"), adult("Kehinde", "Bello")] },
  { id: "E", name: "same given name, different family names", appRule: "allowed",
    pax: [adult("Tunde", "Bello"), adult("Tunde", "Okoro", "1985-02-10")] },
  { id: "F", name: "control: two different people", appRule: "allowed",
    pax: [adult("Tunde", "Bello"), adult("Amaka", "Okoro", "1985-02-10")] },
  { id: "G", name: "adult + infant with the same name, different date of birth", appRule: "allowed",
    pax: [adult("Tunde", "Bello"), infant("Tunde", "Bello")] },
];

function describeError(err) {
  const first = err?.errors?.[0];
  if (first) {
    return { status: err.meta?.status ?? "?", type: first.type, code: first.code, title: first.title, message: first.message };
  }
  return { status: "?", code: "NON_DUFFEL_ERROR", message: err?.message || String(err) };
}

async function runCase(c) {
  const adults = c.pax.filter((p) => p.kind === "adult");
  const infants = c.pax.filter((p) => p.kind === "infant");
  const requestPassengers = [...adults.map(() => ({ type: "adult" })), ...infants.map(() => ({ age: 1 }))];

  const base = { case: c.id, name: c.name, appRule: c.appRule, sent: c.pax };

  let offerRequest;
  try {
    offerRequest = await duffel.offerRequests.create({
      slices: [{ origin: ORIGIN, destination: DEST, departure_date: DEPARTURE }],
      passengers: requestPassengers,
      cabin_class: "economy",
      return_offers: true,
      supplier_timeout: 20000,
    });
  } catch (err) {
    return { ...base, result: "SEARCH_FAILED", error: describeError(err) };
  }

  const offers = (offerRequest.data.offers || []).filter((o) => o.owner?.iata_code === "ZZ");
  if (!offers.length) return { ...base, result: "NO_DUFFEL_AIRWAYS_OFFER" };

  const offer = offers.reduce((a, b) => (Number(b.total_amount) < Number(a.total_amount) ? b : a));
  const adultIds = offer.passengers.filter((p) => p.type === "adult").map((p) => p.id);
  const infantIds = offer.passengers.filter((p) => p.type === "infant_without_seat").map((p) => p.id);

  if (adultIds.length !== adults.length || infantIds.length !== infants.length) {
    return {
      ...base,
      result: "OFFER_PASSENGERS_UNEXPECTED",
      offerPassengers: offer.passengers.map((p) => ({ id: p.id, type: p.type ?? null, age: p.age ?? null })),
    };
  }

  const orderPassengers = [];
  adults.forEach((p, i) => {
    orderPassengers.push({
      id: adultIds[i],
      title: p.title,
      gender: p.gender,
      given_name: p.given,
      family_name: p.family,
      born_on: p.born,
      email: "probe@example.com",
      phone_number: "+442080160508",
      ...(i === 0 && infantIds[0] ? { infant_passenger_id: infantIds[0] } : {}),
    });
  });
  infants.forEach((p, i) => {
    orderPassengers.push({
      id: infantIds[i],
      title: p.title,
      gender: p.gender,
      given_name: p.given,
      family_name: p.family,
      born_on: p.born,
      email: "probe@example.com",
      phone_number: "+442080160508",
    });
  });

  try {
    const order = await duffel.orders.create({
      type: "instant",
      selected_offers: [offer.id],
      passengers: orderPassengers,
      payments: [{ type: "balance", currency: offer.total_currency, amount: offer.total_amount }],
    });
    return {
      ...base,
      result: "ACCEPTED",
      orderId: order.data.id,
      bookingReference: order.data.booking_reference,
      identityDocsRequired: offer.passenger_identity_documents_required,
    };
  } catch (err) {
    const error = describeError(err);
    return {
      ...base,
      result: error.code === "duplicate_passenger_names" ? "REJECTED_DUPLICATE_NAMES" : "REJECTED_OTHER",
      error,
      identityDocsRequired: offer.passenger_identity_documents_required,
    };
  }
}

(async () => {
  console.log(`Duffel duplicate-name probe  ${ORIGIN} -> ${DEST}  departing ${DEPARTURE}  (test mode)\n`);
  const results = [];
  for (const c of CASES) {
    if (ONLY.length && !ONLY.includes(c.id)) continue;
    const r = await runCase(c);
    results.push(r);
    console.log(`--- ${r.case} ${r.name}`);
    console.log(JSON.stringify(r, null, 2));
    console.log();
  }

  console.log("\n=== SUMMARY ===");
  for (const r of results) {
    const detail = r.error ? `${r.error.status} ${r.error.type ?? ""} ${r.error.code}: ${r.error.message}` : r.orderId ?? "";
    console.log(`${r.case} [our rule: ${r.appRule}] [Duffel: ${r.result}] ${r.name} ${detail}`);
  }
})();