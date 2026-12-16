const SEAT_ELEMENT_TYPES = new Set(["seat", "restricted_seat_general"]);

const seatAvailability = (element: any): boolean | null =>
    Array.isArray(element?.available_services) ? element.available_services.length > 0 : null;

export const annotateSeatAvailability = (seatMaps: unknown): any[] => {
    if (!Array.isArray(seatMaps)) return [];

    return seatMaps.map((seatMap: any) => ({
        ...seatMap,
        cabins: (seatMap?.cabins ?? []).map((cabin: any) => ({
            ...cabin,
            rows: (cabin?.rows ?? []).map((row: any) => ({
                ...row,
                sections: (row?.sections ?? []).map((section: any) => ({
                    ...section,
                    elements: (section?.elements ?? []).map((element: any) =>
                        SEAT_ELEMENT_TYPES.has(element?.type)
                            ? { ...element, available: seatAvailability(element) }
                            : element
                    ),
                })),
            })),
        })),
    }));
};