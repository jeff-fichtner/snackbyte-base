# Deploying

This app deploys to **Google Cloud Run**, fronted by a global external HTTPS load balancer
shared across the project's apps.

This document covers the half that is **this app's**: how a tag becomes a deploy, the `deploy`
job, the build arguments `cloudbuild.yaml` expects, and how `environments.json` becomes the
environment identity baked into the image. The two halves it does _not_ own:

| Half                                                                      | Owner                                                           |
| ------------------------------------------------------------------------- | --------------------------------------------------------------- |
| The release flow — versions, tags, promotion, repo settings               | `CONSUMING.md` in `jeff-fichtner/snackbyte-release-flow-action` |
| The GCP hosting itself — project, WIF, deploy SA, load balancer, TLS, DNS | `GCP-SETUP.md` in the `project-setup` repo                      |

Placeholders used throughout: `<project>` (GCP project id), `<service>` (Cloud Run service
= app name), `<owner>/<repo>` (GitHub repo), `<region>` (e.g. `us-central1`), `<LB-IP>`
(the load balancer's static IP), `<deployer-SA>` (the build/deploy service account),
`<project-number>` (numeric GCP project number), `<runtime-SA>` (the Cloud Run **runtime**
service account — one per app per environment, and **not** the same account as
`<deployer-SA>`, which only builds and deploys; its id is capped at 30 characters, so use the
short environment token: `<service>-prod-runtime`, `<service>-stg-runtime`).

## The model in one paragraph

The **branch selects the environment**, and the environments are declared in
**`environments.json`** at the repo root — the single source of truth. The default ships two:
`main` → production and `dev` → staging. On push, your CI workflow (added per repo — see below)
runs the quality gate and calls the **`snackbyte-release-flow-action`**, which tags the commit
if the branch is an environment and does nothing if it isn't. A chained `deploy`
job (per-app — see below) authenticates to GCP via **Workload Identity Federation** (keyless),
runs a Cloud Build (`cloudbuild.yaml`) that builds the app's root `Dockerfile` and deploys to
Cloud Run. The image holds the whole app (the built web front end and the server that serves it),
whatever the server is written in: every app's `Dockerfile` takes the same build arguments and
listens on `PORT`, so nothing here depends on the stack.
No manual version bump, no commit pushed back to the branch, no long-lived secret. A `vX.Y.Z`
tag means "passed checks and deployed to the public-face (production) environment";
`vX.Y.Z-dev` means "…to staging." **Adding an environment starts with one row in
`environments.json`** — the derivation, the chip, the noindex header, and the baked identity all
pick it up from there. `release.yml` needs it wired too, before its branch is created and pushed: its
branch in the push trigger's `branches:` (a push to a branch not listed there runs nothing), and,
in the per-app deploy job, its entry in the `environment:` map and its entry in the runtime SA map.
Its service name needs no entry: the job builds it, `<service>` for the public face and
`<service>-<name>` for every other environment, so only one environment may be the public face. Its
runtime SA must be created and granted (item 5 below) before that first push, and where
`<deployer-SA>` is bound per GitHub environment, so must its environment, branch rule and binding;
"The staging environment" below is the worked example, and names the runbook for the rest of the
hosting. The environment an image belongs to is **baked at build time** (immutable, like a serial
number), so `/api/version` reports the environment the image was built for and the frontend and
server never disagree.

## Versioning and the release flow — owned by the Action

How a version is derived, why collisions are structurally impossible, why patch numbers have
gaps, how `dev` → `main` promotion reuses a number, and the repo settings the flow needs
(branch protection among them) all belong to the release-flow Action.

**Read `CONSUMING.md` in `jeff-fichtner/snackbyte-release-flow-action`.** It is the single
source for that half, and nothing here restates it.

What matters for _this_ document: a tag is the deploy signal. `vX.Y.Z` means "passed the gate
and deployed to the public-face environment"; `vX.Y.Z-dev` means "…to staging." Everything
below is about what happens once a tag exists.

## TL;DR — ship a change

1. **To production:** commit to `main` and push. CI runs `npm run check:all`, derives + pushes a
   `vX.Y.Z` tag, then the chained `deploy` job builds and deploys.
2. **To staging:** commit to `dev` and push → `vX.Y.Z-dev` → staging on `<app>.snackbyte.dev`.
3. **Promote:** fast-forward `main` to the `dev` commit (the promotion gate — see the Action's
   `CONSUMING.md`) → prod on
   `<app>.snackbyte.io`, reusing the staging number.
4. Verify through the load balancer (NOT the `*.run.app` URL — it's 404 by design):

   ```bash
   curl -s --resolve <host>:443:<LB-IP> https://<host>/api/version
   ```

   `/api/version` returns `{number, commit, buildDate, environment}` — the runtime record of
   what's deployed. Staging additionally returns an `X-Robots-Tag: noindex` header; production
   does not.

**Manual deploy** — there is exactly one deploy path, `cloudbuild.yaml`. To run it outside CI,
submit the same build CI submits. From a checkout of the tag being deployed, set `TAG` (that tag),
`SERVICE`, `REGION`, `ENV_NAME` (the environment's `name` in `environments.json`: `production`,
`staging`), `RUN_SA` (its runtime SA), `PROJECT` and `DEPLOY_SA` (`<deployer-SA>`) in the shell,
then run:

```bash
gcloud builds submit --config=cloudbuild.yaml \
  --substitutions="TAG_NAME=${TAG:?set TAG},SHORT_SHA=$(git rev-parse --short HEAD),_SERVICE=${SERVICE:?set SERVICE},_REGION=${REGION:?set REGION},_APP_ENV_NAME=${ENV_NAME:?set ENV_NAME},_RUN_SA=${RUN_SA:?set RUN_SA}" \
  --service-account="projects/${PROJECT:?set PROJECT}/serviceAccounts/${DEPLOY_SA:?set DEPLOY_SA}" \
  --default-buckets-behavior=REGIONAL_USER_OWNED_BUCKET \
  --project="${PROJECT}" --region="${REGION}" .
```

The build resolves the environment's facets from `environments.json` by that name. Every value is
required: leave one out and the build fails before anything is built.

There is no `scripts/deploy.sh`, and a `gcloud run deploy --source .` shortcut is not a
substitute: it sets no `--ingress`, so the service comes up reachable on `*.run.app`, bypassing
the load balancer and Cloud Armor; it runs the build and the service under _default_ identities
instead of `<deployer-SA>` and `<runtime-SA>`; and it bakes no version into the frontend bundle.

**Recovery — tag pushed but the deploy failed** (transient GCP/GitHub error): the tag exists but
prod wasn't updated, and re-running the whole workflow would hit the fail-loud "tag exists"
guard. Just **re-run the `deploy` job alone** against the existing tag — `deploy` keys off the
tag and doesn't re-derive, so the guard is never engaged. (A _code_ failure is instead fixed by a
new commit → new tag; the orphaned tag harmlessly becomes a build id with no deploy.)

## The CI workflow

**This app ships no workflow** — you add one per repo from the Action's `CONSUMING.md`, which
owns the recipe, the commit-SHA pin, `fetch-depth: 0`, the job's `contents: write`, and the repo
settings. For an app with parts the recipe is its "Consuming from an app with parts (`web/`,
`server/`)": `ci.yml` checks pull requests, and `release.yml` holds the `release` job, which checks
and tags a push. The rest of this document uses those names.

