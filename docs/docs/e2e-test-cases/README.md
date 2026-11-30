# E2E Test Cases

Concrete, repeatable end-to-end test cases for specific Magda features, run
against a real cluster (e.g. minikube). Most are API-level and build on the
shared setup in
[Feature-specific testing through the gateway with an API key](../e2e-cluster-deployment-test.md#feature-specific-testing-through-the-gateway-with-an-api-key)
(expose the gateway to the host, then authenticate with an API key — optionally
as a purpose-built test user). Some cases exercise a different surface (the mgd
CLI, an agent skill, or the Web UI) and document their own local setup.

Each case is self-contained: it lists what it verifies, how to run it (prefer a
scripted, assertion/checksum-based driver), and how to clean up.

## Cases

- [DB TLS + non-default privileged user](./db-tls-and-privileged-user.md)
- [`sslmode=verify-full` server-certificate verification against a simulated managed database](./db-tls-verify-full.md)
- [Large file storage (multipart upload + Range download)](./large-file-storage.md)
- [mgd CLI (auth, search, dataset/dist CRUD, large-file round-trip)](./mgd-cli.md)
- [Keyword and hybrid search distribution access filters](./search-access-filters.md)
- [mgd agent skill auto-use](./mgd-skill-auto-use.md)
- [Dataset publishing organisation (`mgd publisher` and the agent's question)](./dataset-publisher-elicitation.md)
- [Agent Workspace (DSH, lifecycle, LLM and local smoke)](./agent-workspace.md)
- [Agent Workspace GKE security qualification (NetworkPolicy, IAM, CSI)](./agent-workspace-gke-security.md)
- [Agent Workspace GKE qualification record (runs and findings)](./agent-workspace-gke-qualification-record.md)
- [Agent Skills sharing, authorization and fork](./agent-skills-sharing.md)
- [Access group management (owner, member, administrator)](./access-groups.md)
- [Agent Skill reuse across changing input cycles](./agent-skills-reuse.md)
- [Resource-backed ML maintenance and prediction skills](./agent-skills-model-workflow.md)
- [Distribution version aspect in the Web UI](./distribution-version-web-ui.md)
- [In-cluster PostgreSQL wal-g cross-version backup / restore (roll-forward + PITR)](./postgres-walg-cross-version-restore.md)
- [In-cluster PostgreSQL major upgrade (PG 13 → 17 logical dump / restore)](./postgres-major-upgrade.md)
- [Migrate the in-cluster PostgreSQL to a managed/cloud database (Pathway B)](./postgres-in-cluster-to-managed-db-migration.md)
- [Fresh install on PostgreSQL 17 — client authentication (SCRAM)](./postgres-fresh-install-auth.md)
- [DB migrator surfaces the PG15+ `public`-schema privilege failure (and classifies a missing database locale-independently)](./migrator-public-schema-privilege-error.md)

## Adding a new case

- Add a `*.md` file here describing the case and (ideally) referencing a scripted
  driver checked into the relevant component.
- Link it from this index and, if broadly useful, from
  [End-to-End Full Cluster Deployment Test](../e2e-cluster-deployment-test.md).
- Reuse the shared gateway + API-key setup rather than repeating it; only document
  what's specific to the feature under test.
