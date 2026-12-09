# ADR 0016: Delegated org unit management: scope from the org unit record, local integrity checks, fail-closed resource references

- **Status:** Accepted.
- **Related:**
  - [#4010](https://github.com/magda-io/magda/issues/4010) / [#4011](https://github.com/magda-io/magda/pull/4011): update and move under the org unit ownership constraint (8.0.0-alpha.3).
  - [#4017](https://github.com/magda-io/magda/issues/4017) (requirements, revised in its comments) / [#4018](https://github.com/magda-io/magda/pull/4018): deletion under the constraint, and integrity rules for every grant.
  - [#4048](https://github.com/magda-io/magda/issues/4048) / [#4049](https://github.com/magda-io/magda/issues/4049): one transaction lifecycle, lock timeout and 503 for every tree change; create, update and move decided inside the tree lock, like deletes.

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

2. **Decide on the org unit record.** The routes load the org unit and pass it to the policy as `input.authObject.orgUnit`, which compares its bounds with the user's org unit: inclusive for read, create and update, strict for delete. Create, update, move and delete load it inside the change's transaction (see 5 and 6).

   - Move makes two decisions, `update` on the moved org unit and `create` on the new parent, for every user. Unconstrained users also need `create` on the new parent since #4011 (previously `update` alone).
   - Each of the two is decided on its own, so with several grants, any grant can allow each one. For example, an org unit constrained `update` with an unconstrained `create` can move an org unit from the user's sub tree to anywhere; an unconstrained `update` with an org unit constrained `create` can move any org unit into it. Grants stay additive, as everywhere else.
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

5. **Every tree change decides and checks in its transaction, after locking.** Creating the root, creating (insert), updating, moving and deleting an org unit or a sub tree all run in one transaction lifecycle (`NestedSetModelQueryer.runInTreeTransaction`): `BEGIN`, the lock timeout, the tree lock, the change, then `COMMIT`, or `ROLLBACK` on any error. No change nests a transaction or takes a second pool connection while it holds the tree lock.

   - Every nested set mutation takes `LOCK TABLE org_units IN SHARE ROW EXCLUSIVE MODE` first. It serialises tree changes, but not reads, or the `FOR KEY SHARE` row locks of foreign key checks. Updating an org unit's name or description takes it too, so it decides on the tree as it is when it writes.
   - A change then locks the requesting user's `users` row (`FOR SHARE`, so their org unit can't change). If the row no longer exists (the user was deleted after their permissions were loaded), the change is refused with 403, whatever the user's grants.
   - The policy decides next (see 6), on the org units read under the tree lock: the org unit to update or delete, the parent of a new org unit, or a move's org unit and new parent. A move then refuses (400) a new parent that is the moved org unit or below it, and moves in the same transaction.
   - Only then does a delete lock the org unit's row, or every row of the sub tree (`FOR UPDATE`), so a refused request (e.g. for the root's sub tree) never holds org unit row locks. A user assignment's foreign key check locks the org unit's row too, so an assignment in progress commits before the no-users check, and a later one waits and then fails.
   - The user's record is locked before org unit rows, the same order as a concurrent update of the user's org unit, so the two can't deadlock.
   - Every tree change waits at most `lock_timeout` for each lock (10 s by default, the router option `lockTimeoutMs`). It's set with `SET LOCAL` after `BEGIN`, so it ends with the transaction and never applies to the pooled connection's next user. A lock timeout (`55P03`) or a deadlock (`40P01`) answers 503 with "try again shortly"; the transaction has rolled back, so nothing changed. One function maps these for every org unit route, and only for errors raised before `COMMIT`: a failed `COMMIT` may have committed, so it stays 500. 400, 403, 404 and 409 are unchanged, and anything else (including an OPA error) answers 500. Nothing is retried automatically.

6. **Every tree change's policy decisions are made in process, inside the lock.** Under the tree lock and the user's record lock, the change re-reads the user's org unit details on the locked tree (`Database.getUserOrgUnitDetails`, with the transaction's client). It then makes one full policy decision per check on current data, always with the org unit (`input.authObject.orgUnit`): the policy decides on both unconstrained and org unit constrained grants from it. Create, update and delete make one decision, and a move two.

   - The decisions ask OPA directly (`evaluateFullDecision`), with the input built by the same functions as the decision endpoint (`policyDecision.ts`), so both decide alike. An OPA error or timeout (10 s) fails the request (500) and rolls back: it never allows.
   - Roles and permissions are loaded before the transaction, as for any request; they don't depend on the tree.
   - A partial decision before the transaction refuses users with no applicable permission (for a move, `update` or `create`) without taking any lock. It's an optimisation only, never the final decision.
   - Creating the root (`POST /v0/auth/orgunits/root`) is the exception: its decision doesn't depend on the tree (no record, so effectively unconstrained grants only), so it's made before the transaction. The creation itself runs in the same lifecycle.

