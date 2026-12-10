import ServerError from "@magda/typescript-common/dist/ServerError.js";
import errorMessageOf from "./errorMessageOf";

describe("errorMessageOf", () => {
    it("returns the `errorMessage` of an Authorization API error response", () => {
        const e = new ServerError(
            JSON.stringify({
                isError: true,
                errorCode: 503,
                errorMessage: "Try again shortly."
            }),
            503
        );
        expect(errorMessageOf(e)).toBe("Try again shortly.");
    });

    it("falls back to the error itself for other errors", () => {
        const e = new Error("Not authorized");
        expect(errorMessageOf(e)).toBe(`${e}`);
        expect(errorMessageOf(new Error("{}"))).toBe("Error: {}");
    });
});
