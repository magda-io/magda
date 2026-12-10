import {
    hasPermission,
    hasUnconstrainedPermission,
    hasOrgUnitConstrainedPermission,
    getOrgUnitDeleteOptions,
    findPermissionGap
} from "./accessControlUtils";
import { ADMIN_USERS_ROLE_ID } from "@magda/typescript-common/dist/authorization-api/constants.js";
import { OrgUnit, User } from "../reducers/userManagementReducer";

function permission(constraints: Record<string, boolean>, uris: string[]) {
    return {
        id: "00000000-0000-4000-8000-0000000000aa",
        name: "test permission",
        resourceId: "00000000-0000-4000-8000-0000000000ab",
        resourceUri: "authObject/orgUnit",
        userOwnershipConstraint: false,
        orgUnitOwnershipConstraint: false,
        preAuthorisedConstraint: false,
        allowExemption: false,
        operations: uris.map((uri) => ({
            id: uri,
            name: uri,
            uri
        })),
        ...constraints
    } as any;
}

function user(permissions: any[], roleIds: string[] = []): User {
    return {
        id: "00000000-0000-4000-8000-000000000123",
        displayName: "test user",
        email: "",
        photoURL: "",
        source: "",
        roles: roleIds.map((id) => ({
            id,
            name: id,
            description: "",
            permissionIds: []
        })),
        permissions
    };
}

const DELETE = "authObject/orgUnit/delete";

describe("hasUnconstrainedPermission", () => {
    it("is true for a permission with no constraint", () => {
        expect(
            hasUnconstrainedPermission(DELETE, user([permission({}, [DELETE])]))
        ).toBe(true);
    });

    it("is false for a permission with any constraint", () => {
        for (const constraint of [
            "userOwnershipConstraint",
            "orgUnitOwnershipConstraint",
            "preAuthorisedConstraint"
        ]) {
            const u = user([permission({ [constraint]: true }, [DELETE])]);
            expect(hasUnconstrainedPermission(DELETE, u)).toBe(false);
            // hasPermission still counts the constrained permission
            expect(hasPermission(DELETE, u)).toBe(true);
        }
    });

    it("is true when one of several permissions has no constraint", () => {
        const u = user([
            permission({ orgUnitOwnershipConstraint: true }, [DELETE]),
            permission({}, [DELETE])
        ]);
        expect(hasUnconstrainedPermission(DELETE, u)).toBe(true);
    });

    it("is false when the unconstrained permission lacks the operation", () => {
        const u = user([
            permission({ orgUnitOwnershipConstraint: true }, [DELETE]),
            permission({}, ["authObject/orgUnit/update"])
        ]);
        expect(hasUnconstrainedPermission(DELETE, u)).toBe(false);
    });

    it("is true for administrators", () => {
        expect(
            hasUnconstrainedPermission(DELETE, user([], [ADMIN_USERS_ROLE_ID]))
        ).toBe(true);
    });

    it("is false without a user or permissions", () => {
        expect(hasUnconstrainedPermission(DELETE)).toBe(false);
        expect(hasUnconstrainedPermission(DELETE, user([]))).toBe(false);
    });
});

describe("findPermissionGap", () => {
    it("lists the operations the user doesn't hold", () => {
        const u = user([permission({}, ["authObject/orgUnit/read"])]);
        expect(
            findPermissionGap(["authObject/orgUnit/read", DELETE], u)
        ).toEqual([DELETE]);
    });
});

describe("hasOrgUnitConstrainedPermission", () => {
    it("is true for an org unit constrained permission only", () => {
        expect(
            hasOrgUnitConstrainedPermission(
                DELETE,
                user([
                    permission({ orgUnitOwnershipConstraint: true }, [DELETE])
                ])
            )
        ).toBe(true);
        expect(
            hasOrgUnitConstrainedPermission(
                DELETE,
                user([permission({}, [DELETE])])
            )
        ).toBe(false);
        expect(
            hasOrgUnitConstrainedPermission(
                DELETE,
                user([
                    permission(
                        {
                            orgUnitOwnershipConstraint: true,
                            userOwnershipConstraint: true
                        },
                        [DELETE]
                    )
                ])
            )
        ).toBe(false);
        expect(
            hasOrgUnitConstrainedPermission(
                DELETE,
                user([
                    permission({ orgUnitOwnershipConstraint: true }, [
                        "authObject/orgUnit/update"
                    ])
                ])
            )
        ).toBe(false);
        expect(hasOrgUnitConstrainedPermission(DELETE)).toBe(false);
    });
});

