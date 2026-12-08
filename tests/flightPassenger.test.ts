import { validateAndAssignPassengers } from "../utils/flightPassengers.js";
import { BookingError } from "../utils/bookingError.js";

const NOW = new Date("2026-12-07T00:00:00Z");

const offer = (overrides: any = {}) => ({
  id: "off_1",
  passenger_identity_documents_required: false,
  passengers: [
    { id: "pas_a1", type: "adult" },
    { id: "pas_a2", type: "adult" },
  ],
  slices: [
    { segments: [{ departing_at: "2027-03-10T09:30:00" }] },
    { segments: [{ departing_at: "2027-03-17T18:00:00" }] },
  ],
  ...overrides,
});

const adult = (overrides: any = {}) => ({
  type: "adult",
  title: "mr",
  firstName: "Tony",
  lastName: "Stark",
  dateOfBirth: "1980-07-24",
  gender: "male",
  email: "Tony@Example.com",
  phoneNumber: "+44 20 8016 0508",
  ...overrides,
});

const second = (overrides: any = {}) =>
  adult({ title: "mrs", firstName: "Pepper", lastName: "Potts", dateOfBirth: "1983-11-02", gender: "f", ...overrides });

const catchError = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
};

const issuesOf = (error: any) => error.details.issues as { index: number; field: string; message: string }[];

