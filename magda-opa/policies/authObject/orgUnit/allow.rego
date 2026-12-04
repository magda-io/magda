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
# Deleting an org unit is never allowed under the org unit constraint: deleting doesn't reassign
# the users or records that belong to the deleted org units, so it needs a permission with no constraint.
allow {
    input.operationUri != "authObject/orgUnit/delete"
    hasOrgUnitConstraintPermission(input.operationUri)
    input.user.orgUnit.id
    # as org units are stored in nested set model
    # children's left is >= than parent's left but <= parent's right
    input.authObject.orgUnit.left >= input.user.orgUnit.left
    input.authObject.orgUnit.right <= input.user.orgUnit.right
}
