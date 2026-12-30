import { createGeoJsonStartData, getGeoJsonCamera } from "./geoJsonStartData";

const point = (lon: number, lat: number) => ({
    type: "Feature",
    properties: {},
    geometry: { type: "Point", coordinates: [lon, lat] }
});

const collection = (...features: any[]) => ({
    type: "FeatureCollection",
    features
});

describe("createGeoJsonStartData", () => {
    it("builds a TerriaJS 8 geojson item that is enabled through the workbench", () => {
        const geoJson = collection(point(151, -33));
        const [source] = createGeoJsonStartData(geoJson).initSources;
        expect(source.catalog).toEqual([
            {
                type: "geojson",
                id: "my-data-id",
                name: "my query data points",
                geoJsonData: geoJson
            }
        ]);
        expect(source.workbench).toEqual(["my-data-id"]);
        expect(source.baseMapName).toBe("Positron (Light)");
    });

    it("starts at the extent of the data", () => {
        const [source] = createGeoJsonStartData(
            collection(point(140, -40), point(150, -30))
        ).initSources;
        expect(source.initialCamera).toEqual({
            west: 139,
            south: -41,
            east: 151,
            north: -29
        });
    });

    it("starts at the home camera when the data has no coordinates", () => {
        const [source] = createGeoJsonStartData(collection()).initSources;
        expect(source).not.toHaveProperty("initialCamera");
        expect(source.homeCamera).toEqual({
            north: -8,
            east: 158,
            south: -45,
            west: 109
        });
    });
});

describe("getGeoJsonCamera", () => {
    it("keeps some space around a single point", () => {
        const camera = getGeoJsonCamera(point(151, -33));
        expect(camera?.west).toBeCloseTo(150.95);
        expect(camera?.east).toBeCloseTo(151.05);
        expect(camera?.south).toBeCloseTo(-33.05);
        expect(camera?.north).toBeCloseTo(-32.95);
    });

    it("reads nested coordinates, geometry collections and altitudes", () => {
        const camera = getGeoJsonCamera({
            type: "GeometryCollection",
            geometries: [
                {
                    type: "Polygon",
                    coordinates: [
                        [
                            [10, 0, 500],
                            [20, 0, 500],
                            [20, 10, 500],
                            [10, 0, 500]
                        ]
                    ]
                },
                { type: "Point", coordinates: [0, 5] }
            ]
        });
        expect(camera).toEqual({ west: -2, south: -1, east: 22, north: 11 });
    });

    it("stays within the valid longitudes and latitudes", () => {
        expect(
            getGeoJsonCamera(collection(point(-180, -90), point(180, 90)))
        ).toEqual({ west: -180, south: -90, east: 180, north: 90 });
    });

    it.each([undefined, null, {}, { type: "Feature", geometry: null }])(
        "returns undefined for %p",
        (geoJson) => {
            expect(getGeoJsonCamera(geoJson)).toBeUndefined();
        }
    );
});
