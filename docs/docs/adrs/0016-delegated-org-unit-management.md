# ADR 0016: Delegated org unit management: scope from the org unit record, local integrity checks, fail-closed resource references

- **Status:** Accepted.
- **Related:**
  - [#4010](https://github.com/magda-io/magda/issues/4010) / [#4011](https://github.com/magda-io/magda/pull/4011): update and move under the org unit ownership constraint (8.0.0-alpha.3).
  - [#4017](https://github.com/magda-io/magda/issues/4017) (requirements, revised in its comments) / [#4018](https://github.com/magda-io/magda/pull/4018): deletion under the constraint, and integrity rules for every grant.

## Context

Org units form a nested set tree (`org_units`, with `left` / `right`) in the authorization database. Users reference an org unit through `users."orgUnitId"`, a foreign key with `ON DELETE SET NULL`. Resources in other services (registry records, storage objects, access groups, LLM access profiles, …) reference org units by id only, with no foreign key.

Delegated managers hold `authObject/orgUnit/*` permissions with an org unit ownership constraint. Before #4010, such a user could only read org units and create them under their own org unit. The update, move and delete routes asked for an unconditional decision with no org unit record, and the policy's constrained rule compares the record's `left` / `right` with the user's org unit, so it could never match.

Deletion has risks the other operations don't. Deleting an org unit silently cleared its users' org unit, moved its children up to its parent, and left resources pointing at a missing org unit. Administrators could do all of that with an unconstrained grant.

The org unit tree also had no concurrency control: nested set mutations read and rewrite `left` / `right` across many rows at READ COMMITTED with no locks, so concurrent changes could corrupt the tree.

## Decision

1. **Scope of an org unit constrained grant:**

   | Operation                             | Allowed on                                                                                                                                        | Since                      |
   | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
   | read, create (under)                  | the user's org unit and below                                                                                                                     | before #4010               |
   | update                                | the user's org unit and below, including the user's own org unit                                                                                  | #4011                      |
   | move                                  | `update` on the moved org unit and `create` on its new parent, so a move stays within the user's sub tree; the user's own org unit can't be moved | #4011                      |
   | delete an org unit, delete a sub tree | an org unit (for a sub tree, its top org unit) strictly below the user's own org unit, never their own org unit or one above it                   | #4018 (#4011 refused both) |

   For a sub tree, every org unit in it is then strictly below the user's org unit too. A constrained sub tree delete grants nothing new: with no users in it (see 3), the same sub tree can be removed one empty org unit at a time.

2. **Decide on the org unit record.** The routes load the org unit and pass it to the policy as `input.authObject.orgUnit`, which compares its bounds with the user's org unit: inclusive for read, create and update, strict for delete.

   - Move makes two decisions, `update` on the moved org unit and `create` on the new parent, for every user. Unconstrained users also need `create` on the new parent since #4011 (previously `update` alone).
   - A missing org unit answers 404.

3. **Integrity preconditions for deletion apply to every grant**, administrators included. Permission scope decides _which_ org units a user may delete; integrity decides whether deleting is safe.

   | Operation                                                      | Preconditions                                                                        |
   | -------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
   | Delete an org unit (`DELETE /v0/auth/orgunits/:nodeId`)        | No org units below it (a leaf) and no users assigned (409 otherwise); never the root |
   | Delete a sub tree (`DELETE /v0/auth/orgunits/:nodeId/subtree`) | No users assigned to any org unit in it (409 otherwise)                              |

   Children are never moved up implicitly, and no delete leaves a user without an org unit: users are reassigned, and org units below moved or deleted, explicitly first.

4. **Resource references don't block deletion, and fail closed.** The Authorization API doesn't ask other services about resources before deleting. Resources keep the deleted org unit's id; nothing rewrites it.

   - A deleted id is never in a user's `managingOrgUnitIds` or `orgUnitAncestorIds` (computed from the tree), so org unit constrained grants no longer reach those resources.
   - The "no org unit" rules (e.g. registry records readable through an org unit constrained `read`) don't match a non-empty id.
   - Independent grants (unconstrained, owner, pre-authorised, exemption) still apply, and recovery is an administrator reassigning the resources.
   - Org unit ids are always generated (`POST /v0/auth/orgunits/root` ignores a supplied id), so a deleted id is never reused.

5. **Deletion checks run in the delete transaction, after locking.**

   - Every nested set mutation takes `LOCK TABLE org_units IN SHARE ROW EXCLUSIVE MODE` first. It serialises tree changes, but not reads, or the `FOR KEY SHARE` row locks of foreign key checks.
   - A delete then locks the deleting user's `users` row (`FOR SHARE`, so their org unit can't change). The policy decides next (see 6), on the org unit read under the tree lock. Only then does the delete lock the org unit's row, or every row of the sub tree (`FOR UPDATE`), so a refused request (e.g. for the root's sub tree) never holds org unit row locks. A user assignment's foreign key check locks the org unit's row too, so an assignment in progress commits before the no-users check, and a later one waits and then fails.
   - The user's record is locked before org unit rows, the same order as a concurrent update of the user's org unit, so the two can't deadlock.
   - A delete transaction waits at most `lock_timeout` (10 s by default; the request then answers 503).

