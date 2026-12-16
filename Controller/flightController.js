import DuffelService from "../Config/duffel.js";
import { mapDuffelFlightOffer} from "../utils/mapper.js";
import { parseSearchPassengers, SearchPassengerError } from "../utils/flightSearchPassengers.js";
import { parseCabinClass, CabinClassError } from "../utils/flightCabin.js";
import { annotateSeatAvailability } from "../utils/seatMap.js";

const duffelService = new DuffelService();

//helper send a consistent "not configured" response
const notConfigured = (res) =>
  res.status(503).json({
    success: false,
    error: {
      message: "Duffel API is not configured. Please check DUFFEL_KEY in your environment.",
      code: "SERVICE_UNAVAILABLE",
    },
  });
  

export const searchFlights = async (req, res) => {
  try {
        if (!duffelService.isConfigured()) return notConfigured(res);

      const {
      originLocationCode,
      destinationLocationCode,
      departureDate,
      returnDate,
      adults,
      children,
      infants,
      childrenAges,
      infantAges,
      travelClass,
      max,
      nonStop,
      airline, // optional filter
    } = req.body;

    //validation
    if (!originLocationCode || !destinationLocationCode || !departureDate) {
      return res.status(400).json({
        success: false,
        error: {
          message:
            "Missing required parameters: originLocationCode, destinationLocationCode, and departureDate",
          code: "VALIDATION_ERROR",
        },
      });
    }

    const iataCodeRegex = /^[A-Z]{3}$/;

    if (!iataCodeRegex.test(originLocationCode)) {
      return res.status(400).json({
        success: false,
        error: { message: "Invalid IATA code format for originLocationCode", code: "VALIDATION_ERROR" },
      });
    }

    if (!iataCodeRegex.test(destinationLocationCode)) {
      return res.status(400).json({
        success: false,
        error: { message: "Invalid IATA code format for destinationLocationCode", code: "VALIDATION_ERROR" },
      });
    }

    // Counts and ages must be real: every child and infant needs an actual age (on the final flight date).
    let passengerSearch;
    try {
      passengerSearch = parseSearchPassengers({ adults, children, infants, childrenAges, infantAges });
    } catch (error) {
      if (error instanceof SearchPassengerError) {
        return res.status(400).json({
          success: false,
          error: { message: error.message, code: "VALIDATION_ERROR" },
        });
      }
      throw error;
    }

    // travelClass must be a real Duffel cabin class; unknown values are rejected, not turned into economy.
    let cabinClass;
    try {
      cabinClass = parseCabinClass(travelClass);
    } catch (error) {
      if (error instanceof CabinClassError) {
        return res.status(400).json({
          success: false,
          error: { message: error.message, code: "VALIDATION_ERROR" },
        });
      }
      throw error;
    }

    const searchParams = {
      originLocationCode: originLocationCode.toUpperCase(),
      destinationLocationCode: destinationLocationCode.toUpperCase(),
      departureDate,
      returnDate,
      ...passengerSearch,
      travelClass: cabinClass,
      max: max ? parseInt(max, 10) : 50,
      nonStop: nonStop === "true" || nonStop === true,
    };

    //call service 
    const result = await duffelService.searchFlightOffers(searchParams);

    if (!result.success) {
      return res.status(result.error.status || 500).json(result);
    }

    //map offers
    let mappedOffers = result.data.map(mapDuffelFlightOffer);

    //airline filter
    if (airline) {
      const q = airline.trim().toLowerCase();
      mappedOffers = mappedOffers.filter((offer) => {
        const nameMatch = offer.carrierName?.toLowerCase().includes(q);
        const codeMatch = offer.carrierCode?.toLowerCase() === q;
        const validatingMatch = offer.validatingAirlineCodes?.some(
          (code) => code.toLowerCase() === q,
        );
        return nameMatch || codeMatch || validatingMatch;
      });
    }

    return res.status(200).json({
      success: true,
      data: mappedOffers,
      offerRequestedId: result.offerRequestId,
      meta: {count: mappedOffers.length},
    });

  } catch (error) {
    console.error("searchFlights error:", error);
    return res.status(500).json({
      success: false,
      error: {
        message: "An error occurred while searching for flights",
        code: "INTERNAL_SERVER_ERROR",
      },
    });
  }
};