The one job `CONSUMING.md` gives only as a placeholder is `deploy` — it is per-app, because it names
your GCP project, service account, and Workload Identity provider, and resolves the target from
`environments.json`. That job is this document's job, and the snippet is below.

## The hosting it deploys onto — owned by the setup runbook

Cloud Run behind a shared global HTTPS load balancer. Standing that up — project APIs, keyless
CI auth via Workload Identity Federation, the deploy service account, Cloud Run's ingress and
invoker settings, the load balancer, TLS, and DNS — is **one-time, per-project infrastructure**
that has nothing to do with this app in particular. It would read identically for a Go service
or a static site.

**It lives in `GCP-SETUP.md` in the `project-setup` repo**, alongside the setup checklist that
sequences it. Do it once for the project; each additional app then costs one NEG, one backend,
one host rule, and one DNS record.

What follows here is the half that _is_ specific to this app: the `deploy` job that consumes
those values, and the build arguments this repo's `cloudbuild.yaml` expects.

## The `deploy` job + Cloud Build (per app)

`cloudbuild.yaml` ships with the app; the `validate` and `release` jobs come from `CONSUMING.md`.
The **`deploy` job is per-app** — it names your project/SA/WIF and selects the target from the
branch. In `release.yml`, replace the recipe's placeholder `deploy` job with the block below,
indented two spaces so it sits under `jobs:` beside `release`, and fill the `<…>` placeholders — it
is the one hand-assembly step, so don't change these six load-bearing lines (the **attach contract**):

