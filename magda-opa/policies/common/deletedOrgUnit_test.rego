package common.deleted_org_unit_test

# #4017: resources keep the id of a deleted org unit (a dangling reference). A deleted org unit is no
# longer in the tree, so it's never in a user's `managingOrgUnitIds` or `orgUnitAncestorIds` (the
# Authorization API computes both from the tree). These tests show that a dangling id:
# - grants nothing through an org unit constrained permission;
# - doesn't count as "no org unit", whose rules let org unit constrained `read` permissions see records;
# while independent grants (unconstrained, owner, pre-authorised, exemption) still apply.
#
# Tree: root > division_a > (team_a, team_b). team_b is an empty leaf that has been deleted.

root := "00000000-0000-4000-8000-000000000001"

division_a := "00000000-0000-4000-8000-000000000002"

team_a := "00000000-0000-4000-8000-000000000003"

deleted_team_b := "00000000-0000-4000-8000-000000000004"

user_id := "00000000-0000-4000-8000-000000000123"

other_user_id := "00000000-0000-4000-8000-000000000456"

pre_authorised_permission_id := "00000000-0000-4000-8000-0000000000dd"

# a manager in division_a, before and after team_b was deleted
managing_before := [division_a, team_a, deleted_team_b]

managing_after := [division_a, team_a]

permission(resource_uri, ops, flags) = p {
	p := object.union({
		"id": "00000000-0000-4000-8000-0000000000aa",
		"resourceUri": resource_uri,
		"userOwnershipConstraint": false,
		"orgUnitOwnershipConstraint": false,
		"preAuthorisedConstraint": false,
		"allowExemption": false,
		"operations": [{"uri": op} | op := ops[_]],
	}, flags)
}

user(permissions, managing_ids) = u {
	u := {
		"id": user_id,
		"roles": [],
		"permissions": permissions,
		"orgUnit": {"id": division_a},
		"managingOrgUnitIds": managing_ids,
		"orgUnitAncestorIds": [root, division_a],
	}
}

# --- generic registry records (`object/record/*`)

record_ops := ["object/record/read", "object/record/update"]

record_org_unit_permission := permission("object/record", record_ops, {"orgUnitOwnershipConstraint": true})

access_control(org_unit_id) = ac {
	ac := {"ownerId": other_user_id, "orgUnitId": org_unit_id}
}

record_input(operation, permissions, managing_ids, ac) = i {
	i := {
		"operationUri": operation,
		"user": user(permissions, managing_ids),
		"object": {"record": {"id": "r1", "access-control": ac}},
	}
}

test_record_scoped_access_through_a_deleted_org_unit_is_revoked {
	# before the deletion, the manager reached team_b's record
	data.object.record.allow with input as record_input("object/record/read", [record_org_unit_permission], managing_before, access_control(deleted_team_b))
	data.object.record.allow with input as record_input("object/record/update", [record_org_unit_permission], managing_before, access_control(deleted_team_b))

	# after it, the dangling id matches nothing
	not data.object.record.allow with input as record_input("object/record/read", [record_org_unit_permission], managing_after, access_control(deleted_team_b))
	not data.object.record.allow with input as record_input("object/record/update", [record_org_unit_permission], managing_after, access_control(deleted_team_b))

	# records of existing org units are unaffected
	data.object.record.allow with input as record_input("object/record/update", [record_org_unit_permission], managing_after, access_control(team_a))
}

test_record_dangling_org_unit_id_is_not_treated_as_no_org_unit {
	# a record with no org unit (absent or "") is readable through an org unit constrained read ...
	data.object.record.allow with input as record_input("object/record/read", [record_org_unit_permission], managing_after, {"ownerId": other_user_id})
	data.object.record.allow with input as record_input("object/record/read", [record_org_unit_permission], managing_after, access_control(""))

	# ... but a record with a dangling org unit id isn't
	not data.object.record.allow with input as record_input("object/record/read", [record_org_unit_permission], managing_after, access_control(deleted_team_b))
}

dangling_ac := access_control(deleted_team_b)

owned_ac := object.union(dangling_ac, {"ownerId": user_id})

shared_ac := object.union(dangling_ac, {"preAuthorisedPermissionIds": [pre_authorised_permission_id]})

exempt_ac := object.union(dangling_ac, {"constraintExemption": true})

record_unconstrained_permission := permission("object/record", record_ops, {})

record_owner_permission := permission("object/record", record_ops, {"userOwnershipConstraint": true})

record_pre_authorised_permission := permission("object/record", record_ops, {"id": pre_authorised_permission_id, "preAuthorisedConstraint": true})

record_exemption_capable_permission := permission("object/record", record_ops, {"orgUnitOwnershipConstraint": true, "allowExemption": true})

