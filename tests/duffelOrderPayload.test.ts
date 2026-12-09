import { buildDuffelOrderPayload, DuffelPayloadError } from "../utils/duffelOrderPayload.js";

const passenger = (overrides: any = {}) => ({
  duffelId: "pas_a1",
  passengerType: "adult",
  title: "mr",
  givenName: "Tony",
  familyName: "Stark",
  bornOn: "1980-07-24",
  gender: "m",
  email: "tony@example.com",
  phoneNumber: "+442080160508",
  infantPassengerId: null,
  identityDocument: {},
  ...overrides,
});

const booking = (overrides: any = {}, flightOverrides: any = {}): any => ({
  bookingReference: "BK-TEST123456",
  totalPrice: 250.5,
  flightData: {
    offerId: "off_1",
    price: { currency: "GBP", total: 250.5 },
    selectedServices: [],
    passengers: [passenger()],
    ...flightOverrides,
  },
  ...overrides,
});

const catchError = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
};

describe("buildDuffelOrderPayload", () => {
  it("builds an instant, balance-paid order with only the required fields", () => {
    const payload = buildDuffelOrderPayload(booking());

    expect(payload).toEqual({
      type: "instant",
      selected_offers: ["off_1"],
      payments: [{ type: "balance", currency: "GBP", amount: "250.50" }],
      passengers: [
        {
          id: "pas_a1",
          title: "mr",
          given_name: "Tony",
          family_name: "Stark",
          born_on: "1980-07-24",
          gender: "m",
          email: "tony@example.com",
          phone_number: "+442080160508",
        },
      ],
      metadata: { booking_reference: "BK-TEST123456" },
    });
  });

  it("formats the amount as a two-decimal string", () => {
    expect(buildDuffelOrderPayload(booking({ totalPrice: 300 })).payments[0].amount).toBe("300.00");
    expect(buildDuffelOrderPayload(booking({ totalPrice: 99.9 })).payments[0].amount).toBe("99.90");
  });

  it("pays in the offer currency, not the converted one", () => {
    const payload = buildDuffelOrderPayload(
      booking({ currencyConversion: { to: "NGN", convertedAmount: 500000 } }, { price: { currency: "gbp" } })
    );

    expect(payload.payments[0].currency).toBe("GBP");
    expect(payload.payments[0].amount).toBe("250.50");
  });

  it("includes services only when there are some, with quantity defaulting to 1", () => {
    expect(buildDuffelOrderPayload(booking()).services).toBeUndefined();

    const payload = buildDuffelOrderPayload(
      booking({}, { selectedServices: [{ id: "ase_1" }, { id: "ase_2", quantity: 2, designator: "12A", passengerId: "pas_a1" }, { quantity: 3 }] })
    );

    expect(payload.services).toEqual([
      { id: "ase_1", quantity: 1 },
      { id: "ase_2", quantity: 2 },
    ]);
  });

  it("links an infant to its adult", () => {
    const payload = buildDuffelOrderPayload(
      booking(
        {},
        {
          passengers: [
            passenger({ infantPassengerId: "pas_i1" }),
            passenger({ duffelId: "pas_i1", passengerType: "infant", givenName: "Morgan", infantPassengerId: null }),
          ],
        }
      )
    );

    expect(payload.passengers[0].infant_passenger_id).toBe("pas_i1");
    expect(payload.passengers[1].infant_passenger_id).toBeUndefined();
  });

  it("omits an empty identity document and sends a real one", () => {
    const withPassport = passenger({
      duffelId: "pas_a2",
      givenName: "Pepper",
      identityDocument: {
        documentType: "passport",
        uniqueIdentifier: "X1234567",
        issuingCountryCode: "NG",
        expiresOn: "2030-01-01",
      },
    });
    const payload = buildDuffelOrderPayload(booking({}, { passengers: [passenger(), withPassport] }));

    expect(payload.passengers[0].identity_documents).toBeUndefined();
    expect(payload.passengers[1].identity_documents).toEqual([
      { type: "passport", unique_identifier: "X1234567", issuing_country_code: "NG", expires_on: "2030-01-01" },
    ]);
  });

  it("leaves metadata out when there is no booking reference", () => {
    expect(buildDuffelOrderPayload(booking({ bookingReference: "" })).metadata).toBeUndefined();
  });

  it("throws a coded error when the booking can't make a valid order", () => {
    const code = (b: any) => catchError(() => buildDuffelOrderPayload(b)).code;

    expect(code(booking({ flightData: undefined }))).toBe("missing_flight_data_or_offer_id");
    expect(code(booking({}, { offerId: "" }))).toBe("missing_flight_data_or_offer_id");
    expect(code(booking({}, { passengers: [] }))).toBe("missing_passengers");
    expect(code(booking({}, { passengers: undefined }))).toBe("missing_passengers");
    expect(code(booking({}, { passengers: [passenger({ email: "" })] }))).toBe("invalid_passenger");
    expect(code(booking({}, { passengers: [passenger({ duffelId: undefined })] }))).toBe("invalid_passenger");
    expect(code(booking({ totalPrice: 0 }))).toBe("invalid_total");
    expect(code(booking({ totalPrice: NaN }))).toBe("invalid_total");
    expect(code(booking({}, { price: { currency: "" } }))).toBe("invalid_currency");
    expect(code(booking({}, { price: undefined }))).toBe("invalid_currency");
  });

  it("throws DuffelPayloadError instances", () => {
    expect(catchError(() => buildDuffelOrderPayload(booking({ totalPrice: -5 })))).toBeInstanceOf(DuffelPayloadError);
  });
});