1. **`needs: release`** — chains deploy onto the tag job in the same run.
2. **`if: github.event_name == 'push' && needs.release.outputs.tag != ''`** — deploy only
   on push, and only if a tag was actually produced (a failed/blocked gate yields no tag → no
   deploy, no silent success).
3. **`ref: ${{ needs.release.outputs.tag }}`** — check out the _tagged_ commit, so the
   build is exactly what was versioned (not whatever `HEAD` drifted to).
4. **the `--substitutions` set** — `TAG_NAME` / `SHORT_SHA` / `_SERVICE` / `_REGION` /
   `_APP_ENV_NAME` / `_RUN_SA` are all required (`cloudbuild.yaml` has no default for any of them
   and the build fails before anything is built). The
   `Resolve environment from manifest` step reads `environments.json` by `github.ref_name` to get
   the environment **name** and its `isPublicFace` facet (the build resolves every facet from the
   manifest by that name; `isPublicFace` is read here only to choose the service). The
   **service name** and the **runtime SA** differ per environment and the manifest carries neither,
   so the same step sets both: it builds the service name (`<service>` for the public face,
   `<service>-<name>` for every other environment) and takes the runtime SA from a map (item 5).
5. **`_RUN_SA`** — the Cloud Run **runtime** service account, mapped per environment in the step
   that sets the service name. `cloudbuild.yaml` has no default for it and fails the build when it
   is empty, so a service can never quietly come up on the project's default compute SA (one
   identity shared by every app in the project). The job stops with an error on an environment the
   map lacks, so a new environment can never run as another one's identity. One SA per app per
   environment; create it and grant it per `GCP-SETUP.md` §"Runtime identity". **Map it explicitly;
   do not build it from `ENV_NAME` the way the service name is built:** a service account id is
   limited to **30 characters**, so `<service>-production-runtime` overflows for any app name past
   11 characters (`rehearsal-board-production-runtime` is 34). The fleet convention is the short
   token — `<service>-prod-runtime` / `<service>-stg-runtime` — which fits up to a 17-character app
   name. Check the length before creating the account: `gcloud` rejects an over-long id, but only
   at create time, long after this file was wired.
6. **`environment:`** — the GitHub environment the job runs in, mapped from the branch to the name
   `environments.json` gives it. GitHub puts it in the subject of the token the job presents to
   GCP, which is what lets `<deployer-SA>` be bound to one environment instead of to the whole
   repository. The line narrows nothing by itself. The binding, and the rule naming the branch that
   may use each environment (GitHub creates an environment without one), belong to the project's
   Workload Identity setup, which `GCP-SETUP.md` owns.

