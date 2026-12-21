package storage.object

storagePermission(operationUri, owner, org) = {
	"id": "8f6b3c1e-1c4b-4c0e-9d2b-7a3f2f6c9a10",
	"name": "Storage Object Permission",
	"resourceUri": "storage/object",
	"userOwnershipConstraint": owner,
	"orgUnitOwnershipConstraint": org,
	"preAuthorisedConstraint": false,
	"allowExemption": false,
	"operations": [{"uri": operationUri}],
}

ownerConstraintUser(userId, operationUri) = user {
	user := {
		"id": userId,
		"permissions": [storagePermission(operationUri, true, false)],
		"managingOrgUnitIds": [],
	}
}

storageReader(userId, owner, org, managingOrgUnitIds) = {
	"id": userId,
	"permissions": [storagePermission("storage/object/read", owner, org)],
	"managingOrgUnitIds": managingOrgUnitIds,
}

test_allow_owner_constraint_read_own_object {
	allow with input as {
		"operationUri": "storage/object/read",
		"user": ownerConstraintUser("user-a", "storage/object/read"),
		"storage": {"object": {
			"bucketName": "magda-datasets",
			"name": "ds-1/dist-1/data.csv",
			"ownerId": "user-a",
		}},
	}
}

test_not_allow_owner_constraint_read_other_users_object {
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": ownerConstraintUser("user-b", "storage/object/read"),
		"storage": {"object": {
			"bucketName": "magda-datasets",
			"name": "ds-1/dist-1/data.csv",
			"ownerId": "user-a",
		}},
	}
}

test_not_allow_owner_constraint_read_object_without_owner {
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": ownerConstraintUser("user-a", "storage/object/read"),
		"storage": {"object": {
			"bucketName": "magda-datasets",
			"name": "ds-1/dist-1/data.csv",
		}},
	}
}

test_allow_owner_constraint_upload_own_object {
	allow with input as {
		"operationUri": "storage/object/upload",
		"user": ownerConstraintUser("user-a", "storage/object/upload"),
		"storage": {"object": {
			"bucketName": "magda-datasets",
			"name": "ds-1/dist-1/data.csv",
			"ownerId": "user-a",
			"size": 1024,
		}},
	}
}

test_not_allow_owner_constraint_upload_other_users_object {
	not allow with input as {
		"operationUri": "storage/object/upload",
		"user": ownerConstraintUser("user-b", "storage/object/upload"),
		"storage": {"object": {
			"bucketName": "magda-datasets",
			"name": "ds-1/dist-1/data.csv",
			"ownerId": "user-a",
			"size": 1024,
		}},
	}
}

test_allow_owner_constraint_delete_own_object {
	allow with input as {
		"operationUri": "storage/object/delete",
		"user": ownerConstraintUser("user-a", "storage/object/delete"),
		"storage": {"object": {
			"bucketName": "magda-datasets",
			"name": "ds-1/dist-1/data.csv",
			"ownerId": "user-a",
		}},
	}
}

test_not_allow_owner_constraint_delete_other_users_object {
	not allow with input as {
		"operationUri": "storage/object/delete",
		"user": ownerConstraintUser("user-b", "storage/object/delete"),
		"storage": {"object": {
			"bucketName": "magda-datasets",
			"name": "ds-1/dist-1/data.csv",
			"ownerId": "user-a",
		}},
	}
}

system_skill := {
	"id": "agent-skill-system-useful-skill",
	"name": "system-useful-skill",
	"agent-skill": {
		"name": "system-useful-skill",
		"type": "system",
		"createdBy": "00000000-0000-4000-8000-000000000456",
		"updatedBy": "00000000-0000-4000-8000-000000000456",
		"archiveKey": "agent-services/skills/system-skills/agent-skill-system-useful-skill.zip",
	},
	"access-control": {
		"ownerId": "00000000-0000-4000-8000-000000000456",
		"constraintExemption": true,
		"preAuthorisedPermissionIds": ["00000000-0000-4000-8000-000000000777"],
	},
}

