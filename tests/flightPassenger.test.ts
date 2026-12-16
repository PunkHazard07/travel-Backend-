import { ageCategoryOf, validateAndAssignPassengers } from "../utils/flightPassengers.js";
import { BookingError } from "../utils/bookingError.js";

const NOW = new Date("2026-12-07T00:00:00Z");

const offer = (overrides: any = {}) => ({
  id: "off_1",
  passenger_identity_documents_required: false,
  passengers: [
    { id: "pas_a1", type: "adult", age: null },
    { id: "pas_a2", type: "adult", age: null },
  ],
  slices: [
    { segments: [{ departing_at: "2027-03-10T09:30:00" }] },
    { segments: [{ departing_at: "2027-03-17T18:00:00" }] },
  ],
  ...overrides,
});

const familyOffer = (childAge = 9, infantAge = 0) =>
  offer({
    passengers: [
      { id: "pas_a1", type: "adult", age: null },
      { id: "pas_c1", type: "child", age: childAge },
      { id: "pas_i1", type: "infant_without_seat", age: infantAge },
    ],
  });

const adult = (overrides: any = {}) => ({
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

const child = (overrides: any = {}) => ({
  title: "miss",
  firstName: "Kid",
  lastName: "Stark",
  dateOfBirth: "2018-01-01",
  gender: "f",
  ...overrides,
});

const infant = (overrides: any = {}) => ({
  title: "mr",
  firstName: "Baby",
  lastName: "Stark",
  dateOfBirth: "2026-06-01",
  gender: "m",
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
      accompanyingAdultId: null,
    });
    expect(result[1].duffelId).toBe("pas_a2");
    expect(result[1].gender).toBe("f");
  });

  it("honours a client id that fits, and rejects ids that are unknown, reused or for another age", () => {
    const ok = validateAndAssignPassengers([adult(), second({ id: "pas_a1" })], offer(), NOW);
    expect(ok[1].duffelId).toBe("pas_a1");
    expect(ok[0].duffelId).toBe("pas_a2");

    const unknown = catchError(() => validateAndAssignPassengers([adult({ id: "pas_other" }), second()], offer(), NOW));
    expect(issuesOf(unknown)).toEqual([expect.objectContaining({ index: 0, field: "id" })]);

    const reused = catchError(() =>
      validateAndAssignPassengers([adult({ id: "pas_a1" }), second({ id: "pas_a1" })], offer(), NOW)
    );
    expect(issuesOf(reused)).toEqual([expect.objectContaining({ index: 1, field: "id" })]);

    const wrongAge = catchError(() =>
      validateAndAssignPassengers([adult({ id: "pas_c1" }), child(), infant()], familyOffer(), NOW)
    );
    expect(issuesOf(wrongAge)).toEqual([expect.objectContaining({ index: 0, field: "id" })]);
  });

  it("rejects when the number of passengers doesn't match the offer", () => {
    const error = catchError(() => validateAndAssignPassengers([adult()], offer(), NOW));

    expect(error).toBeInstanceOf(BookingError);
    expect(error.statusCode).toBe(400);
    expect(error.code).toBe("PASSENGER_COUNT_MISMATCH");
    expect(error.details).toEqual({ expected: 2, received: 1 });
  });

  it("rejects input that is not a list of 1 to 9 passengers", () => {
    expect(catchError(() => validateAndAssignPassengers("nope", offer(), NOW)).code).toBe("INVALID_PASSENGERS");
    expect(catchError(() => validateAndAssignPassengers([], offer(), NOW)).code).toBe("INVALID_PASSENGERS");
    expect(catchError(() => validateAndAssignPassengers(new Array(10).fill(adult()), offer(), NOW)).code).toBe(
      "INVALID_PASSENGERS"
    );
  });

  describe("matching passengers to the ages the offer was priced for", () => {
    it("takes passenger types from the offer, whatever order or type the client sends", () => {
      const result = validateAndAssignPassengers(
        [infant({ type: "adult" }), adult({ type: "child" }), child()],
        familyOffer(),
        NOW
      );

      expect(result.map((p) => [p.givenName, p.duffelId, p.passengerType])).toEqual([
        ["Baby", "pas_i1", "infant"],
        ["Tony", "pas_a1", "adult"],
        ["Kid", "pas_c1", "child"],
      ]);
    });

    it("links the infant to the adult and reuses the lead adult's contact details", () => {
      const result = validateAndAssignPassengers([adult(), child(), infant()], familyOffer(), NOW);

      expect(result[2].accompanyingAdultId).toBe("pas_a1");
      expect(result[0].accompanyingAdultId).toBeNull();
      expect(result[1].accompanyingAdultId).toBeNull();
      expect(result[1].email).toBe("tony@example.com");
      expect(result[2].phoneNumber).toBe("+442080160508");
    });

    it("measures age on the departure date of the final slice, not the first", () => {
      // turns 9 on 2027-03-15: 8 on the outbound date (03-10), 9 on the final slice (03-17)
      const result = validateAndAssignPassengers(
        [adult(), child({ dateOfBirth: "2018-03-15" }), infant()],
        familyOffer(9, 0),
        NOW
      );

      expect(result[1].duffelId).toBe("pas_c1");
    });

    it("rejects a child whose age doesn't match the age the offer was priced for", () => {
      const error = catchError(() =>
        validateAndAssignPassengers([adult(), child({ dateOfBirth: "2017-01-01" }), infant()], familyOffer(9, 0), NOW)
      );

      expect(error.statusCode).toBe(400);
      expect(error.code).toBe("PASSENGER_AGE_MISMATCH");
      expect(error.details.expected).toEqual([
        { type: "adult", age: null },
        { type: "child", age: 9 },
        { type: "infant", age: 0 },
      ]);
      expect(error.details.received).toEqual([46, 10, 0]);
    });

    it("rejects an infant who is too old for the infant slot", () => {
      const error = catchError(() =>
        validateAndAssignPassengers([adult(), child(), infant({ dateOfBirth: "2023-01-01" })], familyOffer(), NOW)
      );

      expect(error.code).toBe("PASSENGER_AGE_MISMATCH");
    });

    it("needs someone aged 18 or over for a plain adult slot", () => {
      const error = catchError(() =>
        validateAndAssignPassengers([adult({ dateOfBirth: "2010-01-01" }), second()], offer(), NOW)
      );

      expect(error.code).toBe("PASSENGER_AGE_MISMATCH");
    });

    it("accepts an under-18 in an adult slot the airline priced for that exact age", () => {
      const teenOffer = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_a2", type: "adult", age: 16 },
        ],
      });

      const result = validateAndAssignPassengers([second({ dateOfBirth: "2010-12-01" }), adult()], teenOffer, NOW);

      expect(result.map((p) => p.duffelId)).toEqual(["pas_a2", "pas_a1"]);
      expect(result.every((p) => p.passengerType === "adult")).toBe(true);
    });

    it("works out a slot's type from its age when the type is null", () => {
      const nullType = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_c1", type: null, age: 9 },
        ],
      });

      const result = validateAndAssignPassengers([adult(), child()], nullType, NOW);

      expect(result[1]).toMatchObject({ duffelId: "pas_c1", passengerType: "child" });
    });
  });

  describe("accompanying adults", () => {
    const pairOffer = (extra: any[] = [{ id: "pas_i1", type: "infant_without_seat", age: 0 }]) =>
      offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_a2", type: "adult", age: null },
          ...extra,
        ],
      });

    it("links an infant to the adult whose Duffel id it names, whatever the order sent", () => {
      const result = validateAndAssignPassengers(
        [infant({ accompanyingAdultId: "pas_a2" }), adult({ id: "pas_a1" }), second({ id: "pas_a2" })],
        pairOffer(),
        NOW
      );

      expect(result[0]).toMatchObject({ duffelId: "pas_i1", passengerType: "infant", accompanyingAdultId: "pas_a2" });
      expect(result[1]).toMatchObject({ duffelId: "pas_a1", accompanyingAdultId: null });
      expect(result[2]).toMatchObject({ duffelId: "pas_a2", accompanyingAdultId: null });
    });

    it("requires the infant to name its adult when more than one adult is travelling", () => {
      const error = catchError(() => validateAndAssignPassengers([adult(), second(), infant()], pairOffer(), NOW));

      expect(error.code).toBe("INVALID_PASSENGERS");
      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 2, field: "accompanyingAdultId" })]);
      expect(issuesOf(error)[0].message).toMatch(/more than one adult/);
    });

    it("still links the infant to the only adult when there is exactly one", () => {
      const result = validateAndAssignPassengers([adult(), infant()], offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_i1", type: "infant_without_seat", age: 0 },
        ],
      }), NOW);

      expect(result[1].accompanyingAdultId).toBe("pas_a1");
    });

    it("gives each of two infants a different adult when both name theirs", () => {
      const twoInfants = pairOffer([
        { id: "pas_i1", type: "infant_without_seat", age: 0 },
        { id: "pas_i2", type: "infant_without_seat", age: 1 },
      ]);

      const result = validateAndAssignPassengers(
        [
          adult({ id: "pas_a1" }),
          second({ id: "pas_a2" }),
          infant({ accompanyingAdultId: "pas_a2" }),
          infant({ firstName: "Sam", dateOfBirth: "2025-09-01", accompanyingAdultId: "pas_a1" }),
        ],
        twoInfants,
        NOW
      );

      expect(result[2].accompanyingAdultId).toBe("pas_a2");
      expect(result[3].accompanyingAdultId).toBe("pas_a1");
    });

    it("rejects the second infant when it doesn't name an adult, even though the first did", () => {
      const twoInfants = pairOffer([
        { id: "pas_i1", type: "infant_without_seat", age: 0 },
        { id: "pas_i2", type: "infant_without_seat", age: 1 },
      ]);

      const error = catchError(() =>
        validateAndAssignPassengers(
          [
            adult({ id: "pas_a1" }),
            second({ id: "pas_a2" }),
            infant({ accompanyingAdultId: "pas_a2" }),
            infant({ firstName: "Sam", dateOfBirth: "2025-09-01" }),
          ],
          twoInfants,
          NOW
        )
      );

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 3, field: "accompanyingAdultId" })]);
    });

    it("rejects two infants that name the same adult", () => {
      const twoInfants = pairOffer([
        { id: "pas_i1", type: "infant_without_seat", age: 0 },
        { id: "pas_i2", type: "infant_without_seat", age: 1 },
      ]);

      const error = catchError(() =>
        validateAndAssignPassengers(
          [
            adult({ id: "pas_a1" }),
            second({ id: "pas_a2" }),
            infant({ accompanyingAdultId: "pas_a1" }),
            infant({ firstName: "Sam", dateOfBirth: "2025-09-01", accompanyingAdultId: "pas_a1" }),
          ],
          twoInfants,
          NOW
        )
      );

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 3, field: "accompanyingAdultId" })]);
    });

    it("rejects an adult id that isn't on the booking", () => {
      const error = catchError(() =>
        validateAndAssignPassengers(
          [adult({ id: "pas_a1" }), second({ id: "pas_a2" }), infant({ accompanyingAdultId: "pas_zzz" })],
          pairOffer(),
          NOW
        )
      );

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 2, field: "accompanyingAdultId" })]);
    });

    it("rejects naming an adult who didn't send their own id", () => {
      const error = catchError(() =>
        validateAndAssignPassengers([adult(), second(), infant({ accompanyingAdultId: "pas_a1" })], pairOffer(), NOW)
      );

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 2, field: "accompanyingAdultId" })]);
    });

    it("rejects naming a passenger who isn't an adult", () => {
      const error = catchError(() =>
        validateAndAssignPassengers(
          [adult({ id: "pas_a1" }), child({ accompanyingAdultId: "pas_i1" }), infant({ id: "pas_i1" })],
          familyOffer(),
          NOW
        )
      );

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 1, field: "accompanyingAdultId" })]);
    });

    it("rejects an adult who names an accompanying adult", () => {
      const error = catchError(() =>
        validateAndAssignPassengers([adult({ accompanyingAdultId: "pas_a2" }), second()], offer(), NOW)
      );

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 0, field: "accompanyingAdultId" })]);
    });

    it("stores a child's accompanying adult when given, and doesn't require one", () => {
      const withChild = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_a2", type: "adult", age: null },
          { id: "pas_c1", type: "child", age: 9 },
        ],
      });

      const named = validateAndAssignPassengers(
        [adult({ id: "pas_a1" }), second({ id: "pas_a2" }), child({ accompanyingAdultId: "pas_a2" })],
        withChild,
        NOW
      );
      const unnamed = validateAndAssignPassengers([adult(), second(), child()], withChild, NOW);

      expect(named[2].accompanyingAdultId).toBe("pas_a2");
      expect(unnamed[2].accompanyingAdultId).toBeNull();
    });
  });

  describe("young people travelling without an adult", () => {
    const guardian = (overrides: any = {}) => ({
      firstName: "Funke",
      lastName: "Bello",
      email: "Parent@Example.com",
      phoneNumber: "+234 801 234 5678",
      ...overrides,
    });

    const teen = (overrides: any = {}) => ({
      title: "mr",
      firstName: "Tunde",
      lastName: "Bello",
      dateOfBirth: "2011-06-01",
      gender: "male",
      guardian: guardian(),
      ...overrides,
    });

    const loneOffer = (slots: any[] = [{ id: "pas_t1", type: "adult", age: 15 }]) => offer({ passengers: slots });

    it("accepts a 15 year old on their own, keeping the guardian separate and using their contact for Duffel", () => {
      const result = validateAndAssignPassengers([teen()], loneOffer(), NOW);

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        duffelId: "pas_t1",
        givenName: "Tunde",
        passengerType: "adult",
        ageCategory: "teenager",
        email: "parent@example.com",
        phoneNumber: "+2348012345678",
        accompanyingAdultId: null,
        guardian: {
          givenName: "Funke",
          familyName: "Bello",
          email: "parent@example.com",
          phoneNumber: "+2348012345678",
        },
      });
    });

    it("keeps the teenager's own contact details when given, apart from the guardian's", () => {
      const result = validateAndAssignPassengers(
        [teen({ email: "tunde@example.com", phoneNumber: "+2348099999999" })],
        loneOffer(),
        NOW
      );

      expect(result[0]).toMatchObject({
        email: "tunde@example.com",
        phoneNumber: "+2348099999999",
        guardian: { email: "parent@example.com", phoneNumber: "+2348012345678" },
      });
    });

    it("requires every part of the guardian's details and reports each missing one", () => {
      const error = catchError(() =>
        validateAndAssignPassengers([teen({ guardian: { firstName: "Funke" } })], loneOffer(), NOW)
      );

      expect(issuesOf(error).map((i) => i.field)).toEqual(["guardian.lastName", "guardian.email", "guardian.phoneNumber"]);
    });

    it("rejects an invalid guardian email and phone number", () => {
      const error = catchError(() =>
        validateAndAssignPassengers([teen({ guardian: guardian({ email: "nope", phoneNumber: "0801" }) })], loneOffer(), NOW)
      );

      expect(issuesOf(error).map((i) => i.field)).toEqual(["guardian.email", "guardian.phoneNumber"]);
    });

    it("rejects a guardian that isn't an object", () => {
      const error = catchError(() => validateAndAssignPassengers([teen({ guardian: "Funke" })], loneOffer(), NOW));

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 0, field: "guardian" })]);
    });

    it("rejects guardian details when an adult is on the booking", () => {
      const withAdult = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_t1", type: "adult", age: 15 },
        ],
      });

      const error = catchError(() => validateAndAssignPassengers([adult(), teen()], withAdult, NOW));

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 1, field: "guardian" })]);
    });

    it("rejects guardian details sent for an adult", () => {
      const error = catchError(() => validateAndAssignPassengers([adult({ guardian: guardian() }), second()], offer(), NOW));

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 0, field: "guardian" })]);
    });

    it("accepts the offer slot whether the airline typed it adult or left the type empty", () => {
      const nullType = loneOffer([{ id: "pas_t1", type: null, age: 15 }]);

      expect(validateAndAssignPassengers([teen()], nullType, NOW)[0].duffelId).toBe("pas_t1");
    });

    it("requires a parent or guardian when travelling without an adult, even if the teenager has contact details", () => {
      const error = catchError(() =>
        validateAndAssignPassengers(
          [teen({ guardian: undefined, email: "tunde@example.com", phoneNumber: "+2348099999999" })],
          loneOffer(),
          NOW
        )
      );

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 0, field: "guardian" })]);
      expect(issuesOf(error)[0].message).toMatch(/parent or guardian/);
    });

    it("rejects an 11 year old on their own", () => {
      const error = catchError(() =>
        validateAndAssignPassengers(
          [teen({ dateOfBirth: "2015-06-01" })],
          loneOffer([{ id: "pas_c1", type: "child", age: 11 }]),
          NOW
        )
      );

      expect(issuesOf(error)).toEqual([expect.objectContaining({ index: 0, field: "dateOfBirth" })]);
      expect(issuesOf(error)[0].message).toMatch(/without an adult/);
    });

    it("accepts two teenagers travelling together, each with their own contact details", () => {
      const pair = loneOffer([
        { id: "pas_t1", type: "adult", age: 15 },
        { id: "pas_t2", type: "adult", age: 16 },
      ]);

      const result = validateAndAssignPassengers(
        [teen(), teen({ firstName: "Ade", dateOfBirth: "2010-06-01", email: "ade@example.com" })],
        pair,
        NOW
      );

      expect(result.map((p) => p.duffelId)).toEqual(["pas_t1", "pas_t2"]);
      expect(result.map((p) => p.accompanyingAdultId)).toEqual([null, null]);
    });

    it("lets a teenager share a real adult's contact details when one is on the booking", () => {
      const withAdult = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_t1", type: "adult", age: 15 },
        ],
      });

      const result = validateAndAssignPassengers([adult(), teen({ guardian: undefined })], withAdult, NOW);

      expect(result[1]).toMatchObject({ duffelId: "pas_t1", email: "tony@example.com", phoneNumber: "+442080160508" });
    });

    it("stores the adult a teenager names, and never lets a teenager be that adult", () => {
      const withAdult = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_t1", type: "adult", age: 15 },
        ],
      });

      const named = validateAndAssignPassengers(
        [adult({ id: "pas_a1" }), teen({ guardian: undefined, accompanyingAdultId: "pas_a1" })],
        withAdult,
        NOW
      );
      const nameTeen = catchError(() =>
        validateAndAssignPassengers(
          [adult({ id: "pas_a1", accompanyingAdultId: "pas_t1" }), teen({ guardian: undefined, id: "pas_t1" })],
          withAdult,
          NOW
        )
      );

      expect(named[1].accompanyingAdultId).toBe("pas_a1");
      expect(issuesOf(nameTeen)).toEqual([expect.objectContaining({ index: 0, field: "accompanyingAdultId" })]);
    });

    it("doesn't count a teenager priced as an adult as someone who can carry an infant", () => {
      const teenAndInfant = loneOffer([
        { id: "pas_t1", type: "adult", age: 15 },
        { id: "pas_i1", type: "infant_without_seat", age: 0 },
      ]);
      const adultTeenTwoInfants = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_t1", type: "adult", age: 15 },
          { id: "pas_i1", type: "infant_without_seat", age: 0 },
          { id: "pas_i2", type: "infant_without_seat", age: 0 },
        ],
      });

      expect(catchError(() => validateAndAssignPassengers([teen(), infant()], teenAndInfant, NOW)).code).toBe(
        "INFANTS_EXCEED_ADULTS"
      );
      expect(
        catchError(() =>
          validateAndAssignPassengers([adult(), teen(), infant(), infant({ firstName: "Sam" })], adultTeenTwoInfants, NOW)
        ).code
      ).toBe("INFANTS_EXCEED_ADULTS");
    });
  });

  it("rejects more infants than adults", () => {
    const manyInfants = offer({
      passengers: [
        { id: "pas_a1", type: "adult", age: null },
        { id: "pas_i1", type: "infant_without_seat", age: 0 },
        { id: "pas_i2", type: "infant_without_seat", age: 0 },
      ],
    });

    const error = catchError(() =>
      validateAndAssignPassengers([adult(), infant(), infant({ firstName: "Sam" })], manyInfants, NOW)
    );

    expect(error.code).toBe("INFANTS_EXCEED_ADULTS");
  });

  it("accepts two passengers with the same name when their dates of birth differ", () => {
    const result = validateAndAssignPassengers([adult(), adult({ dateOfBirth: "2005-02-01" })], offer(), NOW);

    expect(result.map((p) => p.duffelId)).toEqual(["pas_a1", "pas_a2"]);
  });

  it("rejects the same person entered twice (same name and date of birth)", () => {
    const error = catchError(() =>
      validateAndAssignPassengers([adult(), adult({ firstName: "tony", lastName: "STARK" })], offer(), NOW)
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

  it("requires contact details from adults", () => {
    const error = catchError(() =>
      validateAndAssignPassengers([adult({ email: "" }), second({ phoneNumber: "" })], offer(), NOW)
    );

    expect(issuesOf(error).map((i) => `${i.index}:${i.field}`)).toEqual(["0:email", "1:phoneNumber"]);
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

    it("rejects a passport that expires before the end of the trip", () => {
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

  describe("age category (ours) versus the airline's passenger type", () => {
    it("works out the category from age: infant 0-1, child 2-11, teenager 12-17, adult 18+", () => {
      expect(ageCategoryOf(0)).toBe("infant");
      expect(ageCategoryOf(1)).toBe("infant");
      expect(ageCategoryOf(2)).toBe("child");
      expect(ageCategoryOf(11)).toBe("child");
      expect(ageCategoryOf(12)).toBe("teenager");
      expect(ageCategoryOf(17)).toBe("teenager");
      expect(ageCategoryOf(18)).toBe("adult");
      expect(ageCategoryOf(70)).toBe("adult");
    });

    it("records a teenager the airline typed adult as a teenager, and a plain adult as an adult", () => {
      const teenOffer = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_a2", type: "adult", age: 16 },
        ],
      });

      const result = validateAndAssignPassengers([second({ dateOfBirth: "2010-12-01" }), adult()], teenOffer, NOW);

      expect(result.map((p) => [p.duffelId, p.passengerType, p.ageCategory])).toEqual([
        ["pas_a2", "adult", "teenager"],
        ["pas_a1", "adult", "adult"],
      ]);
    });

    it("records the category for every passenger in a family booking", () => {
      const result = validateAndAssignPassengers([adult(), child(), infant()], familyOffer(), NOW);

      expect(result.map((p) => p.ageCategory)).toEqual(["adult", "child", "infant"]);
    });

    it("measures the category on the final flight date", () => {
      // turns 12 on 2027-03-15: 11 (child) on 03-10, 12 (teenager) on the final slice 03-17
      const twelveOffer = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_c1", type: "child", age: 12 },
        ],
      });

      const result = validateAndAssignPassengers([adult(), child({ dateOfBirth: "2015-03-15" })], twelveOffer, NOW);

      expect(result[1].ageCategory).toBe("teenager");
    });
  });

  describe("fare type on the offer for people travelling without an adult", () => {
    const teen = (overrides: any = {}) => ({
      title: "mr",
      firstName: "Tunde",
      lastName: "Bello",
      dateOfBirth: "2011-06-01",
      gender: "male",
      guardian: { firstName: "Funke", lastName: "Bello", email: "parent@example.com", phoneNumber: "+2348012345678" },
      ...overrides,
    });
    const loneWith = (fareType: any) =>
      offer({ passengers: [{ id: "pas_t1", type: "adult", age: 15, fare_type: fareType }] });

    it("accepts an offer priced as unaccompanied_child", () => {
      expect(validateAndAssignPassengers([teen()], loneWith("unaccompanied_child"), NOW)[0].duffelId).toBe("pas_t1");
    });

    it("accepts an offer with no fare type, because nothing on it says it was priced differently", () => {
      expect(validateAndAssignPassengers([teen()], loneWith(null), NOW)[0].duffelId).toBe("pas_t1");
      expect(validateAndAssignPassengers([teen()], loneWith(undefined), NOW)[0].duffelId).toBe("pas_t1");
    });

    it("rejects a lone-traveller booking on an offer priced with a different fare type", () => {
      const error = catchError(() => validateAndAssignPassengers([teen()], loneWith("student"), NOW));

      expect(error).toBeInstanceOf(BookingError);
      expect(error.statusCode).toBe(400);
      expect(error.code).toBe("LONE_TRAVELLER_FARE_MISMATCH");
      expect(error.details).toEqual({ fareTypes: ["student"] });
    });

    it("rejects an adult booking on an offer priced as unaccompanied_child", () => {
      const mixed = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null },
          { id: "pas_t1", type: "adult", age: 15, fare_type: "unaccompanied_child" },
        ],
      });

      const error = catchError(() => validateAndAssignPassengers([adult(), teen({ guardian: undefined })], mixed, NOW));

      expect(error.code).toBe("LONE_TRAVELLER_FARE_MISMATCH");
      expect(error.details).toEqual({ fareTypes: [null, "unaccompanied_child"] });
    });

    it("doesn't care about other fare types when an adult is on the booking", () => {
      const withStudent = offer({
        passengers: [
          { id: "pas_a1", type: "adult", age: null, fare_type: "student" },
          { id: "pas_a2", type: "adult", age: null, fare_type: "student" },
        ],
      });

      expect(validateAndAssignPassengers([adult(), second()], withStudent, NOW)).toHaveLength(2);
    });
  });

  it("throws 502 when the offer has no usable passenger data", () => {
    const missing = catchError(() => validateAndAssignPassengers([adult()], offer({ passengers: undefined }), NOW));
    const unusable = catchError(() =>
      validateAndAssignPassengers([adult()], offer({ passengers: [{ id: "pas_x", type: "robot", age: null }] }), NOW)
    );

    expect(missing.statusCode).toBe(502);
    expect(unusable.statusCode).toBe(502);
  });
});