```yaml
deploy:
  name: deploy to Cloud Run
  needs: release
  if: github.event_name == 'push' && needs.release.outputs.tag != ''
  runs-on: ubuntu-latest
  # branch → environment name, as environments.json has it. GitHub reads this before any of the
  # job's steps run, so the step that reads the manifest is too late to set it: a new environment
  # is a row there AND an entry here.
  environment: ${{ fromJSON('{"main":"production","dev":"staging"}')[github.ref_name] }}
  permissions: { contents: read, id-token: write } # id-token for WIF
  env:
    PROJECT_ID: <project>
    REGION: <region>
    WIF_PROVIDER: projects/<project-number>/locations/global/workloadIdentityPools/github-pool/providers/github-provider
    DEPLOY_SA: <deployer-SA>
  steps:
    - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
      with: { ref: '${{ needs.release.outputs.tag }}', fetch-depth: 0 }
    - name: Resolve environment from manifest
      id: target
      run: |
        # The environment NAME + isPublicFace come from environments.json (the source of truth).
        # The service name is per-app, so the manifest doesn't carry it; it is built from those two:
        # the public-face env deploys to <service>, every other env to <service>-<name>.
        ENV_NAME="$(node -p "(require('./environments.json').environments.find(e => e.branch === process.env.GITHUB_REF_NAME) || {}).name || ''")"
        IS_PF="$(node -p "String((require('./environments.json').environments.find(e => e.branch === process.env.GITHUB_REF_NAME) || {}).isPublicFace === true)")"
        if [ -z "$ENV_NAME" ]; then echo "Branch is not an environment — should not reach deploy." >&2; exit 1; fi
        if [ "$IS_PF" = "true" ]; then echo "service=<service>" >> "$GITHUB_OUTPUT"
        else echo "service=<service>-${ENV_NAME}" >> "$GITHUB_OUTPUT"; fi
        echo "app_env_name=${ENV_NAME}" >> "$GITHUB_OUTPUT"
        # Runtime identity: per-app too, and not in the manifest. Unlike the service name, MAP it,
        # don't build it from ENV_NAME. A service account id is capped at 30 characters, so
        # "<service>-production-runtime" overflows for longer app names; the
        # fleet uses the short tokens prod/stg. A new environment is an entry here too: one the
        # map lacks stops the job, rather than running as another environment's identity.
        case "$ENV_NAME" in
          production) RUN_SA="<service>-prod-runtime@<project>.iam.gserviceaccount.com" ;;
          staging) RUN_SA="<service>-stg-runtime@<project>.iam.gserviceaccount.com" ;;
          *) echo "No runtime service account is mapped for environment '${ENV_NAME}': add it to this step." >&2; exit 1 ;;
        esac
        echo "run_sa=${RUN_SA}" >> "$GITHUB_OUTPUT"
    - uses: google-github-actions/auth@7c6bc770dae815cd3e89ee6cdf493a5fab2cc093 # v3.0.0
      with:
        {
          workload_identity_provider: '${{ env.WIF_PROVIDER }}',
          service_account: '${{ env.DEPLOY_SA }}',
        }
    - uses: google-github-actions/setup-gcloud@aa5489c8933f4cc7a4f7d45035b3b1440c9c10db # v3.0.1
    - name: Build & deploy via Cloud Build
      # Through env: these stay data; written inside run: they would be pasted into the script.
      env:
        TAG: ${{ needs.release.outputs.tag }}
        SERVICE: ${{ steps.target.outputs.service }}
        ENV_NAME: ${{ steps.target.outputs.app_env_name }}
        RUN_SA: ${{ steps.target.outputs.run_sa }}
      run: |
        SHORT_SHA="$(git rev-parse --short HEAD)"
        gcloud builds submit \
          --config=cloudbuild.yaml \
          --substitutions="TAG_NAME=${TAG},SHORT_SHA=${SHORT_SHA},_SERVICE=${SERVICE},_REGION=${REGION},_APP_ENV_NAME=${ENV_NAME},_RUN_SA=${RUN_SA}" \
          --service-account="projects/${PROJECT_ID}/serviceAccounts/${DEPLOY_SA}" \
          --default-buckets-behavior=REGIONAL_USER_OWNED_BUCKET \
          --project="$PROJECT_ID" --region="$REGION" .
```