system_pre_authorised_reader := {
	"id": "00000000-0000-4000-8000-000000000123",
	"permissions": [{
		"id": "00000000-0000-4000-8000-000000000777",
		"resourceUri": "object/agentSkill/system",
		"userOwnershipConstraint": false,
		"orgUnitOwnershipConstraint": false,
		"preAuthorisedConstraint": true,
		"allowExemption": true,
		"operations": [{"uri": "object/agentSkill/system/read"}],
	}],
}

system_publisher(operation) = {
	"id": "00000000-0000-4000-8000-000000000123",
	"permissions": [{
		"id": "00000000-0000-4000-8000-000000000778",
		"resourceUri": "object/agentSkill/system",
		"userOwnershipConstraint": false,
		"orgUnitOwnershipConstraint": false,
		"preAuthorisedConstraint": false,
		"allowExemption": false,
		"operations": [{"uri": sprintf("object/agentSkill/system/%s", [operation])}],
	}],
}

linked_system_object := {
	"bucketName": "magda-datasets",
	"name": "agent-services/skills/system-skills/agent-skill-system-useful-skill.zip",
	"ownerId": "00000000-0000-4000-8000-000000000456",
	"recordId": "agent-skill-system-useful-skill",
	"size": 1024,
	"exists": true,
}

user_skill_owner := "00000000-0000-4000-8000-000000000456"

user_skill_reader := "00000000-0000-4000-8000-000000000123"

user_skill_record_id := "agent-skill-00000000-0000-4000-8000-000000000456-useful-skill"

user_skill_key := "agent-services/skills/user-skills/00000000-0000-4000-8000-000000000456/agent-skill-00000000-0000-4000-8000-000000000456-useful-skill.zip"

user_skill_permission_id := "00000000-0000-4000-8000-000000000779"

user_skill := {
	"id": user_skill_record_id,
	"name": "useful-skill",
	"agent-skill": {
		"name": "useful-skill",
		"type": "user",
		"userId": user_skill_owner,
		"createdBy": user_skill_owner,
		"updatedBy": user_skill_owner,
		"archiveKey": user_skill_key,
	},
	"access-control": {
		"ownerId": user_skill_owner,
		"preAuthorisedPermissionIds": [user_skill_permission_id],
	},
}

linked_user_object := {
	"bucketName": "magda-datasets",
	"name": user_skill_key,
	"ownerId": user_skill_owner,
	"recordId": user_skill_record_id,
	"size": 1024,
	"exists": true,
}

user_owner_reader := {
	"id": user_skill_owner,
	"permissions": [{
		"id": "00000000-0000-4000-8000-000000000780",
		"resourceUri": "object/agentSkill/user",
		"userOwnershipConstraint": true,
		"orgUnitOwnershipConstraint": false,
		"preAuthorisedConstraint": false,
		"allowExemption": false,
		"operations": [{"uri": "object/agentSkill/user/read"}],
	}],
}

user_shared_reader := {
	"id": user_skill_reader,
	"permissions": [{
		"id": user_skill_permission_id,
		"resourceUri": "object/agentSkill/user",
		"userOwnershipConstraint": false,
		"orgUnitOwnershipConstraint": false,
		"preAuthorisedConstraint": true,
		"allowExemption": true,
		"operations": [{"uri": "object/agentSkill/user/read"}],
	}],
}

system_exemption_reader := {
	"id": user_skill_reader,
	"permissions": [{
		"id": "00000000-0000-4000-8000-000000000781",
		"resourceUri": "object/agentSkill/system",
		"userOwnershipConstraint": false,
		"orgUnitOwnershipConstraint": true,
		"preAuthorisedConstraint": false,
		"allowExemption": true,
		"operations": [{"uri": "object/agentSkill/system/read"}],
	}],
	"managingOrgUnitIds": [],
}

