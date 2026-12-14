import {
  parseSearchPassengers,
  SearchPassengerError,
  toDuffelSearchPassengers,
} from "../utils/flightSearchPassengers.js";

const catchError = (fn: () => unknown): any => {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error("expected the call to throw");
};

const messageOf = (input: any): string => catchError(() => parseSearchPassengers(input)).message;

describe("parseSearchPassengers", () => {
  it("defaults to one adult and nobody else", () => {
    expect(parseSearchPassengers({})).toEqual({
      adults: 1,
      children: 0,
      infants: 0,
      childrenAges: [],
      infantAges: [],
    });
  });

  it("accepts numbers, numeric strings, ages as a list and ages as a comma-separated string", () => {
    expect(
      parseSearchPassengers({ adults: "2", children: "2", childrenAges: "5, 17", infants: 1, infantAges: ["0"] })
    ).toEqual({ adults: 2, children: 2, infants: 1, childrenAges: [5, 17], infantAges: [0] });
  });

  it("keeps an infant age of 0 instead of treating it as missing", () => {
    expect(parseSearchPassengers({ infants: 1, infantAges: [0] }).infantAges).toEqual([0]);
  });

  it("requires an age for every child and infant, and never invents one", () => {
    expect(messageOf({ children: 1 })).toMatch(/childrenAges must contain exactly 1 age/);
    expect(messageOf({ children: 2, childrenAges: [6] })).toMatch(/exactly 2 ages.*got 1/);
    expect(messageOf({ infants: 1 })).toMatch(/infantAges must contain exactly 1 age/);
    expect(messageOf({ infants: 1, infantAges: "" })).toMatch(/infantAges must contain exactly 1 age/);
  });

  it("rejects ages that don't match the counts in either direction", () => {
    expect(messageOf({ children: 1, childrenAges: [5, 6] })).toMatch(/exactly 1 age.*got 2/);
    expect(messageOf({ children: 0, childrenAges: [5] })).toMatch(/exactly 0 ages.*got 1/);
    expect(messageOf({ infants: 0, infantAges: [1] })).toMatch(/exactly 0 ages.*got 1/);
  });

  it("allows children aged 2 to 17 and rejects anyone outside that", () => {
    expect(parseSearchPassengers({ children: 2, childrenAges: [2, 17] }).childrenAges).toEqual([2, 17]);
    expect(messageOf({ children: 1, childrenAges: [1] })).toMatch(/from 2 to 17/);
    expect(messageOf({ children: 1, childrenAges: [18] })).toMatch(/from 2 to 17/);
  });

  it("allows infants aged 0 or 1 and rejects anyone outside that", () => {
    expect(parseSearchPassengers({ infants: 2, infantAges: [0, 1] }).infantAges).toEqual([0, 1]);
    expect(messageOf({ infants: 1, infantAges: [2] })).toMatch(/from 0 to 1/);
  });

  it("rejects ages that aren't whole numbers", () => {
    for (const bad of [["abc"], [3.5], ["3.5"], ["-1"], [null], "5,"]) {
      expect(messageOf({ children: 1, childrenAges: bad })).toMatch(/whole-number ages/);
    }
    expect(messageOf({ children: 1, childrenAges: { 0: 5 } })).toMatch(/must be a list of ages/);
  });

  it("rejects counts that aren't whole numbers of 0 or more", () => {
    for (const bad of [-1, 1.5, "two", "1.5", {}]) {
      expect(messageOf({ adults: bad })).toMatch(/adults must be a whole number/);
    }
    expect(messageOf({ children: "x" })).toMatch(/children must be a whole number/);
  });

  it("needs at least one passenger", () => {
    expect(messageOf({ adults: 0 })).toMatch(/At least one passenger/);
  });

  describe("young people travelling without an adult", () => {
    it("allows 12 to 17 year olds with no adult", () => {
      const result = parseSearchPassengers({ adults: 0, children: 2, childrenAges: [12, 17] });

      expect(result).toEqual({ adults: 0, children: 2, infants: 0, childrenAges: [12, 17], infantAges: [] });
    });

    it("refuses a child under 12 without an adult, and says what to do", () => {
      expect(messageOf({ adults: 0, children: 1, childrenAges: [11] })).toMatch(/under 12 can't travel without an adult/);
      expect(messageOf({ adults: 0, children: 2, childrenAges: [15, 8] })).toMatch(/under 12 can't travel without an adult/);
      expect(catchError(() => parseSearchPassengers({ adults: 0, children: 1, childrenAges: [5] })).field).toBe(
        "childrenAges"
      );
    });

    it("never lets an infant travel without an adult", () => {
      expect(messageOf({ adults: 0, infants: 1, infantAges: [1] })).toMatch(/infants can't outnumber adults/);
      expect(messageOf({ adults: 0, children: 1, childrenAges: [15], infants: 1, infantAges: [0] })).toMatch(
        /infants can't outnumber adults/
      );
    });

    it("still checks ages and counts when there is no adult", () => {
      expect(messageOf({ adults: 0, children: 1 })).toMatch(/childrenAges must contain exactly 1 age/);
      expect(messageOf({ adults: 0, children: 1, childrenAges: [18] })).toMatch(/from 2 to 17/);
    });

    it("keeps the 9-passenger limit", () => {
      expect(messageOf({ adults: 0, children: 10, childrenAges: new Array(10).fill(15) })).toMatch(/at most 9 passengers/);
    });
  });

  it("doesn't let infants outnumber adults", () => {
    expect(messageOf({ adults: 1, infants: 2, infantAges: [0, 1] })).toMatch(/infants can't outnumber adults/);
    expect(parseSearchPassengers({ adults: 2, infants: 2, infantAges: [0, 1] }).infants).toBe(2);
  });

  it("allows at most 9 passengers in total", () => {
    expect(parseSearchPassengers({ adults: 5, children: 3, childrenAges: [4, 6, 8], infants: 1, infantAges: [1] }).adults).toBe(5);
    expect(messageOf({ adults: 5, children: 4, childrenAges: [4, 6, 8, 10], infants: 1, infantAges: [1] })).toMatch(
      /at most 9 passengers/
    );
  });

  it("reports which field is wrong", () => {
    const error = catchError(() => parseSearchPassengers({ children: 1 }));

    expect(error).toBeInstanceOf(SearchPassengerError);
    expect(error.field).toBe("childrenAges");
  });
});

describe("toDuffelSearchPassengers", () => {
  it("sends adults by type and every under-18 by age alone, never both", () => {
    const passengers = toDuffelSearchPassengers(
      parseSearchPassengers({ adults: 2, children: 2, childrenAges: [4, 15], infants: 1, infantAges: [0] })
    );

    expect(passengers).toEqual([{ type: "adult" }, { type: "adult" }, { age: 4 }, { age: 15 }, { age: 0 }]);
    for (const passenger of passengers.slice(2)) {
      expect(Object.keys(passenger)).toEqual(["age"]);
    }
  });

  it("sends exactly the ages given and nothing else", () => {
    const passengers = toDuffelSearchPassengers(parseSearchPassengers({ children: 1, childrenAges: "7" }));

    expect(passengers).toEqual([{ type: "adult" }, { age: 7 }]);
  });

  it("marks every young traveller unaccompanied_child when the search has no adult", () => {
    const passengers = toDuffelSearchPassengers(parseSearchPassengers({ adults: 0, children: 2, childrenAges: [12, 17] }));

    expect(passengers).toEqual([
      { age: 12, fare_type: "unaccompanied_child" },
      { age: 17, fare_type: "unaccompanied_child" },
    ]);
  });

  it("never sends unaccompanied_child, or a type, when an adult is in the search", () => {
    const passengers = toDuffelSearchPassengers(
      parseSearchPassengers({ adults: 1, children: 1, childrenAges: [15], infants: 1, infantAges: [1] })
    );

    expect(passengers).toEqual([{ type: "adult" }, { age: 15 }, { age: 1 }]);
    expect(JSON.stringify(passengers)).not.toMatch(/fare_type/);
  });

  it("sends a lone adult for a default search", () => {
    expect(toDuffelSearchPassengers(parseSearchPassengers({}))).toEqual([{ type: "adult" }]);
  });
});