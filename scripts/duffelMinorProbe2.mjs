// Probe 2: lower ages, adult + unaccompanied mix, and extra services on unaccompanied-minor offers.
// Usage: node scripts/duffelMinorProbe2.mjs
// Optional env: ORIGIN, DEST, DAYS_AHEAD, PART (A, B or C)
import { Duffel } from "@duffel/api";
import dotenv from "dotenv";

dotenv.config();

if (!process.env.DUFFEL_KEY) {
  console.error("DUFFEL_KEY is not set");
  process.exit(1);
}

const duffel = new Duffel({ token: process.env.DUFFEL_KEY });

const ORIGIN = process.env.ORIGIN || "LHR";
const DEST = process.env.DEST || "JFK";
const DAYS_AHEAD = Number(process.env.DAYS_AHEAD || 45);
const PART = (process.env.PART || "ABC").toUpperCase();

const d = new Date();
d.setUTCDate(d.getUTCDate() + DAYS_AHEAD);
const DEPARTURE = d.toISOString().slice(0, 10);

const UC = "unaccompanied_child";

const uc = (age) => ({ age, fare_type: UC });

const PART_A = [
  ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11].map((age) => ({
    name: `lone ${age}, age + unaccompanied_child`,
    pax: [uc(age)],
  })),
];

const PART_B = [
  { name: "adult + teen 15, teen age only (normal family)", pax: [{ type: "adult" }, { age: 15 }] },
  { name: "adult + teen 15, teen as unaccompanied_child", pax: [{ type: "adult" }, uc(15)] },
  { name: "adult + child 8, child as unaccompanied_child", pax: [{ type: "adult" }, uc(8)] },
  { name: "adult + infant 1 (normal)", pax: [{ type: "adult" }, { age: 1 }] },
  { name: "adult + infant 1 as unaccompanied_child", pax: [{ type: "adult" }, uc(1)] },
  { name: "adult + teen 15 UC + child 8 UC", pax: [{ type: "adult" }, uc(15), uc(8)] },
];

function describeError(err) {
  const first = err?.errors?.[0];
  if (first) {
    return {
      status: err.meta?.status ?? "?",
      code: first.code,
      type: first.type,
      message: first.message,
      title: first.title,
    };
  }
  return { status: "?", code: "NON_DUFFEL_ERROR", message: err?.message || String(err) };
}

function summariseOffers(offers) {
  const owners = new Set();
  const combos = new Map();
  let cheapest = null;

  for (const o of offers) {
    owners.add(o.owner?.name);
    const combo = (o.passengers || [])
      .map((p) => `${p.type ?? "null"}${p.age != null ? `(${p.age})` : ""}`)
      .join(",");
    combos.set(combo, (combos.get(combo) || 0) + 1);
    if (!cheapest || Number(o.total_amount) < Number(cheapest.total_amount)) cheapest = o;
  }

  return {
    offerCount: offers.length,
    owners: [...owners],
    passengerTypeCombos: Object.fromEntries(combos),
    cheapest: cheapest ? `${cheapest.total_amount} ${cheapest.total_currency} (${cheapest.owner?.name})` : null,
  };
}

async function search(pax) {
  return duffel.offerRequests.create({
    slices: [{ origin: ORIGIN, destination: DEST, departure_date: DEPARTURE }],
    passengers: pax,
    cabin_class: "economy",
    return_offers: true,
    supplier_timeout: 20000,
  });
}

async function runCase(label, c) {
  const started = Date.now();
  try {
    const res = await search(c.pax);
    const offers = res.data.offers || [];
    return {
      case: label,
      name: c.name,
      sent: c.pax,
      result: offers.length ? "OFFERS" : "NO_OFFERS",
      ms: Date.now() - started,
      offerRequestPassengers: (res.data.passengers || []).map((p) => ({
        type: p.type ?? null,
        age: p.age ?? null,
        fare_type: p.fare_type ?? null,
      })),
      ...summariseOffers(offers),
    };
  } catch (err) {
    return {
      case: label,
      name: c.name,
      sent: c.pax,
      result: "REJECTED",
      ms: Date.now() - started,
      error: describeError(err),
    };
  }
}

async function runList(prefix, list, results) {
  for (let i = 0; i < list.length; i++) {
    const label = `${prefix}${i + 1}`;
    const r = await runCase(label, list[i]);
    results.push(r);
    console.log(`--- ${label} ${r.name}`);
    console.log(JSON.stringify(r, null, 2));
    console.log();
  }
}

// Part C: look at extra services (baggage, seats, and anything minor-related) on unaccompanied-minor offers
async function runServicesProbe() {
  console.log("--- C: services on a lone 15-year-old (unaccompanied_child) offers");
  try {
    const res = await search([uc(15)]);
    const offers = res.data.offers || [];

    const byOwner = new Map();
    for (const o of offers) {
      const name = o.owner?.name;
      const cur = byOwner.get(name);
      if (!cur || Number(o.total_amount) < Number(cur.total_amount)) byOwner.set(name, o);
    }

    for (const [owner, offer] of byOwner) {
      try {
        const full = await duffel.offers.get(offer.id, { return_available_services: true });
        const services = full.data.available_services || [];
        const byType = {};
        for (const s of services) byType[s.type] = (byType[s.type] || 0) + 1;

        const minorRelated = services.filter((s) =>
          JSON.stringify(s).toLowerCase().match(/minor|unaccompanied|child|escort/)
        );

        console.log(
          JSON.stringify(
            {
              owner,
              offerId: offer.id,
              total: `${offer.total_amount} ${offer.total_currency}`,
              passengerTypes: (offer.passengers || []).map((p) => ({ type: p.type ?? null, age: p.age ?? null })),
              identityDocsRequired: offer.passenger_identity_documents_required,
              serviceCountByType: byType,
              minorRelatedServices: minorRelated.slice(0, 5),
              conditionsChangeBeforeDeparture: offer.conditions?.change_before_departure ?? null,
              conditionsRefundBeforeDeparture: offer.conditions?.refund_before_departure ?? null,
            },
            null,
            2
          )
        );
        console.log();
      } catch (err) {
        console.log(JSON.stringify({ owner, offerId: offer.id, error: describeError(err) }, null, 2));
        console.log();
      }
    }
  } catch (err) {
    console.log(JSON.stringify({ error: describeError(err) }, null, 2));
  }
}

(async () => {
  console.log(`Duffel minor probe 2  ${ORIGIN} -> ${DEST}  departing ${DEPARTURE}  parts=${PART}\n`);
  const results = [];

  if (PART.includes("A")) await runList("A", PART_A, results);
  if (PART.includes("B")) await runList("B", PART_B, results);
  if (PART.includes("C")) await runServicesProbe();

  console.log("\n=== SUMMARY ===");
  for (const r of results) {
    const extra =
      r.result === "REJECTED"
        ? `${r.error.status} ${r.error.code}: ${r.error.message}`
        : `${r.offerCount ?? 0} offers  ${JSON.stringify(r.passengerTypeCombos ?? {})}`;
    console.log(`${r.case} [${r.result}] ${r.name} -> ${extra}`);
  }
})();