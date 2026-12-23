jest.mock("api-clients/RegistryApis", () =>
    jest.requireActual("./testAspectQuery")
);

// eslint-disable-next-line import/first
import {
    accessGroupListAspectQueries,
    isAgentSkillShareGroup
} from "./accessGroupListQueries";

function describeQueries(keyword: string, show: boolean): string[] {
    return accessGroupListAspectQueries(keyword, show).map(
        (q) => `${q.path}${q.operator}${q.value}|${q.isAndQuery}`
    );
}

const EXCLUDE_SHARE_GROUPS = [
    "access-group-details.resourceUri:!object/agentSkill/user|true",
    "access-group-details.resourceUri:!object/agentSkill/system|true"
];

describe("accessGroupListAspectQueries", () => {
    it("leaves out both Agent Skill resource types with AND queries unless asked to show them", () => {
        expect(describeQueries("", false)).toEqual(EXCLUDE_SHARE_GROUPS);
        expect(describeQueries("", true)).toEqual([]);
    });

    it("matches a trimmed keyword on name, description or keywords (OR), alongside the exclusion", () => {
        expect(describeQueries("  farm ", false)).toEqual([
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