7. **Deletions are logged** as `orgUnitDeleted` JSON lines after they commit (user, org unit, parent, deleted ids, sub tree or not, time), to help trace resource references to deleted org units and changes in effective access. MAGDA has no audit store.

## Consequences

- Delegated managers can restructure and clean up their own sub tree without an administrator. They can't move their own org unit, move org units out of or into their sub tree, or delete their own org unit.
- Every grant follows the same deletion integrity rules. Administrators lose two one-step actions: deleting an org unit with children (which moved them up), and deleting org units with users (which cleared the users' org unit).
- Moving or deleting an org unit can remove access that managers of the org units above it had to its resources. This is accepted; recovery needs a user with an independent grant.
- Tree changes are serialised. This is acceptable for their low rate; a stuck lock fails a change with 503 instead of hanging.
- Create, update, move and delete decide on the tree and the user's org unit as they are when the change is made. A concurrent change, such as an administrator moving an org unit out of a manager's sub tree just as the manager moves it elsewhere, or reassigning the manager, can't leave a decision out of date (#4049; before, create, update and move decided on records read before their transaction).
- The create, update, move and delete routes depend on the policy input built by `policyDecision.ts`. A change to how the decision endpoint builds input must keep the two in step (tests compare their decisions).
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
- **Decide first without the org unit, accepting an allow as an unconstrained grant, then with it** (deletes in #4018; create, update and move in the first revision of #4051): replaced. A full decision without the record isn't a partial decision with the record unknown: a rule that restricts an operation on the record it's given simply doesn't apply, so a customised policy's restrictions could be skipped. Deciding once with the record also makes fewer OPA calls while the tree lock is held.
- **Log which grant allowed a deletion** (unconstrained or org unit constrained; #4018 and the first revisions of #4051): dropped. Classifying it needs another policy decision inside the tree lock, which holds the lock longer, and an OPA failure on it would fail an authorised delete. Under a customised policy the label is only a guess. A fuller audit log can be considered at the MAGDA platform level.
- **Decide create, update and move before the transaction** (#4011 to #4018): replaced in #4049. A concurrent tree change or user reassignment between the decision and the change could make the decision out of date.
- **`statement_timeout` for tree changes:** not added. Org unit statements are simple and trees are small, and PostgreSQL reports a statement timeout with the same code (`57014`) as other cancellations.
- **A pool checkout timeout:** not added. The pool (`createPgPool`) is shared by every Node service, so changing it risks regressions elsewhere, and #4018 removed the pool deadlock; it would only matter under real overload.
- **More timeouts** (a configurable OPA timeout, an overall request deadline): not added. The OPA decision already aborts after 10 s, and the lock timeout bounds the only indefinite wait.
- **OPA errors as 503:** not done. They already fail closed, and other MAGDA routes answer 500 when a decision fails.
- **`Retry-After` headers and automatic retries:** not added. No MAGDA client reads the header; the Org Units page shows the error and a person retries.
- **Distinguishing an ambiguous `COMMIT` outcome:** not done. A failed `COMMIT` answers 500, which doesn't invite a retry.
- **Reload roles and permissions inside the transaction:** not done. A request authorised just before a role change or account deletion completes everywhere in MAGDA, and org units don't need stronger revocation; it would also mean reworking several `Database` methods. A deleted requester is still refused, as their record is locked in the transaction (see 5).
- **A separate operation for moves:** not added. `update` on the moved org unit and `create` on the new parent express a move's scope without a migration.
- **A separate operation for sub tree deletion:** not added. A constrained sub tree delete grants nothing that repeated single deletes don't, so a separate permission isn't worth a migration.

## Implementation references

[Org unit router](../../../magda-authorization-api/src/apiRouters/createOrgUnitApiRouter.ts), [policy decision functions](../../../magda-authorization-api/src/policyDecision.ts), [nested set queryer](../../../magda-authorization-api/src/NestedSetModelQueryer.ts), [org unit policy](../../../magda-opa/policies/authObject/orgUnit/allow.rego) and [its tests](../../../magda-opa/policies/authObject/orgUnit/allow_test.rego), [fail-closed policy tests](../../../magda-opa/policies/common/deletedOrgUnit_test.rego), and the current behaviour under [permission constraints](../architecture/Guide%20to%20Magda%20Internals.md#what-permission-constraints-are-for).
