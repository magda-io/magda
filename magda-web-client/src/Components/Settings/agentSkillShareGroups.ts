/**
 * Access groups of these resource types share one published Agent Skill.
 * Agent Services creates and manages them (from each skill's sharing
 * settings), so the general-purpose access group pages never show them.
 */
export const AGENT_SKILL_SHARE_GROUP_RESOURCE_URIS = [
    "object/agentSkill/user",
    "object/agentSkill/system"
];

export function isAgentSkillShareGroup(group?: Record<string, any>): boolean {
    return AGENT_SKILL_SHARE_GROUP_RESOURCE_URIS.includes(group?.resourceUri);
}