describe("validateAndAssignPassengers", () => {
  it("assigns offer passenger ids in order and normalises the details", () => {
    const result = validateAndAssignPassengers([adult(), second()], offer(), NOW);

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({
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
    });
    expect(result[1].duffelId).toBe("pas_a2");
    expect(result[1].gender).toBe("f");
  });

  it("honours a client id that is a free slot of the right type", () => {
    const result = validateAndAssignPassengers([adult(), second({ id: "pas_a1" })], offer(), NOW);

    expect(result[1].duffelId).toBe("pas_a1");
    expect(result[0].duffelId).toBe("pas_a2");
  });

  it("rejects a client id that is not on the offer", () => {
    const error = catchError(() => validateAndAssignPassengers([adult({ id: "pas_other" }), second()], offer(), NOW));

    expect(error).toBeInstanceOf(BookingError);
    expect(error.statusCode).toBe(400);
    expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 0, field: "id" })]);
  });

  it("rejects the same client id used twice", () => {
    const error = catchError(() =>
      validateAndAssignPassengers([adult({ id: "pas_a1" }), second({ id: "pas_a1" })], offer(), NOW)
    );

    expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 1, field: "id" })]);
  });

  it("rejects when the passenger counts don't match the offer", () => {
    const error = catchError(() => validateAndAssignPassengers([adult()], offer(), NOW));

    expect(error.statusCode).toBe(400);
    expect(error.code).toBe("PASSENGER_COUNT_MISMATCH");
    expect(error.details.expected.adult).toBe(2);
    expect(error.details.received.adult).toBe(1);
  });

  it("rejects an unknown passenger type", () => {
    const error = catchError(() => validateAndAssignPassengers([adult({ type: "senior" }), second()], offer(), NOW));

    expect(error.code).toBe("INVALID_PASSENGERS");
    expect(issuesOf(error)[0]).toMatchObject({ index: 0, field: "type" });
  });

  it("rejects input that is not a list of 1 to 9 passengers", () => {
    expect(catchError(() => validateAndAssignPassengers("nope", offer(), NOW)).code).toBe("INVALID_PASSENGERS");
    expect(catchError(() => validateAndAssignPassengers([], offer(), NOW)).code).toBe("INVALID_PASSENGERS");
    expect(catchError(() => validateAndAssignPassengers(new Array(10).fill(adult()), offer(), NOW)).code).toBe(
      "INVALID_PASSENGERS"
    );
  });

  it("links an infant to the first adult and reuses the lead's contact details", () => {
    const infantOffer = offer({
      passengers: [
        { id: "pas_a1", type: "adult" },
        { id: "pas_i1", type: "infant_without_seat" },
      ],
    });
    const infant = {
      type: "infant",
      title: "miss",
      firstName: "Morgan",
      lastName: "Stark",
      dateOfBirth: "2026-06-01",
      gender: "f",
    };

    const result = validateAndAssignPassengers([adult(), infant], infantOffer, NOW);

    expect(result[0].infantPassengerId).toBe("pas_i1");
    expect(result[1].duffelId).toBe("pas_i1");
    expect(result[1].passengerType).toBe("infant");
    expect(result[1].email).toBe("tony@example.com");
    expect(result[1].phoneNumber).toBe("+442080160508");
  });

  it("rejects more infants than adults", () => {
    const infantOffer = offer({
      passengers: [
        { id: "pas_a1", type: "adult" },
        { id: "pas_i1", type: "infant_without_seat" },
        { id: "pas_i2", type: "infant_without_seat" },
      ],
    });
    const infant = (firstName: string) => ({
      type: "infant",
      title: "mr",
      firstName,
      lastName: "Stark",
      dateOfBirth: "2026-06-01",
      gender: "m",
    });

    const error = catchError(() =>
      validateAndAssignPassengers([adult(), infant("Ben"), infant("Sam")], infantOffer, NOW)
    );

    expect(error.code).toBe("INFANTS_EXCEED_ADULTS");
  });

  it("rejects two passengers with the same name", () => {
    const error = catchError(() =>
      validateAndAssignPassengers([adult(), second({ firstName: "tony", lastName: "STARK" })], offer(), NOW)
    );

    expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 1, field: "firstName" })]);
  });

  it("reports every problem at once, with the passenger index", () => {
    const error = catchError(() =>
      validateAndAssignPassengers(
        [adult({ phoneNumber: "08012345678", email: "not-an-email", dateOfBirth: "2999-01-01", title: "sir" }), second()],
        offer(),
        NOW
      )
    );

    const fields = issuesOf(error).map((issue) => `${issue.index}:${issue.field}`);
    expect(fields).toEqual(expect.arrayContaining(["0:phoneNumber", "0:email", "0:dateOfBirth", "0:title"]));
    expect(fields.some((f) => f.startsWith("1:"))).toBe(false);
  });

  it("rejects an impossible birth date", () => {
    const error = catchError(() => validateAndAssignPassengers([adult({ dateOfBirth: "1990-02-30" }), second()], offer(), NOW));

    expect(issuesOf(error)[0]).toMatchObject({ index: 0, field: "dateOfBirth" });
  });

  it("enforces age against passenger type on the flight dates", () => {
    const familyOffer = offer({
      passengers: [
        { id: "pas_a1", type: "adult" },
        { id: "pas_c1", type: "child" },
        { id: "pas_i1", type: "infant_without_seat" },
      ],
    });
    const child = (dateOfBirth: string) => ({
      type: "child",
      title: "miss",
      firstName: "Kid",
      lastName: "Stark",
      dateOfBirth,
      gender: "f",
    });
    const infant = (dateOfBirth: string) => ({
      type: "infant",
      title: "mr",
      firstName: "Baby",
      lastName: "Stark",
      dateOfBirth,
      gender: "m",
    });

    const ok = validateAndAssignPassengers([adult(), child("2018-01-01"), infant("2026-06-01")], familyOffer, NOW);
    expect(ok).toHaveLength(3);

    const tooOldInfant = catchError(() =>
      validateAndAssignPassengers([adult(), child("2018-01-01"), infant("2023-01-01")], familyOffer, NOW)
    );
    expect(issuesOf(tooOldInfant)).toEqual([expect.objectContaining({ index: 2, field: "dateOfBirth" })]);

    const tooYoungChild = catchError(() =>
      validateAndAssignPassengers([adult(), child("2026-01-01"), infant("2026-06-01")], familyOffer, NOW)
    );
    expect(issuesOf(tooYoungChild)).toEqual([expect.objectContaining({ index: 1, field: "dateOfBirth" })]);

    const tooYoungAdult = catchError(() =>
      validateAndAssignPassengers([adult({ dateOfBirth: "2018-01-01" }), child("2018-01-01"), infant("2026-06-01")], familyOffer, NOW)
    );
    expect(issuesOf(tooYoungAdult)).toEqual([expect.objectContaining({ index: 0, field: "dateOfBirth" })]);
  });

  describe("identity documents", () => {
    const passport = { number: "x1234567", issuingCountryCode: "ng", expiresOn: "2030-01-01" };

    it("requires a passport when the offer asks for one", () => {
      const error = catchError(() =>
        validateAndAssignPassengers([adult(), second()], offer({ passenger_identity_documents_required: true }), NOW)
      );

      expect(issuesOf(error).map((i) => i.field)).toEqual(["identityDocument", "identityDocument"]);
    });

    it("normalises a valid passport", () => {
      const result = validateAndAssignPassengers(
        [adult({ identityDocument: passport }), second({ identityDocument: passport })],
        offer({ passenger_identity_documents_required: true }),
        NOW
      );

      expect(result[0].identityDocument).toEqual({
        documentType: "passport",
        uniqueIdentifier: "X1234567",
        issuingCountryCode: "NG",
        expiresOn: "2030-01-01",
      });
    });

    it("accepts the legacy flat passport fields", () => {
      const result = validateAndAssignPassengers(
        [
          adult({ passportNumber: "A1234567", passportIssuingCountry: "GB", passportExpiryDate: "2031-05-05" }),
          second(),
        ],
        offer(),
        NOW
      );

      expect(result[0].identityDocument).toMatchObject({ uniqueIdentifier: "A1234567", issuingCountryCode: "GB" });
      expect(result[1].identityDocument).toBeUndefined();
    });

    it("rejects a passport that expires before the last flight", () => {
      const error = catchError(() =>
        validateAndAssignPassengers(
          [adult({ identityDocument: { ...passport, expiresOn: "2027-03-16" } }), second()],
          offer(),
          NOW
        )
      );

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 0, field: "identityDocument.expiresOn" })]);
    });
  });

  it("throws 502 when the offer has no usable passenger data", () => {
    const missing = catchError(() => validateAndAssignPassengers([adult()], offer({ passengers: undefined }), NOW));
    const unusable = catchError(() =>
      validateAndAssignPassengers([adult()], offer({ passengers: [{ id: "pas_x", type: "robot" }] }), NOW)
    );

    expect(missing.statusCode).toBe(502);
    expect(unusable.statusCode).toBe(502);
  });
});