`cloudbuild.yaml` (shipped) first refuses to build unless `TAG_NAME`, `SHORT_SHA`, `_SERVICE`,
`_REGION`, `_APP_ENV_NAME` and `_RUN_SA` are all set, naming every one that is missing (an empty
`TAG_NAME`, `_SERVICE` or `_REGION` also leaves the `images:` names invalid, which Cloud Build may
reject before the first step runs, with its own message); none has a
default, because each differs per deploy, per environment or per app, and a guessed value would
deploy the wrong thing without an error. It then stamps a UTC build date, builds the `Dockerfile`
forwarding `APP_VERSION` / `APP_ENV_NAME` / `BUILD_GIT_COMMIT` / `BUILD_DATE` as build-args (the build resolves the environment's facets from `environments.json` by
`APP_ENV_NAME` and bakes the identity into the web build AND the server), tags the
image `<service>:<TAG>-<sha>`, pushes to Artifact Registry and records the **digest** the registry
assigned, and `gcloud run deploy`s that digest with
`--ingress=internal-and-cloud-load-balancing` (locks the service to the LB on every deploy),
`--service-account=${_RUN_SA}` (the runtime identity, named on every revision), and
runtime env (`NODE_ENV=production`, which a Node server reads, a C# server ignores, since its
host environment is already Production in the image, and a Python server has no use for;
`APP_VERSION`, commit/date, which a Python server does not start without). The environment
identity is
**baked at build time**, not a runtime label, and no build-arg overrides a facet: the chip, the
noindex header and `/api/version` all follow `environments.json`. It does **not** grant the
`allUsers` invoker — that's the one-time manual step (`GCP-SETUP.md` §4).

**Deploy by digest, never by tag.** Anything holding write on the Artifact Registry repository
can re-point a tag between the push and the deploy, and Cloud Run resolves a tag only when the
revision is created. So the push step reads back the digest this service's repository assigned
(`docker inspect`), fails the build if there is none, and the deploy step refuses anything that is
not `<that repository>@sha256:…`. The tags stay on
the image for legibility (History, rollback lookups); they are never what gets deployed.

Non-obvious build flags, each learned the hard way:

- **`--service-account` (on `builds submit`)** — `gcloud builds submit` does **not** auto-run as
  the calling identity; without this it runs as the default compute SA. Set it to
  `<deployer-SA>`. Note there are **two** service accounts in play and they are not
  interchangeable: this one is the _build_ identity, while `_RUN_SA` (passed through to
  `gcloud run deploy --service-account`) is the _runtime_ identity the deployed service runs as.
- **`--default-buckets-behavior=REGIONAL_USER_OWNED_BUCKET`** — **required** whenever a
  user-managed `--service-account` is set on a regional build, or the submit errors on the logs
  bucket.
- The plain `.` submit builds from the uploaded **working tree**, not the tagged commit — the
  `deploy` job checks out the tag first (`ref: <tag>`), so the tree IS the tagged commit.

### Pinned actions

Every `uses:` in the deploy job is pinned to a full commit SHA, with the release it tracks in a
comment. A tag such as `@v3` can be moved by whoever controls that action's repository, and in
this job a moved tag would be arbitrary code running with the federated deploy credential. The
pins are the releases current when this document was last revised. Dependabot
(`package-ecosystem: github-actions`) edits workflow files, not this document, so once the job is
in an app's workflow, the app's own Dependabot moves its pins from there.

### If the app uses Cloud SQL

The app uses no database connector to start with, so `cloudbuild.yaml` names none. An app that reaches a
Cloud SQL instance through Cloud Run's built-in connector adds it as one more required value, set
(not added) on every deploy so each revision declares exactly the instances it can reach rather
than inheriting the last one's:

1. Under `substitutions:`, add `_CLOUDSQL_INSTANCE: ''` (format `project:region:instance`).
2. In the `require` step, add
   `[ -n "${_CLOUDSQL_INSTANCE}" ] || missing="$${missing} _CLOUDSQL_INSTANCE"`.
3. On `gcloud run deploy`, add `--set-cloudsql-instances=${_CLOUDSQL_INSTANCE}`.
4. In the deploy job, pass `_CLOUDSQL_INSTANCE=<project>:<region>:<instance>` in
   `--substitutions`.

The deploy step already sets `CLOUDSDK_CORE_SHOULD_PROMPT_TO_ENABLE_API=false`: the Cloud SQL
flag makes `gcloud` check through Service Usage that the Cloud SQL APIs are on, a call the
deployer has no permission for and should not be made to attempt.

### Cloud Build History legibility

Builds from many apps interleave in one project's History. `cloudbuild.yaml`'s `images:` (tagged
`<service>:vX.Y.Z-<shortsha>`) and `tags:` (`app-<service>`, `ref-vX.Y.Z`, `commit-<shortsha>`)
keep them filterable: `gcloud builds list --filter='tags=app-<service>'`. (Tag values can't
contain `/` or `=`; use `key-value` form.) The History **Ref** column stays blank for a plain
local submit; it's populated only by submitting from a **connected repo** with `--revision=vX.Y.Z`
— an opt-in add-on (next section).

