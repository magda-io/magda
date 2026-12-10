package authObject.orgUnit

# Org unit tree used by the tests (nested set model, left / right):
# root (1, 10) > division_a (2, 7) > team_a (3, 4)
#                                  > team_b (5, 6)
#              > other (8, 9)
root := {"id": "00000000-0000-4000-8000-000000000001", "left": 1, "right": 10}

division_a := {"id": "00000000-0000-4000-8000-000000000002", "left": 2, "right": 7}

team_a := {"id": "00000000-0000-4000-8000-000000000003", "left": 3, "right": 4}

team_b := {"id": "00000000-0000-4000-8000-000000000004", "left": 5, "right": 6}

other := {"id": "00000000-0000-4000-8000-000000000005", "left": 8, "right": 9}

all_operations := [
	"authObject/orgUnit/create",
	"authObject/orgUnit/read",
	"authObject/orgUnit/update",
	"authObject/orgUnit/delete",
]

permission(org_unit_constraint) = p {
	p := {
		"id": "00000000-0000-4000-8000-0000000000aa",
		"resourceUri": "authObject/orgUnit",
		"userOwnershipConstraint": false,
		"orgUnitOwnershipConstraint": org_unit_constraint,
		"preAuthorisedConstraint": false,
		"allowExemption": false,
		"operations": [{"uri": op} | op := all_operations[_]],
	}
}

unconstrained_permission := permission(false)

constrained_permission := permission(true)

# A user in `user_org_unit` holding `permissions` asks to perform `operation` on `target`.
request(operation, permissions, user_org_unit, target) = i {
	i := {
		"operationUri": operation,
		"user": {
			"id": "00000000-0000-4000-8000-000000000123",
			"roles": [],
			"permissions": permissions,
			"orgUnit": user_org_unit,
		},
		"authObject": {"orgUnit": target},
	}
}

# A user with no org unit.
request_no_org_unit(operation, permissions, target) = i {
	i := {
		"operationUri": operation,
		"user": {
			"id": "00000000-0000-4000-8000-000000000123",
			"roles": [],
			"permissions": permissions,
		},
		"authObject": {"orgUnit": target},
	}
}

test_unconstrained_permission_allows_every_operation_anywhere {
	allow with input as request("authObject/orgUnit/create", [unconstrained_permission], division_a, root)
	allow with input as request("authObject/orgUnit/read", [unconstrained_permission], division_a, other)
	allow with input as request("authObject/orgUnit/update", [unconstrained_permission], division_a, other)
	allow with input as request("authObject/orgUnit/delete", [unconstrained_permission], division_a, other)
	allow with input as request("authObject/orgUnit/delete", [unconstrained_permission], division_a, team_a)
}

test_unconstrained_permission_needs_no_record_or_org_unit {
	allow with input as {
		"operationUri": "authObject/orgUnit/delete",
		"user": {"id": "00000000-0000-4000-8000-000000000123", "roles": [], "permissions": [unconstrained_permission]},
	}
}

test_constrained_create_read_update_inside_scope {
	allow with input as request("authObject/orgUnit/create", [constrained_permission], division_a, team_a)
	allow with input as request("authObject/orgUnit/read", [constrained_permission], division_a, team_a)
	allow with input as request("authObject/orgUnit/update", [constrained_permission], division_a, team_a)
}

test_constrained_update_of_own_org_unit {
	allow with input as request("authObject/orgUnit/update", [constrained_permission], division_a, division_a)
	allow with input as request("authObject/orgUnit/create", [constrained_permission], division_a, division_a)
}

test_constrained_update_outside_scope_denied {
	not allow with input as request("authObject/orgUnit/update", [constrained_permission], division_a, other)
	not allow with input as request("authObject/orgUnit/update", [constrained_permission], division_a, root)
	not allow with input as request("authObject/orgUnit/create", [constrained_permission], division_a, root)
	not allow with input as request("authObject/orgUnit/read", [constrained_permission], team_a, division_a)
}

# #4017: constrained delete covers org units strictly below the user's org unit only.
# (The Authorization API also requires a leaf with no users; the policy doesn't see those.)
test_constrained_delete_allowed_strictly_below_own_org_unit {
	allow with input as request("authObject/orgUnit/delete", [constrained_permission], division_a, team_a)
	allow with input as request("authObject/orgUnit/delete", [constrained_permission], division_a, team_b)
	allow with input as request("authObject/orgUnit/delete", [constrained_permission], root, team_a)
	allow with input as request("authObject/orgUnit/delete", [constrained_permission], root, division_a)
}

