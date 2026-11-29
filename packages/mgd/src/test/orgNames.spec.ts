import { expect } from "chai";
import {
    escapeLike,
    escapeRegex,
    isNearMatch,
    normaliseOrgName,
    significantTokens,
    slugify
} from "../orgNames.js";

describe("organisation name matching", () => {
    it("normalises case, '&', punctuation, spacing and a leading 'The'", () => {
        expect(normaliseOrgName("The R&D Group, Pty.")).to.equal(
            "r and d group pty"
        );
        expect(normaliseOrgName("  Bureau   of\tMeteorology ")).to.equal(
            "bureau of meteorology"
        );
    });

    it("treats typos and extra words as near matches", () => {
        expect(isNearMatch("Bureau of Meterology", "Bureau of Meteorology")).to
            .be.true;
        expect(
            isNearMatch(
                "Corella Plains Research Grp",
                "Corella Plains Research"
            )
        ).to.be.true;
    });

    it("doesn't match different organisations, a lone shared word or the same name", () => {
        expect(isNearMatch("Bureau of Statistics", "Bureau of Meteorology")).to
            .be.false;
        expect(isNearMatch("Bureau", "Bureau of Meteorology")).to.be.false;
        // Equal after normalising is an exact match, not a near one.
        expect(
            isNearMatch("The Bureau of Meteorology", "bureau of meteorology")
        ).to.be.false;
    });

    it("slugifies a title", () => {
        expect(slugify("Bureau of Meteorology")).to.equal(
            "bureau-of-meteorology"
        );
        expect(slugify("R&D (Pty) Ltd.")).to.equal("r-and-d-pty-ltd");
    });

    it("keeps only significant tokens for the prefilter", () => {
        expect(
            significantTokens("The Department of Water and Land")
        ).to.deep.equal(["water", "land"]);
    });

    it("escapes regex metacharacters", () => {
        expect(escapeRegex("R&D (Pty) Ltd.")).to.equal("R&D \\(Pty\\) Ltd\\.");
        expect(new RegExp(escapeRegex("a+b?[c]")).test("a+b?[c]")).to.be.true;
    });

    it("escapes LIKE wildcards for an exact case-insensitive lookup", () => {
        expect(escapeLike("50% Group_A \\ Co")).to.equal(
            "50\\% Group\\_A \\\\ Co"
        );
    });
});