test_record_independent_grants_still_apply_to_a_dangling_org_unit_id {
	data.object.record.allow with input as record_input("object/record/update", [record_unconstrained_permission], managing_after, dangling_ac)
	data.object.record.allow with input as record_input("object/record/update", [record_owner_permission], managing_after, owned_ac)
	data.object.record.allow with input as record_input("object/record/read", [record_pre_authorised_permission], managing_after, shared_ac)
	data.object.record.allow with input as record_input("object/record/read", [record_exemption_capable_permission], managing_after, exempt_ac)

	# without the record's own grant conditions, the same permissions get nothing
	not data.object.record.allow with input as record_input("object/record/update", [record_owner_permission], managing_after, dangling_ac)
	not data.object.record.allow with input as record_input("object/record/read", [record_pre_authorised_permission], managing_after, dangling_ac)
	not data.object.record.allow with input as record_input("object/record/read", [record_exemption_capable_permission], managing_after, dangling_ac)
}

# --- datasets (`object/dataset/*`, with publishing status)

dataset_org_unit_permission := permission("object/dataset/published", ["object/dataset/published/read", "object/dataset/published/update"], {"orgUnitOwnershipConstraint": true})

dataset_input(operation, permissions, managing_ids, ac) = i {
	i := {
		"operationUri": operation,
		"user": user(permissions, managing_ids),
		"object": {"dataset": {"id": "d1", "publishing": {"state": "published"}, "access-control": ac}},
	}
}

test_dataset_scoped_access_through_a_deleted_org_unit_is_revoked {
	data.object.dataset.allow with input as dataset_input("object/dataset/published/read", [dataset_org_unit_permission], managing_before, access_control(deleted_team_b))
	not data.object.dataset.allow with input as dataset_input("object/dataset/published/read", [dataset_org_unit_permission], managing_after, access_control(deleted_team_b))
	not data.object.dataset.allow with input as dataset_input("object/dataset/published/update", [dataset_org_unit_permission], managing_after, access_control(deleted_team_b))

	# the wildcard operation used by search
	data.object.dataset.allow with input as dataset_input("object/dataset/*/read", [dataset_org_unit_permission], managing_before, access_control(deleted_team_b))
	not data.object.dataset.allow with input as dataset_input("object/dataset/*/read", [dataset_org_unit_permission], managing_after, access_control(deleted_team_b))
}

test_dataset_dangling_org_unit_id_is_not_treated_as_no_org_unit {
	data.object.dataset.allow with input as dataset_input("object/dataset/published/read", [dataset_org_unit_permission], managing_after, {"ownerId": other_user_id})
	data.object.dataset.allow with input as dataset_input("object/dataset/*/read", [dataset_org_unit_permission], managing_after, access_control(""))
	not data.object.dataset.allow with input as dataset_input("object/dataset/published/read", [dataset_org_unit_permission], managing_after, access_control(deleted_team_b))
	not data.object.dataset.allow with input as dataset_input("object/dataset/*/read", [dataset_org_unit_permission], managing_after, access_control(deleted_team_b))
}

dataset_read_ops := ["object/dataset/published/read"]

dataset_unconstrained_permission := permission("object/dataset/published", dataset_read_ops, {})

dataset_owner_permission := permission("object/dataset/published", dataset_read_ops, {"userOwnershipConstraint": true})

dataset_pre_authorised_permission := permission("object/dataset/published", dataset_read_ops, {"id": pre_authorised_permission_id, "preAuthorisedConstraint": true})

test_dataset_independent_grants_still_apply_to_a_dangling_org_unit_id {
	data.object.dataset.allow with input as dataset_input("object/dataset/published/read", [dataset_unconstrained_permission], managing_after, dangling_ac)
	data.object.dataset.allow with input as dataset_input("object/dataset/published/read", [dataset_owner_permission], managing_after, owned_ac)
	data.object.dataset.allow with input as dataset_input("object/dataset/published/read", [dataset_pre_authorised_permission], managing_after, shared_ac)
}

# --- LLM access profiles (`llm/access/invoke`, audience meaning: the profile's org unit is the
# user's org unit or an ancestor)

llm_profile(org_unit_id) = p {
	p := {
		"id": "00000000-0000-4000-8000-0000000000ee",
		"org_unit_id": org_unit_id,
		"use_permission_id": pre_authorised_permission_id,
		"constraint_exemption": false,
	}
}

llm_input(permissions, ancestor_ids, profile) = i {
	i := {
		"operationUri": "llm/access/invoke",
		"user": {
			"id": user_id,
			"roles": [],
			"permissions": permissions,
			"orgUnitAncestorIds": ancestor_ids,
		},
		"object": {"llmAccessProfile": profile},
	}
}

llm_no_org_unit_profile := object.remove(llm_profile(deleted_team_b), ["org_unit_id"])

llm_audience_permission := permission("llm/access", ["llm/access/invoke"], {"orgUnitOwnershipConstraint": true})

