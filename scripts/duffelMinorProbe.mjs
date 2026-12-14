// Probe: how does Duffel treat searches with no adult / unaccompanied minors?
// Usage: node scripts/duffelMinorProbe.mjs
// Optional env: ORIGIN, DEST, DAYS_AHEAD, ONLY (comma list of case numbers)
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
const ONLY = process.env.ONLY
  ? process.env.ONLY.split(",").map((n) => Number(n.trim()))
  : null;

const d = new Date();
d.setUTCDate(d.getUTCDate() + DAYS_AHEAD);
const DEPARTURE = d.toISOString().slice(0, 10);

const UC = "unaccompanied_child";

const CASES = [
  { name: "control: 1 adult", pax: [{ type: "adult" }] },
  { name: "control: 1 adult + child 9", pax: [{ type: "adult" }, { age: 9 }] },
  { name: "lone 17, age only", pax: [{ age: 17 }] },
  { name: "lone 17, age + unaccompanied_child", pax: [{ age: 17, fare_type: UC }] },
  { name: "lone 15, age only", pax: [{ age: 15 }] },
  { name: "lone 15, age + unaccompanied_child", pax: [{ age: 15, fare_type: UC }] },
  { name: "lone 12, age only", pax: [{ age: 12 }] },
  { name: "lone 12, age + unaccompanied_child", pax: [{ age: 12, fare_type: UC }] },
  { name: "lone 10, age only", pax: [{ age: 10 }] },
  { name: "lone 10, age + unaccompanied_child", pax: [{ age: 10, fare_type: UC }] },
  { name: "lone 5, age only", pax: [{ age: 5 }] },
  { name: "lone infant 0, age only", pax: [{ age: 0 }] },
  { name: "two teens 15 + 16, age only", pax: [{ age: 15 }, { age: 16 }] },
  { name: "two teens 15 + 16, with unaccompanied_child", pax: [{ age: 15, fare_type: UC }, { age: 16, fare_type: UC }] },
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
  const typeCombos = new Map();
  const cabins = new Set();
  let cheapest = null;

  for (const o of offers) {
    owners.add(o.owner?.name);
    const combo = (o.passengers || [])
      .map((p) => `${p.type ?? "null"}${p.age != null ? `(${p.age})` : ""}`)
      .join(",");
    typeCombos.set(combo, (typeCombos.get(combo) || 0) + 1);
    for (const s of o.slices || []) {
      for (const seg of s.segments || []) {
        for (const p of seg.passengers || []) {
          if (p.cabin_class) cabins.add(p.cabin_class);
        }
      }
    }
    const amt = Number(o.total_amount);
    if (!cheapest || amt < Number(cheapest.total_amount)) cheapest = o;
  }

  return {
    offerCount: offers.length,
    owners: [...owners],
    passengerTypeCombos: Object.fromEntries(typeCombos),
    cabins: [...cabins],
    cheapest: cheapest ? `${cheapest.total_amount} ${cheapest.total_currency} (${cheapest.owner?.name})` : null,
    identityDocsRequiredAny: offers.some((o) => o.passenger_identity_documents_required),
  };
}

async function runCase(n, c) {
  const body = {
    slices: [{ origin: ORIGIN, destination: DEST, departure_date: DEPARTURE }],
    passengers: c.pax,
    cabin_class: "economy",
  };

  const started = Date.now();
  try {
    const res = await duffel.offerRequests.create({
      ...body,
      return_offers: true,
      supplier_timeout: 20000,
    });
    const offers = res.data.offers || [];
    const out = {
      case: n,
      name: c.name,
      sent: c.pax,
      result: offers.length ? "OFFERS" : "NO_OFFERS",
      ms: Date.now() - started,
      offerRequestPassengers: (res.data.passengers || []).map((p) => ({
        id: p.id,
        type: p.type ?? null,
        age: p.age ?? null,
        fare_type: p.fare_type ?? null,
      })),
      ...summariseOffers(offers),
    };
    return out;
  } catch (err) {
    return {
      case: n,
      name: c.name,
      sent: c.pax,
      result: "REJECTED",
      ms: Date.now() - started,
      error: describeError(err),
    };
  }
}

(async () => {
  console.log(`Duffel minor probe  ${ORIGIN} -> ${DEST}  departing ${DEPARTURE}\n`);
  const results = [];

  for (let i = 0; i < CASES.length; i++) {
    const n = i + 1;
    if (ONLY && !ONLY.includes(n)) continue;
    const r = await runCase(n, CASES[i]);
    results.push(r);
    console.log(`--- #${n} ${r.name}`);
    console.log(JSON.stringify(r, null, 2));
    console.log();
  }

  console.log("=== SUMMARY ===");
  for (const r of results) {
    const extra =
      r.result === "REJECTED"
        ? `${r.error.status} ${r.error.code}: ${r.error.message}`
        : `${r.offerCount} offers`;
    console.log(`#${r.case} [${r.result}] ${r.name} -> ${extra}`);
  }
})();