describe("getOrgUnitDeleteOptions (#4017)", () => {
    const divisionA: OrgUnit = {
        id: "00000000-0000-4000-8000-000000000002",
        name: "divisionA",
        description: "",
        left: 2,
        right: 7
    };
    const teamA: OrgUnit = {
        id: "00000000-0000-4000-8000-000000000003",
        name: "teamA",
        description: "",
        left: 3,
        right: 4
    };

    function inOrgUnit(u: User, orgUnit: OrgUnit = divisionA): User {
        return { ...u, orgUnitId: orgUnit.id, orgUnit } as User;
    }

    const constrainedUser = inOrgUnit(
        user([permission({ orgUnitOwnershipConstraint: true }, [DELETE])])
    );
    const unconstrainedUser = inOrgUnit(user([permission({}, [DELETE])]));

    it("offers Delete and Delete Sub Tree with an unconstrained permission, except on the tree root; Delete only on leaf org units", () => {
        expect(
            getOrgUnitDeleteOptions(teamA, false, false, unconstrainedUser)
        ).toEqual({
            canDelete: true,
            canDeleteSubTree: true,
            constrained: false
        });
        // not a leaf, known from the children shown or from left / right: Delete Sub Tree only (#4017)
        expect(
            getOrgUnitDeleteOptions(divisionA, false, true, unconstrainedUser)
        ).toEqual({
            canDelete: false,
            canDeleteSubTree: true,
            constrained: false
        });
        expect(
            getOrgUnitDeleteOptions(divisionA, false, false, unconstrainedUser)
                .canDelete
        ).toBe(false);
        expect(
            getOrgUnitDeleteOptions(divisionA, true, true, unconstrainedUser)
        ).toEqual({
            canDelete: false,
            canDeleteSubTree: false,
            constrained: false
        });
        expect(
            getOrgUnitDeleteOptions(
                teamA,
                false,
                false,
                user([], [ADMIN_USERS_ROLE_ID])
            )
        ).toEqual({
            canDelete: true,
            canDeleteSubTree: true,
            constrained: false
        });
    });

    it("offers Delete on leaf org units and Delete Sub Tree on any org unit below the user's org unit, with a constrained permission", () => {
        expect(
            getOrgUnitDeleteOptions(teamA, false, false, constrainedUser)
        ).toEqual({
            canDelete: true,
            canDeleteSubTree: true,
            constrained: true
        });
        // a leaf whose left / right aren't known: the server decides
        expect(
            getOrgUnitDeleteOptions(
                { ...teamA, left: undefined, right: undefined },
                false,
                false,
                constrainedUser
            ).canDelete
        ).toBe(true);
    });

    it("offers nothing on the user's own org unit (the tree root) or on org units with org units below them", () => {
        expect(
            getOrgUnitDeleteOptions(divisionA, true, true, constrainedUser)
                .canDelete
        ).toBe(false);
        // known not to be a leaf from left / right ...
        expect(
            getOrgUnitDeleteOptions(
                { ...teamA, right: 6 },
                false,
                false,
                constrainedUser
            ).canDelete
        ).toBe(false);
        // ... or from the children shown
        expect(
            getOrgUnitDeleteOptions(teamA, false, true, constrainedUser)
        ).toEqual({
            canDelete: false,
            canDeleteSubTree: true,
            constrained: true
        });
        // the user's own org unit: neither
        expect(
            getOrgUnitDeleteOptions(divisionA, true, true, constrainedUser)
                .canDeleteSubTree
        ).toBe(false);
    });

    it("offers nothing to a constrained user with no org unit, or without a delete permission", () => {
        const noOrgUnit = user([
            permission({ orgUnitOwnershipConstraint: true }, [DELETE])
        ]);
        expect(
            getOrgUnitDeleteOptions(teamA, false, false, noOrgUnit).canDelete
        ).toBe(false);
        const noDelete = inOrgUnit(
            user([
                permission({ orgUnitOwnershipConstraint: true }, [
                    "authObject/orgUnit/update"
                ])
            ])
        );
        expect(getOrgUnitDeleteOptions(teamA, false, false, noDelete)).toEqual({
            canDelete: false,
            canDeleteSubTree: false,
            constrained: false
        });
    });
});
