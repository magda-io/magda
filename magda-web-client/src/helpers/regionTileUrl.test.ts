import {
    resolveRegionTileUrl,
    resolveRegionMappingUrls
} from "./regionTileUrl";

describe("resolveRegionTileUrl", () => {
    const api = "https://api.example.com/magda/api/v0/search/region-types";

    it("resolves a same-origin path against the API origin", () => {
        expect(
            resolveRegionTileUrl(
                "/magda/api/v0/region-tiles/SA2_2021/{z}/{x}/{y}",
                api
            )
        ).toBe(
            "https://api.example.com/magda/api/v0/region-tiles/SA2_2021/{z}/{x}/{y}"
        );
    });

    it("keeps the placeholders unescaped", () => {
        const url = resolveRegionTileUrl(
            "/api/v0/region-tiles/STE_2021/{z}/{x}/{y}",
            "http://localhost:6107/api/v0/search/region-types"
        ) as string;
        expect(url).toContain("{z}/{x}/{y}");
        expect(url).not.toContain("%7B");
        expect(
            url
                .replace("{z}", "12")
                .replace("{x}", "3766")
                .replace("{y}", "2459")
        ).toBe(
            "http://localhost:6107/api/v0/region-tiles/STE_2021/12/3766/2459"
        );
    });

    it("leaves absolute, protocol-relative and other templates unchanged", () => {
        [
            "https://tiles.magda.io/SA2_2021/{z}/{x}/{y}.pbf",
            "//tiles.example.com/SA2_2021/{z}/{x}/{y}",
            "tiles/SA2_2021/{z}/{x}/{y}",
            "",
            undefined,
            null,
            42
        ].forEach((server) =>
            expect(resolveRegionTileUrl(server, api)).toBe(server)
        );
    });

    it("leaves the path unchanged when the API URL has no usable origin", () => {
        expect(resolveRegionTileUrl("/a/{z}/{x}/{y}", "not a url")).toBe(
            "/a/{z}/{x}/{y}"
        );
    });
});

describe("resolveRegionMappingUrls", () => {
    it("resolves every region's server and keeps everything else", () => {
        const json = {
            comments: "x",
            regionWmsMap: {
                STE: {
                    layerName: "STE_2021",
                    server: "/api/v0/region-tiles/STE_2021/{z}/{x}/{y}",
                    regionProp: "STATE_CODE_2021"
                },
                OLD: {
                    layerName: "FID_STE_2011_AUST",
                    server:
                        "https://tiles.magda.io/FID_STE_2011_AUST/{z}/{x}/{y}.pbf"
                }
            }
        };
        const out = resolveRegionMappingUrls(
            json,
            "https://tenant1.example.com/api/v0/search/region-types"
        );
        expect(out).toEqual({
            comments: "x",
            regionWmsMap: {
                STE: {
                    layerName: "STE_2021",
                    server:
                        "https://tenant1.example.com/api/v0/region-tiles/STE_2021/{z}/{x}/{y}",
                    regionProp: "STATE_CODE_2021"
                },
                OLD: json.regionWmsMap.OLD
            }
        });
        expect(Object.keys(out.regionWmsMap)).toEqual(["STE", "OLD"]);
        // the input isn't changed
        expect(json.regionWmsMap.STE.server).toBe(
            "/api/v0/region-tiles/STE_2021/{z}/{x}/{y}"
        );
    });

    it("returns a response without regionWmsMap unchanged", () => {
        const json = { comments: "x" };
        expect(resolveRegionMappingUrls(json, "https://a.example.com/")).toBe(
            json
        );
    });
});
