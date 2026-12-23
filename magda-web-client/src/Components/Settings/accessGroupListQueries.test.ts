jest.mock("api-clients/RegistryApis", () =>
    jest.requireActual("./testAspectQuery")
);

// eslint-disable-next-line import/first
import {
    accessGroupListAspectQueries,
    AGENT_SKILL_SHARE_KEYWORD
} from "./accessGroupListQueries";

function describeQueries(keyword: string, show: boolean): string[] {
    return accessGroupListAspectQueries(keyword, show).map(
        (q) => `${q.path}${q.operator}${q.value}|${q.isAndQuery}`
    );
}

describe("accessGroupListAspectQueries", () => {
    it("uses Agent Services' share keyword", () => {
        expect(AGENT_SKILL_SHARE_KEYWORD).toBe("agent-skill-share");
    });

    it("leaves out share groups with an AND query unless asked to show them", () => {
        expect(describeQueries("", false)).toEqual([
            "access-group-details.keywords:!<|agent-skill-share|true"
        ]);
        expect(describeQueries("", true)).toEqual([]);
    });

    it("matches a trimmed keyword on title, description or keywords (OR), alongside the exclusion", () => {
        expect(describeQueries("  farm ", false)).toEqual([
            "access-group-details.title:?%farm%|false",
            "access-group-details.description:?%farm%|false",
            "access-group-details.keywords:<|farm|false",
            "access-group-details.keywords:!<|agent-skill-share|true"
        ]);
    });
});