test_linked_skill_storage_key_must_match_archive_key {
	mismatched := object.union(linked_system_object, {"name": "other.zip"})
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": system_pre_authorised_reader,
		"storage": {"object": mismatched},
		"object": {"record": system_skill},
	}
}

test_linked_skill_storage_owner_must_match_record_owner {
	mismatched := object.union(linked_system_object, {"ownerId": "00000000-0000-4000-8000-000000000999"})
	not allow with input as {
		"operationUri": "storage/object/upload",
		"user": system_publisher("update"),
		"storage": {"object": mismatched},
		"object": {"record": system_skill},
	}
}

test_linked_storage_read_honours_typed_skill_preauthorisation {
	allow with input as {
		"operationUri": "storage/object/read",
		"user": system_pre_authorised_reader,
		"storage": {"object": linked_system_object},
		"object": {"record": system_skill},
	}
}

test_linked_storage_read_denies_unrelated_typed_permission {
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": object.union(system_pre_authorised_reader, {"permissions": [object.union(system_pre_authorised_reader.permissions[0], {"id": "00000000-0000-4000-8000-000000000999", "allowExemption": false})]}),
		"storage": {"object": linked_system_object},
		"object": {"record": system_skill},
	}
}

# Unconstrained Storage permissions are deliberate grants to trusted users
test_reserved_skill_read_allows_unconstrained_storage_read {
	reader := storageReader(user_skill_reader, false, false, [])
	allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": linked_user_object},
		"object": {"record": user_skill},
	}
}

test_reserved_skill_read_denies_matching_storage_owner_read {
	reader := storageReader(user_skill_owner, true, false, [])
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": linked_user_object},
		"object": {"record": user_skill},
	}
}

test_reserved_skill_read_denies_matching_storage_org_read {
	reader := storageReader(user_skill_reader, false, true, ["org-1"])
	object_with_org := object.union(linked_user_object, {"orgUnitId": "org-1"})
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": object_with_org},
		"object": {"record": user_skill},
	}
}

test_reserved_skill_read_denies_storage_org_read_when_org_missing {
	reader := storageReader(user_skill_reader, false, true, ["org-1"])
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": linked_user_object},
		"object": {"record": user_skill},
	}
}

test_reserved_skill_read_denies_storage_org_read_when_org_empty {
	reader := storageReader(user_skill_reader, false, true, ["org-1"])
	object_with_empty_org := object.union(linked_user_object, {"orgUnitId": ""})
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": object_with_empty_org},
		"object": {"record": user_skill},
	}
}

test_reserved_skill_read_denies_generic_linked_record_read {
	ordinary_record := {"id": user_skill_record_id, "access-control": {"ownerId": user_skill_owner}}
	generic_record_reader := {
		"id": user_skill_reader,
		"permissions": [{
			"id": "00000000-0000-4000-8000-000000000782",
			"resourceUri": "object/record",
			"userOwnershipConstraint": false,
			"orgUnitOwnershipConstraint": false,
			"preAuthorisedConstraint": false,
			"allowExemption": false,
			"operations": [{"uri": "object/record/read"}],
		}],
	}

	not allow with input as {
		"operationUri": "storage/object/read",
		"user": generic_record_reader,
		"storage": {"object": linked_user_object},
		"object": {"record": ordinary_record},
	}
}

test_user_skill_owner_can_read_reserved_archive {
	allow with input as {
		"operationUri": "storage/object/read",
		"user": user_owner_reader,
		"storage": {"object": linked_user_object},
		"object": {"record": user_skill},
	}
}

test_explicitly_shared_user_can_read_reserved_archive {
	allow with input as {
		"operationUri": "storage/object/read",
		"user": user_shared_reader,
		"storage": {"object": linked_user_object},
		"object": {"record": user_skill},
	}
}

test_public_system_skill_remains_readable_to_exemption_reader {
	allow with input as {
		"operationUri": "storage/object/read",
		"user": system_exemption_reader,
		"storage": {"object": linked_system_object},
		"object": {"record": system_skill},
	}
}