export const searchAirports = async (req, res) => {
  try {
    if (!duffelService.isConfigured()) return notConfigured(res);

    const { keyword, max } = req.query;

    if (!keyword || keyword.length < 2) {
      return res.status(400).json({
        success: false,
        error: { message: "keyword must be at least 2 characters", code: "VALIDATION_ERROR" },
      });
    }

      const result = await duffelService.searchAirports({
      keyword: keyword.trim(),
      max: max ? parseInt(max) : 10,
    });

      if (!result.success) {
      return res.status(result.error.status || 500).json(result);
    }

    return res.status(200).json(result);

  } catch (error) {
    console.error("searchAirports error:", error);
    return res.status(500).json({
      success: false,
      error: {
        message: "An error occurred while searching for airports",
        code: "INTERNAL_SERVER_ERROR",
      },
    });
  }
}

export const getAirportByCode = async (req, res) => {
  try {
    if (!duffelService.isConfigured()) return notConfigured(res);

    const { iataCode } = req.params;

        if (!iataCode) {
      return res.status(400).json({
        success: false,
        error: { message: "Missing required parameter: iataCode", code: "VALIDATION_ERROR" },
      });
    }

    const result = await duffelService.getAirportByCode(iataCode);

    if (!result.success) {
      return res.status(result.error.status || 500).json(result);
    }

    return res.status(200).json(result);
  } catch (error) {
    console.error("getAirportByCode error:", error);
    return res.status(500).json({
      success: false,
      error: {
        message: "An error occurred while fetching airport information",
        code: "INTERNAL_SERVER_ERROR",
      },
    });
  }
};

export const getAirlineByCode = async (req, res) => {
  try {
    if (!duffelService.isConfigured()) return notConfigured(res);

    const { iataCode } = req.params;

    if (!iataCode) {
      return res.status(400).json({
        success: false,
        error: { message: "Missing required parameter: iataCode", code: "VALIDATION_ERROR" },
      });
    }

    const result = await duffelService.getAirlineByCode(iataCode);

    if (!result.success) {
      return res.status(result.error.status || 500).json(result);
    }

    //surface logo URL
    const airline = result.data?.[0] ?? null;
    return res.status(200).json({
      success: true,
      data: airline,
      logoLockupUrl: airline?.logo_lockup_url ?? null,
      logoSymbolUrl: airline?.logo_symbol_url ?? null,
    });
  } catch (error) {
    console.error("getAirlineByCode error:", error);
    return res.status(500).json({
      success: false,
      error: {
        message: "An error occurred while fetching airline information",
        code: "INTERNAL_SERVER_ERROR",
      },
    });
  }
};

//get seat map for offer 
export const getSeatMap = async (req, res) => {
  try {
    if (!duffelService.isConfigured()) return notConfigured(res);

    const { offerId } = req.params;

    console.log("[getSeatMap Controller] Received offerId:", offerId)

    if (!offerId || offerId === "undefined") {
      return res.status(400).json({
        success: false,
        error: { message: "Missing required parameter: offerId", code: "VALIDATION_ERROR" },
      });
    }

    const result = await duffelService.getSeatMap(offerId);

    if (!result.success) {
      if (result.error?.code === "seat_map_unavailable") {
        return res.status(200).json({
          success: true,
          data: [],
          message: "Seat map is not available for this flight. Seat selection is optional."
        });
      }
      return res.status(result.error.status || 500).json(result);
    }

    return res.status(200).json({ ...result, data: annotateSeatAvailability(result.data) });
  } catch (error) {
    console.error("getSeatMap error:", error);
    return res.status(500).json({
      success: false,
      error: {
        message: "An error occurred while fetching seat map information",
        code: "INTERNAL_SERVER_ERROR",
      },
    });
  }
};