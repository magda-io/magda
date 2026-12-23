import { AspectQuery, AspectQueryOperators } from "api-clients/RegistryApis";
import { AGENT_SKILL_SHARE_GROUP_RESOURCE_URIS } from "./agentSkillShareGroups";

/**
 * Aspect queries for an access group list.
 *
 * A keyword matches the name, description or keywords (OR). Agent Skill share
 * groups are always left out by their resource type (AND).
 */
export function accessGroupListAspectQueries(keyword: string): AspectQuery[] {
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
    return aspectQueries;
}