test_reserved_skill_read_requires_existing_object {
	missing := object.union(linked_user_object, {"exists": false})
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": user_owner_reader,
		"storage": {"object": missing},
		"object": {"record": user_skill},
	}
}

test_reserved_skill_read_requires_registry_record {
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": user_owner_reader,
		"storage": {"object": linked_user_object},
	}
}

test_reserved_skill_read_requires_matching_record_id {
	mismatched := object.union(linked_user_object, {"recordId": "different-record"})
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": user_owner_reader,
		"storage": {"object": mismatched},
		"object": {"record": user_skill},
	}
}

test_reserved_skill_read_requires_matching_archive_key {
	mismatched := object.union(linked_user_object, {"name": "agent-services/skills/user-skills/wrong.zip"})
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": user_owner_reader,
		"storage": {"object": mismatched},
		"object": {"record": user_skill},
	}
}

# Agent Services uploads archives with its internal session, so an archive's
# Storage owner isn't the publication owner.
test_reserved_skill_read_does_not_require_matching_storage_owner {
	internally_owned := object.union(linked_user_object, {"ownerId": "00000000-0000-4000-8000-000000000000"})
	allow with input as {
		"operationUri": "storage/object/read",
		"user": user_owner_reader,
		"storage": {"object": internally_owned},
		"object": {"record": user_skill},
	}
}

test_agent_skill_prefix_lookalike_retains_generic_read_semantics {
	reader := storageReader(user_skill_reader, false, false, [])
	allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": {
			"name": "agent-services/skills/user-skills-lookalike/file.zip",
			"exists": true,
		}},
	}
}

# An org unit constrained Storage read only covers objects whose own `orgUnitId`
# is in the user's org unit sub tree. An object with no org unit isn't readable
# through it: a linked object follows its record, and a standalone one is
# readable by admins and unconstrained grants only.

test_org_unit_read_allows_object_in_managed_org_unit {
	reader := storageReader(user_skill_reader, false, true, ["org-1", "org-1-child"])
	allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": {"name": "datasets/example/data.csv", "orgUnitId": "org-1-child", "exists": true}},
	}
}

test_org_unit_read_denies_object_in_other_org_unit {
	reader := storageReader(user_skill_reader, false, true, ["org-1"])
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": {"name": "datasets/example/data.csv", "orgUnitId": "org-2", "exists": true}},
	}
}

test_org_unit_read_denies_standalone_object_without_org_unit {
	reader := storageReader(user_skill_reader, false, true, ["org-1"])
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": {"name": "standalone/data.csv", "exists": true}},
	}
}

test_org_unit_read_denies_standalone_object_with_empty_org_unit {
	reader := storageReader(user_skill_reader, false, true, ["org-1"])
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": {"name": "standalone/data.csv", "orgUnitId": "", "exists": true}},
	}
}

# Uploads don't set an org unit on the object, so this is how a file of a draft
# or private dataset looks: the record decides.
test_org_unit_read_denies_linked_object_without_org_unit_when_record_unreadable {
	reader := storageReader(user_skill_reader, false, true, ["org-1"])
	not allow with input as {
		"operationUri": "storage/object/read",
		"user": reader,
		"storage": {"object": {"name": "ds-1/dist-1/data.csv", "recordId": "dist-1", "exists": true}},
		"object": {"record": draft_distribution},
	}
}

recordPermission(id, resourceUri, operationUri, org, preAuthorised, allowExemption) = {
	"id": id,
	"resourceUri": resourceUri,
	"userOwnershipConstraint": false,
	"orgUnitOwnershipConstraint": org,
	"preAuthorisedConstraint": preAuthorised,
	"allowExemption": allowExemption,
	"operations": [{"uri": operationUri}],
}

