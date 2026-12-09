# ADR 0016: Delegated org unit deletion: local integrity checks, fail-closed resource references

- **Status:** Accepted.
- **Related:** [#4017](https://github.com/magda-io/magda/issues/4017) (requirements, revised in its comments), [#4018](https://github.com/magda-io/magda/pull/4018) (implementation), [#4010](https://github.com/magda-io/magda/issues/4010) / [#4011](https://github.com/magda-io/magda/pull/4011) (which made deletion unconstrained-only).

## Context

Org units form a nested set tree (`org_units`, with `left` / `right`) in the authorization database. Users reference an org unit through `users."orgUnitId"`, a foreign key with `ON DELETE SET NULL`. Resources in other services (registry records, storage objects, access groups, LLM access profiles, …) reference org units by id only, with no foreign key.

Delegated managers hold `authObject/orgUnit/*` permissions with an org unit ownership constraint. 8.0.0-alpha.3 (#4011) refused every org unit constrained delete, because deleting an org unit silently cleared its users' org unit, reparented its children, and left resources pointing at a missing org unit. Administrators could do all of that with an unconstrained grant.

The org unit tree had no concurrency control: nested set mutations read and rewrite `left` / `right` across many rows at READ COMMITTED with no locks, so concurrent changes could corrupt the tree.

## Decision

1. **Integrity preconditions apply to every grant**, administrators included. Permission scope decides _which_ org units a user may delete; integrity decides whether deleting is safe.

   | Operation                                                      | Preconditions                                                                                                   |
   | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
   | Delete an org unit (`DELETE /v0/auth/orgunits/:nodeId`)        | No org units below it (a leaf) and no users assigned (409 otherwise); never the root                            |
   | Delete a sub tree (`DELETE /v0/auth/orgunits/:nodeId/subtree`) | No users assigned to any org unit in it (409 otherwise)                                                         |
   | Either, with an org unit constrained grant                     | Also: the org unit (for a sub tree, its top org unit) is strictly below the user's own org unit (403 otherwise) |

   Children are never reparented implicitly, and no delete leaves a user without an org unit: users are reassigned, and org units below moved or deleted, explicitly first. A constrained sub tree delete grants nothing new: with no users in it, the same sub tree can be removed one empty org unit at a time.

2. **Resource references don't block deletion, and fail closed.** The Authorization API doesn't ask other services about resources before deleting. Resources keep the deleted org unit's id; nothing rewrites it. A deleted id is never in a user's `managingOrgUnitIds` or `orgUnitAncestorIds` (computed from the tree), so org unit constrained grants no longer reach those resources, and the "no org unit" rules (e.g. registry records readable through an org unit constrained `read`) don't match a non-empty id. Independent grants (unconstrained, owner, pre-authorised, exemption) still apply, and recovery is an administrator reassigning the resources. Org unit ids are always generated (`POST /v0/auth/orgunits/root` ignores a supplied id), so a deleted id is never reused.

3. **Every check runs in the delete transaction, after locking.**

   - Every nested set mutation takes `LOCK TABLE org_units IN SHARE ROW EXCLUSIVE MODE` first. It serialises tree changes, but not reads, or the `FOR KEY SHARE` row locks of foreign key checks.
   - A delete then locks the deleting user's `users` row (`FOR SHARE`, so their org unit can't change), then the org unit's row, or every row of the sub tree (`FOR UPDATE`). A user assignment's foreign key check locks the org unit's row too, so an assignment in progress commits before the no-users check, and a later one waits and then fails.
   - The user's record is locked before org unit rows, the same order as a concurrent update of the user's org unit, so the two can't deadlock.
   - A delete transaction waits at most `lock_timeout` (10 s by default; the request then answers 503).

4. **The policy decides in process, inside the lock.** After the locks, the delete re-reads the user's org unit details on the locked tree (`Database.getUserOrgUnitDetails`, with the transaction's client). It then makes full policy decisions on current data: first without the org unit (an unconstrained grant), then with it (an org unit constrained grant).

   - The decisions ask OPA directly (`evaluateFullDecision`), with the input built by the same functions as the decision endpoint (`policyDecision.ts`), so both decide alike.
   - Roles and permissions are loaded before the transaction, as for any request; they don't depend on the tree.
   - A partial decision before the transaction refuses users with no applicable delete permission without taking any lock.

5. **Deletions are logged** as `orgUnitDeleted` JSON lines (user, grant, org unit, parent, deleted ids, time). MAGDA has no audit store.

## Consequences

- Delegated managers can clean up their own sub tree without an administrator, and every grant follows the same integrity rules.
- Administrators lose two one-step actions: deleting an org unit with children (which reparented them), and deleting org units with users (which cleared the users' org unit).
- Deleting even an empty org unit can remove access that managers of the org units above it had to its resources. This is accepted, as for moves; recovery needs a user with an independent grant.
- Tree changes are serialised. This is acceptable for their low rate; a stuck lock fails a delete with 503 instead of hanging.
- The delete route depends on the policy input built by `policyDecision.ts`. A change to how the decision endpoint builds input must keep the two in step (tests compare their decisions).
- Single and sub tree deletes share `authObject/orgUnit/delete`, so a constrained delete grant allows both.

## Alternatives considered

- **Check resource references in every service before deleting:** rejected. It adds cross-service calls, failure modes and distributed consistency problems, and every new resource type would need it; fail-closed references are safe without it.
- **Keep unconstrained deletes as before** (reparent children, clear users): rejected. An unconstrained grant is about scope, not about skipping integrity.
- **Allow reparenting on delete instead of requiring a leaf:** rejected. It changes inherited access as a side effect; explicit moves make it visible.
- **Ask the decision endpoint (HTTP) inside the lock:** rejected. The endpoint needs a second pool connection to load the user. Requests waiting for the delete's locks can hold every connection, so the delete, and every authorisation decision on that instance, would wait forever (found in review, reproduced with a 3-connection pool).
- **Decide before the lock, then apply the partial decision's conditions as SQL in the transaction, retrying when the tree changed:** implemented, then replaced. A tree change between the decision and the lock made the conditions out of date and could refuse a valid delete, so it needed a retry loop and a duplicate scope check in code.
- **Pass the whole tree to OPA:** rejected. The decision would still be made before the lock on a snapshot, and the decision endpoint fills in the user's org unit itself.
- **Let callers supply user attributes to the decision endpoint:** rejected. The endpoint is public through the gateway, so this would let callers get decisions for invented users. The Authorization API can call the shared code in process instead.
- **A separate operation for sub tree deletion:** not added. A constrained sub tree delete grants nothing that repeated single deletes don't, so a separate permission isn't worth a migration.

## Implementation references

[Org unit router](../../../magda-authorization-api/src/apiRouters/createOrgUnitApiRouter.ts), [policy decision functions](../../../magda-authorization-api/src/policyDecision.ts), [nested set queryer](../../../magda-authorization-api/src/NestedSetModelQueryer.ts), [org unit policy](../../../magda-opa/policies/authObject/orgUnit/allow.rego), [fail-closed policy tests](../../../magda-opa/policies/common/deletedOrgUnit_test.rego), and the current behaviour under [permission constraints](../architecture/Guide%20to%20Magda%20Internals.md#what-permission-constraints-are-for).
