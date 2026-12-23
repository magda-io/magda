import { AspectQuery, AspectQueryOperators } from "api-clients/RegistryApis";

/**
 * Agent Services tags every Access Group it creates to share an Agent Skill
 * with this keyword (see magda-agent-manager `skills/access.ts`).
 */
export const AGENT_SKILL_SHARE_KEYWORD = "agent-skill-share";

/**
 * Aspect queries for the access group list.
 *
 * A keyword matches the title, description or keywords (OR). Unless
 * `showAgentSkillShareGroups` is set, Agent Skill share groups are left out
 * (AND). The registry treats a group with no keywords as not containing the
 * keyword, so such a group is still listed.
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
                "access-group-details.title",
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
            new AspectQuery(
                "access-group-details.keywords",
                AspectQueryOperators.arrayNotContains,
                AGENT_SKILL_SHARE_KEYWORD,
                true
            )
        );
    }
    return aspectQueries;
}
