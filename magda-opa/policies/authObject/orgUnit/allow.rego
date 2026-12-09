package authObject.orgUnit

import data.common.hasNoConstraintPermission
import data.common.hasOrgUnitConstraintPermission

default allow = false

# Users has a unlimited permission to perfom the operation on "org unit" record will be allowed
allow {
    hasNoConstraintPermission(input.operationUri)
}

# verify the user's permission with Org Unit Constaint
# the user should allow to perform the operation on the user's current org unit and any children
# Delete has its own rule below.
allow {
    input.operationUri != "authObject/orgUnit/delete"
    hasOrgUnitConstraintPermission(input.operationUri)
    input.user.orgUnit.id
    # as org units are stored in nested set model
    # children's left is >= than parent's left but <= parent's right
    input.authObject.orgUnit.left >= input.user.orgUnit.left
    input.authObject.orgUnit.right <= input.user.orgUnit.right
}

# Delete under the Org Unit Constraint (#4017): only org units strictly below the user's org unit,
# so never the user's own org unit or its ancestors.
# For a sub tree (`DELETE /v0/auth/orgunits/:nodeId/subtree`), the decision is on its top org unit:
# every org unit in the sub tree is then strictly below the user's org unit too.
# The policy doesn't check the rest: the Authorization API also requires no users assigned (and, for a
# single org unit, no org units below it), checked in the delete transaction.
allow {
    input.operationUri == "authObject/orgUnit/delete"
    hasOrgUnitConstraintPermission(input.operationUri)
    input.user.orgUnit.id
    # strict descendant: left / right are inside the user's org unit's, never equal
    input.authObject.orgUnit.left > input.user.orgUnit.left
    input.authObject.orgUnit.right < input.user.orgUnit.right
}