# The built-in published distribution read: org unit constrained, honours exemption.
published_distribution_reader := {
	"id": "00000000-0000-4000-8000-000000000201",
	"permissions": [recordPermission("00000000-0000-4000-8000-000000000301", "object/distribution/published", "object/distribution/published/read", true, false, true)],
	"managingOrgUnitIds": ["org-1"],
}

access_group_permission_id := "00000000-0000-4000-8000-000000000302"

# An access group's members hold a pre-authorised generic record permission.
access_group_member := {
	"id": "00000000-0000-4000-8000-000000000202",
	"permissions": [recordPermission(access_group_permission_id, "object/record", "object/record/read", false, true, false)],
	"managingOrgUnitIds": ["org-1"],
}

distribution_record(accessControl, state) = {
	"id": "dist-1",
	"dcat-distribution-strings": {"title": "data.csv"},
	"publishing": {"state": state},
	"access-control": accessControl,
}

draft_distribution := distribution_record({"ownerId": "someone-else"}, "draft")

linked_object_input(user, record) = {
	"operationUri": "storage/object/read",
	"user": user,
	"storage": {"object": {"name": "ds-1/dist-1/data.csv", "recordId": record.id, "exists": true}},
	"object": {"record": record},
}

test_linked_object_readable_through_published_distribution_without_org_unit {
	allow with input as linked_object_input(published_distribution_reader, distribution_record({"ownerId": "someone-else"}, "published"))
}

test_linked_object_readable_through_exempt_published_distribution {
	allow with input as linked_object_input(published_distribution_reader, distribution_record({"ownerId": "someone-else", "orgUnitId": "org-2", "constraintExemption": true}, "published"))
}

test_linked_object_not_readable_through_published_distribution_in_other_org_unit {
	not allow with input as linked_object_input(published_distribution_reader, distribution_record({"ownerId": "someone-else", "orgUnitId": "org-2"}, "published"))
}

test_linked_object_not_readable_through_draft_distribution_without_org_unit {
	not allow with input as linked_object_input(published_distribution_reader, draft_distribution)
}

test_linked_object_readable_by_access_group_member {
	allow with input as linked_object_input(access_group_member, distribution_record({"ownerId": "someone-else", "orgUnitId": "org-2", "preAuthorisedPermissionIds": [access_group_permission_id]}, "published"))
}

# Agent Skill archives are written by Agent Services only (as an admin), admins
# and unconstrained grants.

power_user(operation) = {
	"id": "00000000-0000-4000-8000-000000000999",
	"permissions": [{
		"id": "00000000-0000-4000-8000-000000000790",
		"resourceUri": "object/record",
		"userOwnershipConstraint": false,
		"orgUnitOwnershipConstraint": false,
		"preAuthorisedConstraint": false,
		"allowExemption": false,
		"operations": [{"uri": sprintf("object/record/%s", [operation])}],
	}],
}

unconstrainedStorageUser(operationUri) = {
	"id": "00000000-0000-4000-8000-000000000998",
	"permissions": [storagePermission(operationUri, false, false)],
	"managingOrgUnitIds": [],
}

test_owner_constrained_storage_grants_cannot_write_reserved_skill_archive {
	not allow with input as {
		"operationUri": "storage/object/upload",
		"user": ownerConstraintUser(user_skill_owner, "storage/object/upload"),
		"storage": {"object": linked_user_object},
		"object": {"record": user_skill},
	}

	not allow with input as {
		"operationUri": "storage/object/delete",
		"user": ownerConstraintUser(user_skill_owner, "storage/object/delete"),
		"storage": {"object": linked_user_object},
		"object": {"record": user_skill},
	}
}

test_org_unit_constrained_storage_grants_cannot_write_reserved_skill_archive {
	object_in_org := object.union(linked_user_object, {"orgUnitId": "org-1"})
	user := {
		"id": user_skill_owner,
		"permissions": [storagePermission("storage/object/upload", false, true)],
		"managingOrgUnitIds": ["org-1"],
	}

	not allow with input as {
		"operationUri": "storage/object/upload",
		"user": user,
		"storage": {"object": object_in_org},
		"object": {"record": user_skill},
	}
}