6. **Deletion's policy decisions are made in process, inside the lock.** Under the tree lock and the user's record lock, the delete re-reads the user's org unit details on the locked tree (`Database.getUserOrgUnitDetails`, with the transaction's client). It then makes full policy decisions on current data: first without the org unit (an unconstrained grant), then with it (an org unit constrained grant).

   - The decisions ask OPA directly (`evaluateFullDecision`), with the input built by the same functions as the decision endpoint (`policyDecision.ts`), so both decide alike.
   - Roles and permissions are loaded before the transaction, as for any request; they don't depend on the tree.
   - A partial decision before the transaction refuses users with no applicable delete permission without taking any lock.

7. **Deletions are logged** as `orgUnitDeleted` JSON lines (user, grant, org unit, parent, deleted ids, time). MAGDA has no audit store.

## Consequences

- Delegated managers can restructure and clean up their own sub tree without an administrator. They can't move their own org unit, move org units out of or into their sub tree, or delete their own org unit.
- Every grant follows the same deletion integrity rules. Administrators lose two one-step actions: deleting an org unit with children (which moved them up), and deleting org units with users (which cleared the users' org unit).
- Moving or deleting an org unit can remove access that managers of the org units above it had to its resources. This is accepted; recovery needs a user with an independent grant.
- Tree changes are serialised. This is acceptable for their low rate; a stuck lock fails a delete with 503 instead of hanging.
- **Known limitation:** create, update and move decide on the org unit records read _before_ the change's transaction. The change itself takes the tree lock, but a concurrent tree change in between could make the decision out of date: for example, an administrator moves an org unit out of a manager's sub tree just as the manager moves it elsewhere within that sub tree. These operations are non-destructive and the window is small, so this is accepted for now. Deciding them inside the lock, as deletes do, is a possible follow-up.
- The delete routes depend on the policy input built by `policyDecision.ts`. A change to how the decision endpoint builds input must keep the two in step (tests compare their decisions).
- Single and sub tree deletes share `authObject/orgUnit/delete`, so a constrained delete grant allows both.

## Alternatives considered

- **Unconditional decisions without the org unit record** (the code before #4010): rejected. The constrained rule compares the record with the user's org unit, so a constrained user could never update or move anything.
- **Move with `update` on the moved org unit only:** rejected. A constrained user could then move an org unit in their sub tree under any org unit, including one outside it.
- **Allow constrained deletes in #4011:** deferred to #4017 to design the integrity rules first. #4011 refused them explicitly in the policy, so passing the record couldn't enable them by accident.
- **Check resource references in every service before deleting:** rejected. It adds cross-service calls, failure modes and distributed consistency problems, and every new resource type would need it; fail-closed references are safe without it.
- **Keep unconstrained deletes as before** (move children up, clear users): rejected. An unconstrained grant is about scope, not about skipping integrity.
- **Allow moving children up on delete instead of requiring a leaf:** rejected. It changes inherited access as a side effect; explicit moves make it visible.
- **Ask the decision endpoint (HTTP) inside the delete's lock:** rejected. The endpoint needs a second pool connection to load the user. Requests waiting for the delete's locks can hold every connection, so the delete, and every authorisation decision on that instance, would wait forever (found in review, reproduced with a 3-connection pool).
- **Decide before the lock, then apply the partial decision's conditions as SQL in the transaction, retrying when the tree changed:** implemented, then replaced. A tree change between the decision and the lock made the conditions out of date and could refuse a valid delete, so it needed a retry loop and a duplicate scope check in code.
- **Pass the whole tree to OPA:** rejected. The decision would still be made before the lock on a snapshot, and the decision endpoint fills in the user's org unit itself.
- **Let callers supply user attributes to the decision endpoint:** rejected. The endpoint is public through the gateway, so this would let callers get decisions for invented users. The Authorization API can call the shared code in process instead.
- **A separate operation for sub tree deletion:** not added. A constrained sub tree delete grants nothing that repeated single deletes don't, so a separate permission isn't worth a migration.

## Implementation references

[Org unit router](../../../magda-authorization-api/src/apiRouters/createOrgUnitApiRouter.ts), [policy decision functions](../../../magda-authorization-api/src/policyDecision.ts), [nested set queryer](../../../magda-authorization-api/src/NestedSetModelQueryer.ts), [org unit policy](../../../magda-opa/policies/authObject/orgUnit/allow.rego) and [its tests](../../../magda-opa/policies/authObject/orgUnit/allow_test.rego), [fail-closed policy tests](../../../magda-opa/policies/common/deletedOrgUnit_test.rego), and the current behaviour under [permission constraints](../architecture/Guide%20to%20Magda%20Internals.md#what-permission-constraints-are-for).
