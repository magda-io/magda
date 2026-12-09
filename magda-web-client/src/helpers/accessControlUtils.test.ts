import {
    hasPermission,
    hasUnconstrainedPermission,
    findPermissionGap
} from "./accessControlUtils";
import { ADMIN_USERS_ROLE_ID } from "@magda/typescript-common/dist/authorization-api/constants.js";
import { User } from "../reducers/userManagementReducer";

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