---

## The staging environment (this app's half)

Staging is **a second deploy of the same app, off the `dev` branch, to a second Cloud Run service**
(`<service>-staging`) behind the same load balancer: production on `<app>.snackbyte.io`, staging on
`<app>.snackbyte.dev`. The branch and the derived `-dev` tag already drive it, with no change to
the app.

**Standing it up in GCP** (the runtime identity, the invoker grant, the load balancer, TLS, DNS) is
**"Adding a staging environment to an app"** in `GCP-SETUP.md` in the `project-setup` repo, followed
once per app.

This app's half is what the `deploy` job passes and what the build does with it:

- **`APP_ENV_NAME=staging`.** The job takes the name from `environments.json` and passes it as
  `_APP_ENV_NAME`; the build resolves staging's facets (`isPublicFace: false`, `noindex: true`) from
  the same file and bakes them: chip shown, not indexed. `NODE_ENV` stays `production`, so the real
  version is read.
- **The GitHub environment `staging`**, which the job's `environment:` line names. Where
  `<deployer-SA>` is bound per GitHub environment, `staging` needs its own environment, branch rule
  and binding before the first push to `dev`; without them GCP refuses the deploy after the tag is
  already pushed.

### What the app reports

`/api/version` returns `environment` from the **baked identity** — the environment the image was
built for, decided at build from `environments.json` by `APP_ENV_NAME` and inlined into the compiled
server (and the frontend bundle, so they never disagree). A staging build bakes
`environment: "staging"` with the **real version number** (`NODE_ENV` stays `production`, so the
build's version gate is unaffected). Staging also serves an `X-Robots-Tag: noindex` header (from its
baked `noindex` facet) so it isn't search-indexed; production (facet `noindex:false`) emits no such
header. The **version chip** is shown on staging and hidden on production — driven by the baked
`isPublicFace` facet (production's `true` = public face = chip hidden). App code can branch on the
current environment via the typed `env` accessor (`env.name`, `env.is('staging')`), the same value on
server and frontend.

### Promotion & rollback

- **Promote** staging → prod by fast-forwarding `main` to the `dev` commit (the promotion gate —
  see the Action's `CONSUMING.md`). CI
  reuses the `-dev` number, drops the suffix, deploys prod. The same commit carries both tags; no
  second number is minted.
- **Roll back** either environment without a rebuild: each Cloud Run service keeps its revision
  history. `gcloud run services update-traffic <service|service-staging> --to-revisions=<prev>=100`
  flips back. The `vX.Y.Z[-dev]` tags map a number → its image for finding the revision to pin.

---

## Operational gotchas

- **For a deploy that failed _after_ tagging**, re-run the `deploy` job alone (see Recovery,
  above) — don't re-run the tag job.
- Version-line questions — an unexpected "tag already exists", or `main` running ahead of `dev`
  after a hotfix — are release-flow behavior: see `CONSUMING.md` in
  `jeff-fichtner/snackbyte-release-flow-action`.
- **The committed `.env` stays out of the image.** It is local-development config, and its
  secrets are 1Password references that only `op run` resolves. `.dockerignore` excludes every
  `.env*`, so the web build's `scripts/load-env.mjs` finds no file. Drop that line and a build
  whose `.env` holds a reference stops at the env guard. The running service reads only the
  environment its deploy sets.
- **The job's credentials stay out of the upload.** `google-github-actions/auth` writes
  `gha-creds-<id>.json` into the checkout, and `gcloud builds submit` uploads every file `.gitignore`
  does not name. The app's `.gitignore` names it (`gha-creds-*.json`). Without that line, whoever can
  read the source bucket can act as the deployer until the job ends. A `.gcloudignore`, if the app
  adds one, replaces `.gitignore` here and needs the line too.
- `gcloud` auth expiry, the `google-github-actions` Node deprecation, and other
  infrastructure-side gotchas are in `GCP-SETUP.md` (`project-setup` repo).