test_constrained_delete_of_own_org_unit_denied {
	not allow with input as request("authObject/orgUnit/delete", [constrained_permission], division_a, division_a)
	not allow with input as request("authObject/orgUnit/delete", [constrained_permission], team_a, team_a)
	not allow with input as request("authObject/orgUnit/delete", [constrained_permission], root, root)
}

test_constrained_delete_of_ancestor_denied {
	not allow with input as request("authObject/orgUnit/delete", [constrained_permission], team_a, division_a)
	not allow with input as request("authObject/orgUnit/delete", [constrained_permission], division_a, root)
}

test_constrained_delete_denied_outside_scope {
	not allow with input as request("authObject/orgUnit/delete", [constrained_permission], division_a, other)
	not allow with input as request("authObject/orgUnit/delete", [constrained_permission], team_a, team_b)
	not allow with input as request("authObject/orgUnit/delete", [constrained_permission], other, team_a)
}

# a node whose left / right share one bound with the user's org unit isn't strictly inside it
test_constrained_delete_needs_both_bounds_strictly_inside {
	not allow with input as request("authObject/orgUnit/delete", [constrained_permission], division_a, {"id": "x", "left": 2, "right": 4})
	not allow with input as request("authObject/orgUnit/delete", [constrained_permission], division_a, {"id": "x", "left": 3, "right": 7})
}

# Without an org unit record, a constrained permission allows nothing: the Authorization API uses this
# decision to tell an unconstrained grant from a constrained one.
test_constrained_delete_without_record_denied {
	not allow with input as {
		"operationUri": "authObject/orgUnit/delete",
		"user": {"id": "00000000-0000-4000-8000-000000000123", "roles": [], "permissions": [constrained_permission], "orgUnit": division_a},
	}
}

# a constrained permission for operations other than delete doesn't allow delete
create_update_only_constrained_permission := object.union(constrained_permission, {
	"id": "00000000-0000-4000-8000-0000000000cc",
	"operations": [{"uri": "authObject/orgUnit/create"}, {"uri": "authObject/orgUnit/update"}],
})

test_constrained_permission_without_delete_operation_denied {
	not allow with input as request("authObject/orgUnit/delete", [create_update_only_constrained_permission], division_a, team_a)
	allow with input as request("authObject/orgUnit/update", [create_update_only_constrained_permission], division_a, team_a)
}

test_constrained_permission_without_record_denied {
	not allow with input as {
		"operationUri": "authObject/orgUnit/update",
		"user": {"id": "00000000-0000-4000-8000-000000000123", "roles": [], "permissions": [constrained_permission], "orgUnit": division_a},
	}
}

test_constrained_permission_user_without_org_unit_denied {
	not allow with input as request_no_org_unit("authObject/orgUnit/read", [constrained_permission], team_a)
	not allow with input as request_no_org_unit("authObject/orgUnit/update", [constrained_permission], team_a)
	not allow with input as request_no_org_unit("authObject/orgUnit/delete", [constrained_permission], team_a)
}

# an unconstrained permission for delete only
delete_only_permission := object.union(unconstrained_permission, {
	"id": "00000000-0000-4000-8000-0000000000bb",
	"operations": [{"uri": "authObject/orgUnit/delete"}],
})

record_permission := object.union(unconstrained_permission, {"resourceUri": "object/record"})

test_unconstrained_delete_with_constrained_update_permission {
	allow with input as request("authObject/orgUnit/delete", [constrained_permission, delete_only_permission], division_a, other)
	allow with input as request("authObject/orgUnit/delete", [constrained_permission, delete_only_permission], division_a, division_a)
	allow with input as {
		"operationUri": "authObject/orgUnit/delete",
		"user": {"id": "00000000-0000-4000-8000-000000000123", "roles": [], "permissions": [constrained_permission, delete_only_permission], "orgUnit": division_a},
	}
	not allow with input as request("authObject/orgUnit/update", [constrained_permission, delete_only_permission], division_a, other)
}

test_permission_on_another_resource_denied {
	not allow with input as request("authObject/orgUnit/update", [record_permission], division_a, team_a)
}