test_llm_profile_on_a_deleted_org_unit_grants_no_audience {
	# a user who was in team_b had it among their ancestors; team_b had to be empty to be deleted,
	# and no user's ancestors include it afterwards
	data.llm.access.allow with input as llm_input([llm_audience_permission], [root, division_a, deleted_team_b], llm_profile(deleted_team_b))
	not data.llm.access.allow with input as llm_input([llm_audience_permission], [root, division_a], llm_profile(deleted_team_b))
	not data.llm.access.allow with input as llm_input([llm_audience_permission], [root, division_a, team_a], llm_profile(deleted_team_b))

	# a profile with no org unit grants no audience either: there is no "no org unit" fallback
	not data.llm.access.allow with input as llm_input([llm_audience_permission], [root, division_a], llm_no_org_unit_profile)
}

llm_dangling_profile := llm_profile(deleted_team_b)

llm_public_dangling_profile := object.union(llm_dangling_profile, {"constraint_exemption": true})

llm_unconstrained_permission := permission("llm/access", ["llm/access/invoke"], {})

llm_pre_authorised_permission := permission("llm/access", ["llm/access/invoke"], {"id": pre_authorised_permission_id, "preAuthorisedConstraint": true})

llm_exemption_capable_permission := object.union(llm_audience_permission, {"allowExemption": true})

test_llm_independent_grants_still_apply_to_a_profile_on_a_deleted_org_unit {
	data.llm.access.allow with input as llm_input([llm_unconstrained_permission], [root, division_a], llm_dangling_profile)
	data.llm.access.allow with input as llm_input([llm_pre_authorised_permission], [root, division_a], llm_dangling_profile)
	data.llm.access.allow with input as llm_input([llm_exemption_capable_permission], [root, division_a], llm_public_dangling_profile)
	not data.llm.access.allow with input as llm_input([llm_exemption_capable_permission], [root, division_a], llm_dangling_profile)
}

# --- access groups (`object/accessGroup/*`)

group_org_unit_permission := permission("object/accessGroup", ["object/accessGroup/read", "object/accessGroup/update"], {"orgUnitOwnershipConstraint": true})

group_input(operation, permissions, managing_ids, org_unit_id) = i {
	i := {
		"operationUri": operation,
		"user": user(permissions, managing_ids),
		"object": {"accessGroup": {
			"id": "g1",
			"access-group-details": {"resourceUri": "object/record"},
			"access-control": access_control(org_unit_id),
		}},
	}
}

test_access_group_on_a_deleted_org_unit_is_not_reachable_through_the_org_unit {
	data.object.accessGroup.allow with input as group_input("object/accessGroup/update", [group_org_unit_permission], managing_before, deleted_team_b)
	not data.object.accessGroup.allow with input as group_input("object/accessGroup/update", [group_org_unit_permission], managing_after, deleted_team_b)
	not data.object.accessGroup.allow with input as group_input("object/accessGroup/read", [group_org_unit_permission], managing_after, deleted_team_b)
}

# --- storage objects (`storage/object/*`), which also have a "no org unit" read rule

storage_org_unit_permission := permission("storage/object", ["storage/object/read", "storage/object/upload"], {"orgUnitOwnershipConstraint": true})

storage_owner_permission := permission("storage/object", ["storage/object/read"], {"userOwnershipConstraint": true})

storage_input(operation, permissions, managing_ids, storage_object) = i {
	i := {
		"operationUri": operation,
		"user": user(permissions, managing_ids),
		"storage": {"object": storage_object},
	}
}

storage_object_on(org_unit_id) = o {
	o := {"name": "datasets/d1/data.csv", "ownerId": other_user_id, "orgUnitId": org_unit_id}
}

storage_object_without_org_unit := {"name": "datasets/d1/data.csv", "ownerId": other_user_id}

storage_object_owned_on_deleted := {"name": "datasets/d1/data.csv", "ownerId": user_id, "orgUnitId": deleted_team_b}

test_storage_object_on_a_deleted_org_unit_fails_closed {
	data.storage.object.allow with input as storage_input("storage/object/read", [storage_org_unit_permission], managing_before, storage_object_on(deleted_team_b))
	not data.storage.object.allow with input as storage_input("storage/object/read", [storage_org_unit_permission], managing_after, storage_object_on(deleted_team_b))
	not data.storage.object.allow with input as storage_input("storage/object/upload", [storage_org_unit_permission], managing_after, storage_object_on(deleted_team_b))

	# objects with no org unit are readable through the permission; a dangling id isn't one
	data.storage.object.allow with input as storage_input("storage/object/read", [storage_org_unit_permission], managing_after, storage_object_without_org_unit)
	data.storage.object.allow with input as storage_input("storage/object/read", [storage_org_unit_permission], managing_after, storage_object_on(""))

	# the owner still reaches it
	data.storage.object.allow with input as storage_input("storage/object/read", [storage_owner_permission], managing_after, storage_object_owned_on_deleted)
}
