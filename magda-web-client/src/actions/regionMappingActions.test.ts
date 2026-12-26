import fetch from "cross-fetch";
import { fetchRegionMapping } from "./regionMappingActions";
import { actionTypes } from "../constants/ActionTypes";

jest.mock("cross-fetch", () => jest.fn());
jest.mock("../config", () => ({
    config: {
        searchApiBaseUrl: "https://api.example.com/api/v0/search/",
        commonFetchRequestOptions: {}
    }
}));

const mapping = {
    regionWmsMap: {
        SA2: {
            layerName: "SA2_2021",
            server: "/api/v0/region-tiles/SA2_2021/{z}/{x}/{y}"
        },
        OLD: {
            layerName: "FID_SA2_2011_AUST",
            server: "https://tiles.magda.io/FID_SA2_2011_AUST/{z}/{x}/{y}.pbf"
        }
    }
};

async function received(url: string | undefined) {
    (fetch as jest.Mock).mockResolvedValue({
        status: 200,
        url,
        json: async () => mapping
    });
    const dispatch = jest.fn((action) => action);
    await fetchRegionMapping()(dispatch);
    expect(fetch).toHaveBeenCalledWith(
        "https://api.example.com/api/v0/search/region-types",
        {}
    );
    const action = dispatch.mock.calls
        .map(([a]) => a)
        .find((a) => a.type === actionTypes.RECEIVE_REGION_MAPPING);
    return action.json.regionWmsMap;
}

describe("fetchRegionMapping", () => {
    it("resolves tile paths against the URL the mapping came from", async () => {
        const regions = await received(
            "https://api2.example.com/api/v0/search/region-types"
        );
        expect(regions.SA2.server).toBe(
            "https://api2.example.com/api/v0/region-tiles/SA2_2021/{z}/{x}/{y}"
        );
        expect(regions.OLD.server).toBe(mapping.regionWmsMap.OLD.server);
    });

    it("uses the request URL when the response has none", async () => {
        const regions = await received(undefined);
        expect(regions.SA2.server).toBe(
            "https://api.example.com/api/v0/region-tiles/SA2_2021/{z}/{x}/{y}"
        );
    });
});
