import { ADMIN_USERS_ROLE_ID } from "@magda/typescript-common/dist/authorization-api/constants.js";
import { OrgUnit, User } from "../reducers/userManagementReducer";

export function hasPermission(operationUri: string, user?: User) {
    if (
        user?.roles?.length &&
        user.roles.findIndex((role) => role?.id === ADMIN_USERS_ROLE_ID) !== -1
    ) {
        return true;
    }
    const userPermissions = user?.permissions;
    if (!userPermissions?.length) {
        return false;
    }
    for (let i = 0; i < userPermissions.length; i++) {
        const permission = userPermissions[i];
        if (!permission?.operations?.length) {
            continue;
        }
        for (let i = 0; i < permission.operations.length; i++) {
            if (permission.operations[i]?.uri === operationUri) {
                return true;
            }
        }
    }
    return false;
}

/**
 * Whether the user holds the operation through a permission with no constraint
 * (no user ownership, org unit ownership or pre-authorised constraint), or is an administrator.
 * Unlike `hasPermission`, a constrained permission doesn't count.
 *
 * @export
 * @param {string} operationUri
 * @param {User} [user]
 * @return {*}  {boolean}
 */
export function hasUnconstrainedPermission(
    operationUri: string,
    user?: User
): boolean {
    if (
        user?.roles?.length &&
        user.roles.findIndex((role) => role?.id === ADMIN_USERS_ROLE_ID) !== -1
    ) {
        return true;
    }
    return !!user?.permissions?.some(
        (permission) =>
            permission &&
            !permission.userOwnershipConstraint &&
            !permission.orgUnitOwnershipConstraint &&
            !permission.preAuthorisedConstraint &&
            !!permission.operations?.some(
                (operation) => operation?.uri === operationUri
            )
    );
}

/**
 * Whether the user holds the operation through a permission with an org unit ownership constraint
 * (and no user ownership or pre-authorised constraint).
 *
 * @export
 * @param {string} operationUri
 * @param {User} [user]
 * @return {*}  {boolean}
 */
export function hasOrgUnitConstrainedPermission(
    operationUri: string,
    user?: User
): boolean {
    return !!user?.permissions?.some(
        (permission) =>
            permission &&
            !permission.userOwnershipConstraint &&
            !!permission.orgUnitOwnershipConstraint &&
            !permission.preAuthorisedConstraint &&
            !!permission.operations?.some(
                (operation) => operation?.uri === operationUri
            )
    );
}

export type OrgUnitDeleteOptions = {
    /** show **Delete** (this org unit only) */
    canDelete: boolean;
    /** show **Delete Sub Tree** */
    canDeleteSubTree: boolean;
    /** the delete is under the org unit ownership constraint: org units below the user's own org unit only */
    constrained: boolean;
};

/**
 * Which delete actions the Org Units page offers on an org unit (#4017). **Delete** is offered only on
 * org units with no org units below them; the server also requires that no users are assigned, and decides.
 * - With an unconstrained `authObject/orgUnit/delete` (or as an administrator): **Delete** and
 *   **Delete Sub Tree** on any org unit but the tree's root.
 * - With an org unit constrained one: **Delete** and **Delete Sub Tree** on org units below the user's
 *   own org unit (the page's tree root). The server also requires that no users are assigned to any org
 *   unit in a sub tree.
 *
 * @export
 * @param {OrgUnit} node the org unit; its `left` / `right`, when known, tell whether it's a leaf
 * @param {boolean} isTreeRoot whether it's the root of the tree shown (the user's own org unit, if any)
 * @param {boolean} hasLoadedChildren whether org units below it are shown
 * @param {User} [user]
 * @return {*}  {OrgUnitDeleteOptions}
 */
export function getOrgUnitDeleteOptions(
    node: OrgUnit,
    isTreeRoot: boolean,
    hasLoadedChildren: boolean,
    user?: User
): OrgUnitDeleteOptions {
    const operationUri = "authObject/orgUnit/delete";
    const none = {
        canDelete: false,
        canDeleteSubTree: false,
        constrained: false
    };
    if (isTreeRoot || !node?.id) {
        return none;
    }
    const knownNonLeaf =
        hasLoadedChildren ||
        (typeof node.left === "number" &&
            typeof node.right === "number" &&
            node.right - node.left !== 1);
    if (hasUnconstrainedPermission(operationUri, user)) {
        return {
            canDelete: !knownNonLeaf,
            canDeleteSubTree: true,
            constrained: false
        };
    }
    if (
        !user?.orgUnit?.id ||
        !hasOrgUnitConstrainedPermission(operationUri, user)
    ) {
        return none;
    }
    return {
        canDelete: !knownNonLeaf,
        canDeleteSubTree: true,
        constrained: true
    };
}

/**
 * Given a list of required operation URIs, return a list of operation URIs that are not met when searching in a given user permission list.
 * The function will return an empty array if all required operation URIs can be found.
 *
 * @export
 * @param {string[]} [requiredOperationUris]
 * @param {User} [user]
 * @return {*}  {string[]}
 */
export function findPermissionGap(
    requiredOperationUris?: string[],
    user?: User
): string[] {
    if (!requiredOperationUris?.length) {
        throw new Error("requiredOperationUris cannot be empty!");
    }
    return requiredOperationUris.filter(
        (optUri) => !hasPermission(optUri, user)
    );
}
