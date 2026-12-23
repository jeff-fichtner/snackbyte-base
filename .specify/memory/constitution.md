<!--
SYNC IMPACT REPORT
==================
Version change: 3.0.3 → 3.1.0 (2026-12-23)
Bump rationale: MINOR — the Technology Stack gains a Python server template (Jeff, 2026-12-22,
  request #94f12a). Its web framework is FastAPI as built; the choice among FastAPI, Django and Flask
  is still Jeff's. No principle changes.
Modified principles: VII (what the Python template pins and ships)
Modified sections: Technology Stack (Python server template line)
Propagated to: templates/server-python, the hub's registry, Python image recipe and tests, CI,
  Dependabot, README.md, SPIN-UP.md, and the hub's contracts in spec 006.
Follow-up TODOs: Jeff's choice of framework.

Previous report (3.0.2 → 3.0.3) follows.

Version change: 3.0.2 → 3.0.3 (2026-12-18)
Bump rationale: PATCH — the Technology Stack's .NET release. Every Snackbyte .NET project, the C#
  server template included, is on one long-support release, .NET 10, and moves to .NET 12 together
  (Jeff, 2026-12-18). It replaces the 3.0.1 rule, "the newest .NET release, moving to each new one":
  .NET 11 is supported no longer than .NET 10 (both end November 2028), and the mobile template's
  StellarUI is built for .NET 10. No principle changes.
Modified sections: Technology Stack (C# server template line)
Propagated to: templates/server-dotnet (global.json, Directory.Build.props, READMEs), the hub's
  .NET image recipe and registry, README.md, SPIN-UP.md. Not propagated: specs 001–006 record the
  release they were built on.
Follow-up TODOs: none.

Previous report (3.0.1 → 3.0.2) follows.

Version change: 3.0.1 → 3.0.2 (2026-12-12)
Bump rationale: PATCH — the runtime pin moves from Node 24 LTS to Node 26 LTS (Jeff, 2026-10-31,
  request #575d6a; Node 26.13.0 became LTS on 2026-10-28). No principle changes meaning.
Modified principles: VII (the pinned Node version)
Modified sections: Technology Stack (Node version)
Propagated to: .nvmrc and package.json engines (the hub and every Node template), the image
  recipes' node base image, CI's NODE_VERSION, SPIN-UP.md, the templates' READMEs, the composed
  app's README. Not propagated: specs 001–006 record the version they were built on.
Follow-up TODOs: none.

Previous report (3.0.0 → 3.0.1) follows.

Version change: 3.0.0 → 3.0.1 (2026-11-19)
Bump rationale: PATCH — the Technology Stack's pinned .NET release. The C# server template targets
  the newest .NET release (.NET 11 today) and moves to each new one, with the release as one setting
  (Jeff's ruling 2026-11-18, #029272 as amended by #49d26b). No principle changes.
Modified sections: Technology Stack (C# server template line)
Propagated to: specs/006-template-hub/ (spec, plan, research, quickstart), templates/server-dotnet,
  the hub's image recipe and registry, README.md, SPIN-UP.md, CI.
Follow-up TODOs: none.

Previous report (2.1.0 → 3.0.0) follows.

Version change: 2.1.0 → 3.0.0 (2026-11-16)
Bump rationale: MAJOR — Principle I redefined. snackbyte-base is no longer one mode-neutral
  template; it is a hub that composes an app from standalone templates (Jeff's direction on request
  #925778, 2026-11-14/15, option B). The rule that every choice is resolved into source once at
  spin-up, with no runtime switch, is kept. Principle VII loses "TypeScript throughout" (the C#
  server template is C#) and becomes per-template: each template pins its runtime and ships its own
  gate. The Technology Stack gains C#/.NET 8 for the C# server. Principle V's wording moves the deploy
  path into a deploy template.
Modified principles: I (redefined: Templates Composed at Spin-Up), V (wording), VII (per template)
Modified sections: Technology Stack, Development Workflow & Quality Gates (Quality gate bullet)
Propagated to: specs/006-template-hub/ (spec, plan, research). The shipped docs (README.md,
  SPIN-UP.md, SUBDIR-LAYOUT.md) and the layout itself change with the build PRs that implement the
  hub; until they land, the repo still has the single-template layout this amendment supersedes.
Follow-up TODOs: none.

Previous report (2.0.0 → 2.1.0) follows.

Version change: 2.0.0 → 2.1.0 (2026-10-19)
Bump rationale: MINOR — Principle VII's version-control rule materially changed. It required
  local environment files to be excluded from version control; the fleet now commits the local
  `.env` as 1Password `op://` references plus declared plain config (Jeff's rulings, 2026-10-18
  and 2026-10-19), and the template ships that file in place of `.env.example`. The intent (no
  secret value in version control) is unchanged and now enforced by a check-gate step
  (`npm run check:env`), so the Quality gate and Principle VII's gate list name it.
Modified principles: VII. Pinned, Linted, Type-Safe, Tested (version-control and gate sentences)
Modified sections: Development Workflow & Quality Gates (Quality gate bullet)
Propagated to: `.env` (replaces `.env.example`), `.gitignore`, `.dockerignore`,
  `scripts/load-env.mjs` (startup guard), `scripts/check-env-files.mjs` and
  `scripts/lib/env-guard.mjs` (gate), `package.json` (`check:env` in `check:all`),
  `scripts/init.mjs` (names the app's 1Password item in `.env`), `SPIN-UP.md`, `README.app.md`,
  `DEPLOY.md`. Not propagated: `specs/001-template-skeleton/` names `.env.example` in its plan,
  data model, quickstart and two completed tasks; those record the skeleton as it was built and
  are left as written.
Follow-up TODOs: none.

Previous report (1.1.1 → 2.0.0) follows.

Version change: 1.1.1 → 2.0.0
Bump rationale: MAJOR — Principle I redefined. Deploy mode moves from a runtime
  configuration value (DEPLOY_MODE, "switching MUST NOT require source rewrites") to a
  build-time identity resolved once at spin-up by an init resolver, where switching IS
  a documented source edit. This removes a former MUST and changes the template's core
  model, so it is backward-incompatible. Propagated to spec (Context, FR-002, FR-005,
  US2 AS-3, Key Entities), data-model, tasks, and scripts (mode.ts deleted, init.mjs
  added, DEPLOY_MODE removed throughout).

Prior amendment (1.1.0 → 1.1.1): PATCH — runtime pin Node 22 → Node 24 LTS.
Prior amendment (1.0.0 → 1.1.0): MINOR — added Principle VIII (Speckit Stays in
  Speckit Spaces).

Modified principles: none redefined
Added principles:
  - VIII. Speckit Stays in Speckit Spaces
Modified sections:
  - Development Workflow & Quality Gates — durable decision record repointed off
    the (now-removed) docs/DECISIONS.md to the spec/research artifacts.
Removed sections: none

Prior ratification (1.0.0) added:
  - I.   Single Template, Mode Resolved at Spin-Up
  - II.  Convention Over Configuration
  - III. Skeleton Only — No Application Logic
  - IV.  Two-Tier Propagation (Template vs Package)
  - V.   Uniform Deploy Path (Cloud Run Default)
  - VI.  Prerender By Default
  - VII. Pinned, Linted, Type-Safe, Tested
  - Technology Stack, Development Workflow & Quality Gates sections

Templates requiring review for alignment:
  - .specify/templates/plan-template.md   ✅ reviewed — Constitution Check gate generic, compatible
  - .specify/templates/spec-template.md   ✅ reviewed — no mandatory-section conflicts
  - .specify/templates/tasks-template.md  ✅ reviewed — task categories accommodate testing/lint/deploy gates
  - .specify/templates/checklist-template.md ✅ reviewed — no constitution-specific coupling

Follow-up TODOs: none. RATIFICATION_DATE unchanged (2026-05-31).
-->

# snackbyte-base Constitution

snackbyte-base is the hub for the snackbyte.io family of applications: it composes a
new app from standalone templates (a web front end, a server, a deploy target). Each app
is spun up from it (GitHub "Use this template" or a copy), then deployed independently.
This constitution governs what the hub and its templates guarantee to every app composed
from them. It supersedes ad-hoc convention; spec, plan, and task artifacts MUST conform
to it.

## Core Principles

### I. Templates Composed at Spin-Up

snackbyte-base holds a small set of templates, each a standalone project of one part
(a web front end, a server, a deploy target), and a hub that composes an app from them
in a one-time spin-up step. A template MUST stand on its own: its own dependencies, its
own gate, its own resolver for its own choices, and no reference to a sibling template
or to the hub, so it can move into a repository of its own unchanged.

Every choice — which templates, and each template's own choices (whether the server has
an API, the render strategy) — is resolved into source once, at spin-up. After
resolution the app simply IS that combination: there is no runtime switch, no
configuration value naming a choice, and no trace of the templates not chosen.

Switching a choice later is a deliberate, documented source edit (reversible, visible in
version control) — NOT a config toggle. A choice is a property of the app, not an
environment knob.

**Rationale**: A single merged template cannot hold a C# server beside a Node one, and a
fork per combination would multiply the maintenance surface for a solo maintainer.
Standalone templates composed once keep each stack in one place, keep every app's
identity clean, and let a template move into its own repository without rework.
Modeling choices as runtime config stays rejected: it leaves an app's nature in an
environment value and makes every app carry every code path forever.

### II. Convention Over Configuration

Spin-up MUST require no re-deciding of tooling, structure, or conventions. A fresh
copy MUST yield a running dev server and a buildable app via documented commands, in
under five minutes, with zero additional configuration decisions. Linting,
formatting, type-checking, and testing MUST already be configured and runnable.

**Rationale**: The entire purpose of the template is fast, uniform spin-up. If the
developer must re-decide tooling each time, the template has failed and the apps
diverge.

### III. Skeleton Only — No Application Logic

The template MUST NOT contain application-specific business logic. It ships
structure, tooling, configuration, scripts, and deploy artifacts — nothing that
belongs to one app's domain. Demonstrative placeholder content is allowed only where
it proves the skeleton works (e.g. a rendered page proving prerender), never as
domain logic.

**Rationale**: Business logic in the skeleton would be copied into every app whether
relevant or not, and would have to be deleted on every spin-up — the opposite of a
clean starting point.

### IV. Two-Tier Propagation (Template vs Package)

Change propagation has exactly two tiers, and each kind of change uses the correct
one. Skeleton concerns — toolchain, configs, folder conventions, the spin-up choices,
deploy artifacts — live in the templates and propagate by manual backport (rare,
accepted, because the skeleton stabilizes). Shared visual identity — theme, Header/
Footer, shared components — does NOT live here; it belongs to the future
`@snackbyte/ui` versioned npm package and propagates by version bump.

**Rationale**: GitHub templates are a one-time copy, bad at keeping
frequently-changing styling in sync across subdomains; a versioned package is built
for exactly that. The skeleton stabilizes, so a one-time copy is fine for it.

### V. Uniform Deploy Path (Cloud Run Default)

Every composed app builds into one container image and targets Google Cloud Run by
default. An app with no API is a container that serves built files and exposes no API
routes; an app with an API is the same container plus API routes, whichever server
stack it has. The hub MUST give every app the image recipe for its combination (a
`Dockerfile` and a `.dockerignore`), and the deploy target MUST be a deploy template
that consumes that image with a documented deploy path (`gcloud run deploy` and/or a
Cloud Build config). Further targets are further deploy templates consuming the same
image. Cloud Storage + Cloud CDN is a documented performance-only opt-in for static
apps (instant response, global edge) — never the default and never chosen on cost
grounds.

**Rationale**: One deploy path for every app maximizes uniformity for a solo
maintainer and gives an app with no API a free promotion to one with an API. Cost is a tie at
~$0 (scale-to-zero, per-request-ms billing), so cost cannot decide the default;
uniformity does.

### VI. Prerender By Default

Static, build-time-known content MUST be prerendered to real HTML at build time, not
shipped as an empty shell rendered in the browser. Client-side rendering MUST remain
available for genuinely runtime-driven apps (games, interactive tools), but is the
exception, not the default.

**Rationale**: CSR-ing static content wastes first paint and SEO for content that
never changes. The anti-pattern is client-rendering static content — not using React,
which prerenders cleanly at this scale.

### VII. Pinned, Linted, Type-Safe, Tested

Every app MUST agree on its runtimes and quality gates. Each template MUST pin its
runtime and ship a runnable gate for its stack: the TypeScript templates pin Node 26
LTS, are TypeScript throughout, and ship ESLint + Prettier and Vitest; the C# template
pins the .NET SDK and ships format verification, a build that treats warnings as errors,
and xUnit; the Python template pins its Python release and every package (uv's lockfile)
and ships ruff, mypy in strict mode and pytest. Every template's gate MUST pass on a fresh, unmodified copy, and a composed
app's root gate runs the env-file check and every part's gate. The repository MUST
exclude build artifacts and dependencies from version control, and MUST NOT carry a
secret value: the committed local environment file (`.env`) holds only plain config
declared on its `# config:` line and 1Password `op://` references, the env-file check
fails on anything else, and every other local environment file stays out of version
control.

**Rationale**: A pinned runtime and pre-wired quality gates are what make every
spun-up app behave the same in development and production, and what stop quality from
being re-litigated per app.

### VIII. Speckit Stays in Speckit Spaces

The spec workflow (`specs/`, `.specify/`, `.claude/`) is AI-assist scaffolding. The
shipped artifact MUST stand on its own without it.

- If `specs/` and `.specify/` were deleted, every other file in the repository MUST
  still make sense to a reader.
- Source code (`src/`, `tests/`) MUST NOT reference specs, FRs, NFRs, Constitution
  Principles, User Stories, or any other spec-workflow artifact by name or number.
  Comments describe what the code does and why in terms of the code itself.
- Shipped documentation (`README.md`, `docs/`, build/CI files, scripts) MUST NOT
  reference the spec workflow either. The `docs/` tree is the shipped reference; it
  describes the system, not how the system came to be specified.
- When a comment or doc would say "(per FR-003)" or "see spec 001," it MUST instead
  state the underlying rule directly, or be removed if the citation was the only
  meaning.
- The constitution (`.specify/memory/constitution.md`) is the source of truth for
  these principles and SHOULD be referenced from spec-workflow artifacts (specs,
  plans, tasks). It MUST NOT be cited from `src/`, `tests/`, `README.md`, or `docs/`.
- Exception: `.claude/CLAUDE.md` MAY reference the spec workflow — it is
  AI-instruction space, not a shipped artifact.

**Rationale**: A template is copied into many apps. If shipped files cite FRs or
spec numbers, every spun-up app inherits dangling references to a spec it never had.
The shipped skeleton must read as a self-contained codebase; the spec scaffolding is
how it was built, not part of what ships.

## Technology Stack

The templates' stacks are fixed (deviation requires a constitution amendment):

- **Web template**: TypeScript, Vite, React (chosen because the shared `@snackbyte/ui`
  layer is a component-library problem best-trodden in React), Vitest, ESLint
  (typescript-eslint) + Prettier, Node 26 LTS.
- **Node server template**: TypeScript, Express, Vitest, ESLint + Prettier, Node 26 LTS.
  Also serves an app with no API (its API removed at spin-up).
- **C# server template**: C# on the long-support .NET release (.NET 10 today), ASP.NET Core
  minimal API, xUnit, `dotnet format`. Every Snackbyte .NET project is on that one release and moves
  to the next long-support release (.NET 12) together; none uses a short-support release.
- **Python server template**: Python 3.14, FastAPI on uvicorn, uv, pytest, ruff, mypy (strict).
- **The hub and composed apps' root scripts**: Node (`.mjs`, built-ins only).
- **Host**: Google Cloud Platform — Cloud Run (the default deploy template), Artifact
  Registry for images.

Conventions are adapted from the existing `tonic` app, with Jest replaced by Vitest
and React adopted as the UI layer. `tonic` proved the toolchain; it did NOT prove the
spin-up choices, the stripped skeleton, or the shared-UI layer — those are the new,
unproven work this hub and its templates establish.

## Development Workflow & Quality Gates

- **Spec-driven development**: features follow the Spec Kit flow —
  `/speckit-constitution` → `/speckit-specify` → `/speckit-plan` → `/speckit-tasks`
  → `/speckit-implement`. Specs live at `specs/NNN-short-name/spec.md`, one git
  branch per feature.
- **Constitution gate**: every plan MUST pass a Constitution Check; any violation of
  a principle MUST be justified in writing or the design changed. Unjustified
  complexity is rejected.
- **Quality gate**: snackbyte-base's gate runs the hub's own checks and tests and every
  template's gate, and MUST pass on a fresh copy before the hub is considered green.
  Each template's gate is the gate its part carries into every composed app.
- **Durable decision record**: architecture decisions and their rationale live in the
  feature's spec artifacts (`spec.md`, `research.md`) within `specs/`, never in the
  shipped `docs/` tree (per Principle VIII). Cross-feature platform context lives in
  agent memory.

## Governance

This constitution supersedes other practices for snackbyte-base. When guidance
conflicts, the constitution wins.

- **Amendments** require an explicit edit to this file with a Sync Impact Report and
  a version bump, plus propagation to any dependent templates and docs in the same
  change.
- **Versioning policy** (semantic):
  - **MAJOR** — backward-incompatible governance changes or principle removals/
    redefinitions.
  - **MINOR** — a new principle or section, or materially expanded guidance.
  - **PATCH** — clarifications, wording, and non-semantic refinements.
- **Compliance review**: plans and specs are checked against these principles before
  implementation; reviews verify that changes either comply or carry a written
  justification. The stack in Technology Stack is fixed — changing it is an amendment,
  not a per-app decision.

**Version**: 3.1.0 | **Ratified**: 2026-05-31 | **Last Amended**: 2026-12-23
