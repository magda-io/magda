jest.mock("api-clients/RegistryApis", () =>
    jest.requireActual("./testAspectQuery")
);

// eslint-disable-next-line import/first
import { accessGroupListAspectQueries } from "./accessGroupListQueries";
// eslint-disable-next-line import/first
import { isAgentSkillShareGroup } from "./agentSkillShareGroups";

function describeQueries(keyword: string): string[] {
    return accessGroupListAspectQueries(keyword).map(
        (q) => `${q.path}${q.operator}${q.value}|${q.isAndQuery}`
    );
}

const EXCLUDE_SHARE_GROUPS = [
    "access-group-details.resourceUri:!object/agentSkill/user|true",
    "access-group-details.resourceUri:!object/agentSkill/system|true"
];

describe("accessGroupListAspectQueries", () => {
    it("always leaves out both Agent Skill resource types with AND queries", () => {
        expect(describeQueries("")).toEqual(EXCLUDE_SHARE_GROUPS);
    });

    it("matches a trimmed keyword on name, description or keywords (OR), alongside the exclusion", () => {
        expect(describeQueries("  farm ")).toEqual([
            "access-group-details.name:?%farm%|false",
            "access-group-details.description:?%farm%|false",
            "access-group-details.keywords:<|farm|false",
            ...EXCLUDE_SHARE_GROUPS
        ]);
    });
});

describe("isAgentSkillShareGroup", () => {
    it("is true only for the Agent Skill resource types", () => {
        expect(
            isAgentSkillShareGroup({ resourceUri: "object/agentSkill/user" })
        ).toBe(true);
        expect(
            isAgentSkillShareGroup({ resourceUri: "object/agentSkill/system" })
        ).toBe(true);
        expect(isAgentSkillShareGroup({ resourceUri: "object/record" })).toBe(
            false
        );
        expect(isAgentSkillShareGroup({})).toBe(false);
        expect(isAgentSkillShareGroup(undefined)).toBe(false);
    });
});
