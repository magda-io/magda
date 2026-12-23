import { AspectQuery, AspectQueryOperators } from "api-clients/RegistryApis";

/**
 * Access groups of these resource types share one published Agent Skill.
 * Agent Services creates and manages them (from each skill's sharing
 * settings); the access group pages can't manage them.
 */
export const AGENT_SKILL_SHARE_GROUP_RESOURCE_URIS = [
    "object/agentSkill/user",
    "object/agentSkill/system"
];

export function isAgentSkillShareGroup(group?: Record<string, any>): boolean {
    return AGENT_SKILL_SHARE_GROUP_RESOURCE_URIS.includes(group?.resourceUri);
}

/**
 * Aspect queries for an access group list.
 *
 * A keyword matches the name, description or keywords (OR). Unless
 * `showAgentSkillShareGroups` is set, Agent Skill share groups are left out by
 * their resource type (AND).
 */
export function accessGroupListAspectQueries(
    keyword: string,
    showAgentSkillShareGroups: boolean
): AspectQuery[] {
    const aspectQueries: AspectQuery[] = [];
    keyword = keyword.trim();
    if (keyword) {
        aspectQueries.push(
            new AspectQuery(
                "access-group-details.name",
                AspectQueryOperators.patternMatch,
                `%${keyword}%`,
                false
            ),
            new AspectQuery(
                "access-group-details.description",
                AspectQueryOperators.patternMatch,
                `%${keyword}%`,
                false
            ),
            new AspectQuery(
                "access-group-details.keywords",
                AspectQueryOperators.arrayContains,
                `${keyword}`,
                false
            )
        );
    }
    if (!showAgentSkillShareGroups) {
        aspectQueries.push(
            ...AGENT_SKILL_SHARE_GROUP_RESOURCE_URIS.map(
                (resourceUri) =>
                    new AspectQuery(
                        "access-group-details.resourceUri",
                        AspectQueryOperators["!="],
                        resourceUri,
                        true
                    )
            )
        );
    }
    return aspectQueries;
}
