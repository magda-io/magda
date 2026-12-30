interface Rectangle {
    west: number;
    south: number;
    east: number;
    north: number;
}

const ITEM_ID = "my-data-id";
/** Space around the data, as a share of its size. */
const PADDING_RATIO = 0.1;
/** Smallest space around the data in degrees, so that a single point isn't zoomed in to the maximum. */
const MIN_PADDING = 0.05;

/** Calls `visit` with every position (`[lon, lat, ...]`) of a GeoJSON `coordinates` array. */
function visitPositions(
    coordinates: any,
    visit: (lon: number, lat: number) => void
) {
    if (!Array.isArray(coordinates)) return;
    if (Number.isFinite(coordinates[0]) && Number.isFinite(coordinates[1])) {
        visit(coordinates[0], coordinates[1]);
        return;
    }
    coordinates.forEach((item) => visitPositions(item, visit));
}

function visitGeoJson(geoJson: any, visit: (lon: number, lat: number) => void) {
    if (!geoJson || typeof geoJson !== "object") return;
    if (Array.isArray(geoJson.features)) {
        geoJson.features.forEach((item) => visitGeoJson(item, visit));
    } else if (Array.isArray(geoJson.geometries)) {
        geoJson.geometries.forEach((item) => visitGeoJson(item, visit));
    } else if (geoJson.geometry) {
        visitGeoJson(geoJson.geometry, visit);
    } else {
        visitPositions(geoJson.coordinates, visit);
    }
}

/** The padded extent of the GeoJSON data, or `undefined` if it has no coordinates. */
export function getGeoJsonCamera(geoJson: any): Rectangle | undefined {
    let west = Infinity;
    let south = Infinity;
    let east = -Infinity;
    let north = -Infinity;
    visitGeoJson(geoJson, (lon, lat) => {
        west = Math.min(west, lon);
        south = Math.min(south, lat);
        east = Math.max(east, lon);
        north = Math.max(north, lat);
    });
    if (west > east) return undefined;

    const lonPadding = Math.max((east - west) * PADDING_RATIO, MIN_PADDING);
    const latPadding = Math.max((north - south) * PADDING_RATIO, MIN_PADDING);
    return {
        west: Math.max(west - lonPadding, -180),
        south: Math.max(south - latPadding, -90),
        east: Math.min(east + lonPadding, 180),
        north: Math.min(north + latPadding, 90)
    };
}

/**
 * Build the start data that shows GeoJSON data in `magda-preview-map` 2.x (TerriaJS 8).
 *
 * TerriaJS 8 rejects the whole catalog when an item has TerriaJS 7 properties (`data`, `isEnabled` or
 * `zoomOnEnable`): the item is enabled by listing it in `workbench` and zoomed to with `initialCamera`.
 */
export function createGeoJsonStartData(geoJson: any) {
    const initialCamera = getGeoJsonCamera(geoJson);
    return {
        initSources: [
            {
                homeCamera: {
                    north: -8,
                    east: 158,
                    south: -45,
                    west: 109
                },
                ...(initialCamera ? { initialCamera } : {}),
                baseMapName: "Positron (Light)",
                catalog: [
                    {
                        type: "geojson",
                        id: ITEM_ID,
                        name: "my query data points",
                        geoJsonData: geoJson
                    }
                ],
                workbench: [ITEM_ID]
            }
        ]
    };
}