test_unconstrained_storage_grants_can_read_and_write_reserved_skill_archive {
	allow with input as {
		"operationUri": "storage/object/upload",
		"user": unconstrainedStorageUser("storage/object/upload"),
		"storage": {"object": linked_user_object},
		"object": {"record": user_skill},
	}

	allow with input as {
		"operationUri": "storage/object/delete",
		"user": unconstrainedStorageUser("storage/object/delete"),
		"storage": {"object": linked_user_object},
		"object": {"record": user_skill},
	}

	allow with input as {
		"operationUri": "storage/object/read",
		"user": unconstrainedStorageUser("storage/object/read"),
		"storage": {"object": linked_user_object},
		"object": {"record": user_skill},
	}
}

test_typed_agent_skill_grants_cannot_write_archive_directly {
	new_object := object.union(linked_system_object, {"exists": false})
	not allow with input as {
		"operationUri": "storage/object/upload",
		"user": system_publisher("create"),
		"storage": {"object": new_object},
		"object": {"record": system_skill},
	}

	not allow with input as {
		"operationUri": "storage/object/upload",
		"user": system_publisher("update"),
		"storage": {"object": linked_system_object},
		"object": {"record": system_skill},
	}

	not allow with input as {
		"operationUri": "storage/object/delete",
		"user": system_publisher("delete"),
		"storage": {"object": linked_system_object},
		"object": {"record": system_skill},
	}
}

test_unconstrained_generic_record_grant_can_replace_linked_archive {
	allow with input as {
		"operationUri": "storage/object/upload",
		"user": power_user("update"),
		"storage": {"object": linked_system_object},
		"object": {"record": system_skill},
	}
}

test_create_only_grant_cannot_replace_existing_linked_archive {
	not allow with input as {
		"operationUri": "storage/object/upload",
		"user": power_user("create"),
		"storage": {"object": linked_system_object},
		"object": {"record": system_skill},
	}
}

test_create_only_grant_can_upload_new_linked_archive {
	allow with input as {
		"operationUri": "storage/object/upload",
		"user": power_user("create"),
		"storage": {"object": object.union(linked_system_object, {"exists": false})},
		"object": {"record": system_skill},
	}
}

test_create_and_update_only_grants_cannot_delete_existing_linked_archive {
	not allow with input as {
		"operationUri": "storage/object/delete",
		"user": power_user("create"),
		"storage": {"object": linked_system_object},
		"object": {"record": system_skill},
	}

	not allow with input as {
		"operationUri": "storage/object/delete",
		"user": power_user("update"),
		"storage": {"object": linked_system_object},
		"object": {"record": system_skill},
	}
}

test_delete_grant_can_delete_existing_linked_archive {
	allow with input as {
		"operationUri": "storage/object/delete",
		"user": power_user("delete"),
		"storage": {"object": linked_system_object},
		"object": {"record": system_skill},
	}
}

test_reserved_object_cannot_be_linked_to_other_records {
	# e.g. planting an object at a reserved key through a record the user can update
	dataset := {"id": "my-dataset", "access-control": {"ownerId": user_skill_owner}}
	planted := object.union(linked_user_object, {"recordId": "my-dataset", "exists": false})
	record_owner := {
		"id": user_skill_owner,
		"permissions": [{
			"id": "00000000-0000-4000-8000-000000000791",
			"resourceUri": "object/record",
			"userOwnershipConstraint": true,
			"orgUnitOwnershipConstraint": false,
			"preAuthorisedConstraint": false,
			"allowExemption": false,
			"operations": [{"uri": "object/record/create"}, {"uri": "object/record/update"}],
		}],
		"managingOrgUnitIds": [],
	}

	not allow with input as {
		"operationUri": "storage/object/upload",
		"user": record_owner,
		"storage": {"object": planted},
		"object": {"record": dataset},
	}
}
