# shared-workflows

Reusable GitHub Actions workflows for the OnroerendErfgoed repositories. A project repo keeps only a thin caller workflow; the logic lives here.

| Workflow | Does | Caller template |
| --- | --- | --- |
| [`python-tests.yml`](.github/workflows/python-tests.yml) | Installs a Python project, starts PostGIS / Redis / Elasticsearch, lints, runs the tests and reports coverage | [`templates/ci.yml`](templates/ci.yml) |
| [`frontend-tests.yml`](.github/workflows/frontend-tests.yml) | Installs a frontend project with pnpm, yarn or npm (with GitHub Packages), lints and runs the tests | [`templates/frontend-tests.yml`](templates/frontend-tests.yml) |
| [`changelog-draft.yml`](.github/workflows/changelog-draft.yml) | When a `release x.y.z` PR from `develop` into `main`/`master` is opened: bumps the version and writes the grouped changelog section to the PR branch | [`templates/changelog-draft.yml`](templates/changelog-draft.yml) |
| [`release-draft.yml`](.github/workflows/release-draft.yml) | When that PR is merged: creates a draft GitHub release from the changelog section | [`templates/release-draft.yml`](templates/release-draft.yml) |
| [`python-release.yml`](.github/workflows/python-release.yml) | When a release is published: builds the sdist and wheel of a library and uploads them to the internal package index with twine, or hands them to a publish job for public PyPI | [`templates/python-release.yml`](templates/python-release.yml), [`templates/python-release-pypi.yml`](templates/python-release-pypi.yml) |
| [`pr-labeler.yml`](.github/workflows/pr-labeler.yml) | Labels a PR based on its branch name | [`templates/pr-labeler.yml`](templates/pr-labeler.yml) |
| [`dependency-track.yml`](.github/workflows/dependency-track.yml) | On PRs and nightly: SBOMs to Dependency-Track, a Risicoscore per finding, one issue per vulnerable library, red build from a configurable level | [`templates/dependency-track.yml`](templates/dependency-track.yml) |

Call them with the major version tag:

```yaml
jobs:
  test:
    uses: OnroerendErfgoed/shared-workflows/.github/workflows/python-tests.yml@v1
    permissions:
      contents: read
      pull-requests: write
    with:
      test-command: pytest tests --cov=myapp --cov-report=xml:"$COVERAGE_XML"
```

Triggers, branch and `paths:` filters always stay in the caller. A called workflow can only use the `GITHUB_TOKEN` permissions the calling job grants, so every caller job sets the `permissions:` listed below.

## `python-tests.yml`

One job per Python version in `python-versions`. Commands run in `working-directory` with the project's virtualenv on the `PATH`, so `flake8`, `ruff`, `pytest` etc. work without activating it.

| Input | Type | Default | Description |
| --- | --- | --- | --- |
| `test-command` | string | **required** | Test command. Write the coverage XML to `$COVERAGE_XML`. |
| `runs-on` | string | `self-hosted` | Runner label, or a JSON list of labels. Public repos must use `ubuntu-latest`. |
| `python-versions` | string | `["3.11"]` | JSON list of Python versions. |
| `allow-prereleases` | boolean | `false` | Allow pre-release Python versions. |
| `working-directory` | string | `.` | Where install, lint and test commands run. |
| `installer` | string | `pip-sync` | `pip-sync` (pip-tools + `pip install -e .`), `pip` (`pip install -r` + `pip install -e .`) or `uv` (`uv sync --locked`). |
| `requirements-file` | string | `requirements-ci.txt` | For `pip-sync` and `pip`. |
| `install-command` | string | `""` | Replaces the default install. `pip-sync`/`pip` still get a virtualenv. |
| `skip-build-hooks` | boolean | `true` | Sets `HATCH_BUILD_NO_HOOKS=true` during the install. |
| `linter` | string | `flake8` | `flake8`, `ruff` (`ruff check`) or `none`. See [Linting](#linting). |
| `lint-command` | string | `auto` | `auto` runs the command of `linter`; any other value replaces it; empty skips the lint. |
| `db-setup-command` | string | `""` | Prepares the test database; `$PG_CONTAINER` is the postgres container id, e.g. `scripts/reset_db_test.sh "$PG_CONTAINER"`. |
| `postgres` | boolean | `false` | Start PostGIS on port 5432 (`POSTGRES_PASSWORD=password`, trust auth). |
| `postgres-image` | string | `postgis/postgis:13-3.3-alpine` | |
| `postgres-db` | string | `""` | `POSTGRES_DB`. |
| `redis` | boolean | `false` | Start Redis on port 6379. |
| `redis-image` | string | `redis` | |
| `elasticsearch-version` | string | `""` | Start Elasticsearch (single node, no security) on port 9200. `8` or `9` for the version in the `ES_VERSION_8` or `ES_VERSION_9` Actions variable (org or repo), with `8.2.0` / `9.2.1` as default when the variable isn't available, or a specific version, e.g. `9.2.1`. The version used is in `$ELASTICSEARCH_VERSION` for the lint, test and DB setup commands. Also sets the sysctl limits it needs. |
| `elasticsearch-java-opts` | string | `""` | `ES_JAVA_OPTS`. Falls back to the `ES_JAVA_OPTS` Actions variable (org or repo), then to `-Xms128m -Xmx128m`. |
| `coverage` | string | `orgoro` | `orgoro` (PR comment with thresholds, PRs only), `coveralls` or `none`. |
| `coverage-file` | string | `coverage.xml` | Coverage XML, relative to `working-directory`. Its absolute path is in `$COVERAGE_XML`. |
| `coverage-source-dir` | string | `""` | `sourceDir` for orgoro/coverage. |
| `coverage-threshold-all` / `-new` / `-modified` | number | `0.8` / `0.9` / `0.8` | orgoro/coverage thresholds. |
| `timeout-minutes` | number | `15` | Per job. |

Permissions: `contents: read`, `pull-requests: write`. Secrets: none.

### Linting

The lint step runs after the install and the DB setup, before the tests, in `working-directory`. Choose the linter in the caller with `linter`:

```yaml
jobs:
  test:
    uses: OnroerendErfgoed/shared-workflows/.github/workflows/python-tests.yml@v1
    with:
      linter: ruff # flake8 when left out
      test-command: pytest --cov=myapp --cov-report=xml:"$COVERAGE_XML" tests
```

| Caller sets | Runs |
| --- | --- |
| nothing | `flake8` |
| `linter: flake8` | `flake8` |
| `linter: ruff` | `ruff check --output-format=github` (findings show as annotations on the PR) |
| `linter: none` | no lint |
| `lint-command: <command>` | `<command>` instead of the linter's command, e.g. `ruff check && ruff format --check` or `flake8 myapp tests` |
| `lint-command: ""` | no lint (same as `linter: none`) |

- The linter is not installed by the workflow: add `flake8` or `ruff` to the project's CI dependencies (`requirements-ci.txt`, the requirements file of `pip`, or the dev group for `uv`).
- Configure it in the project as usual: `.flake8`, `setup.cfg` or `tox.ini` for flake8; `[tool.ruff]` in `pyproject.toml` or `ruff.toml` for ruff.
- Moving a repo from flake8 to ruff: replace `flake8` by `ruff` in its CI dependencies, move the settings to `[tool.ruff]`, and add `linter: ruff` to the caller.

## `frontend-tests.yml`

Sets up Node.js, enables pnpm or yarn with corepack (the version from `packageManager` in `package.json`, else corepack's default; yarn without `packageManager` is yarn 1), installs the dependencies, and runs the lint and test commands in `working-directory`.

During the install, a temporary user-level `.npmrc` points `@OnroerendErfgoed` at GitHub Packages and holds the registry tokens as `${...}` references to environment variables. It is removed after the install, so the lint and test commands never see the tokens, and the project's own `.npmrc` is left alone. (pnpm does not expand environment variables in auth settings of a project `.npmrc`.)

For projects whose frontend is built through the Python package (a hatch build hook with `pip install -e .`), use `python-tests.yml` with `skip-build-hooks: false` instead.

| Input | Type | Default | Description |
| --- | --- | --- | --- |
| `test-command` | string | **required** | Test command, e.g. `pnpm test:unit`. |
| `runs-on` | string | `self-hosted` | Runner label, or a JSON list of labels. Public repos must use `ubuntu-latest`. |
| `node-version` | string | `22` | Node.js version. Ignored when `node-version-file` is set. |
| `node-version-file` | string | `""` | File with the Node.js version (e.g. `frontend/.nvmrc`), relative to the repository root. |
| `working-directory` | string | `frontend` | Directory with the `package.json`. |
| `package-manager` | string | `pnpm` | `pnpm`, `yarn` or `npm`. |
| `install-command` | string | `""` | Replaces the default install: `pnpm install --frozen-lockfile`, `yarn install --frozen-lockfile` or `npm ci`. |
| `lint-command` | string | `""` | Empty to skip. |
| `github-packages` | boolean | `true` | Install `@OnroerendErfgoed` packages from GitHub Packages, with the `GITHUB_TOKEN`. |
| `timeout-minutes` | number | `15` | |

| Secret | Required | Description |
| --- | --- | --- |
| `npm-token` | no | Token for registry.npmjs.org, for private packages there. Repos name this secret differently, so pass it explicitly: `npm-token: ${{ secrets.NPM_GOV_FLANDERS }}`. |

Permissions: `contents: read`, `packages: read`.

## `changelog-draft.yml`

Runs for open pull requests from `develop` (see `source-branch`) titled `release x.y.z`, when they are opened, reopened, get new commits (`synchronize`), or their title is edited. The caller's trigger limits the target branches to `main`/`master`. It:

1. bumps the version in every `pyproject.toml` (+ `uv.lock`), `package.json` (+ `package-lock.json`), Sphinx `conf.py` in a `doc`/`docs` directory (`release` gets `x.y.z`; `version` gets `x.y` when it held a short version, else `x.y.z`) and `CITATION.cff` (`version`, and `date-released` set to today);
2. collects the issues of this release: the milestone `x.y.z`, the issues closed by the PRs merged into `develop` that are part of this release, and issue numbers in their branch names (`feature/123_foo`);
3. prepends a `x.y.z (DD-MM-YYYY)` section to the changelog, grouped as below, and commits it to the PR branch;
4. posts the list as a PR comment, with the merged PRs that have no linked issue.

**Redrafting.** When the changelog already has a section for `x.y.z` as its newest section, a later run replaces that section (with today's date) instead of adding a second one, so issues added after the first draft end up in the changelog. When the last commit that changed the changelog on the PR branch is not the workflow's own release commit (someone edited it by hand, e.g. on `develop`), the section is kept as it is: the version is still bumped, and the PR comment shows the current issue list and says which changelog was kept, so missing issues can be added by hand. Delete the section to get a fresh draft. A section for `x.y.z` below a newer one is a released version and is left alone, with a warning. The changelog follows along by itself when a PR is merged into `develop` (a new commit on the release PR). For issues only added to the milestone, re-run the last *Changelog draft* run from the PR's **Checks** tab (*Re-run all jobs*): the issues are looked up again on every run. With a `RELEASE_TOKEN`, the release commit triggers one more run, which finds nothing to change.

Each issue is listed once, in the first category it matches (so an issue labelled `bug` and `security` is a security fix). The categories are shown in the order of the table, except 🔒 Security, which comes last. Empty categories are left out. Issues of type `Deploy` are administrative and never listed; sub-issues of a `Deploy` issue are listed without it as their parent.

| Category | Matches |
| --- | --- |
| 💥 Breaking changes | label `breaking` |
| 🔒 Security | label `security` |
| 🐛 Bugs | issue type `Bug`, or label `bug` / `fix` |
| ✨ Features | issue type `Feature` or `Collection`, or label `enhancement` / `feature` |
| 🧹 Other | everything else, including issue type `Task` |

Sub-issues are listed under their top-level parent issue, in the parent's category, also when the parent itself is not part of the release (deeper sub-issues are listed under the top-level parent too). A parent in another repository is shown as `owner/repo#123`. In `.rst` changelogs the nested list gets the blank lines reStructuredText needs. If the parents can't be looked up, the issues are listed without nesting and the run shows a warning.

```
✨ Features

- Extra data type - rapporten archeologie (#291)
  - Dupliceer notas & toelatingen_archeologie types (#293)
  - Rename ArcheologieGisPubliekMatview (#303)
```

The changelog is `CHANGES`, `CHANGELOG` or `HISTORY` (`.rst`, `.md` or `.txt`) at the shallowest level where one exists, so `proces/CHANGES.rst` is found when there is none at the root. `node_modules`, vendored directories (`vendor`, `libraries`, `roles`, …) and `docs` are ignored. The heading style is taken from the file's content: `## x.y.z (date)` headings get `### 💥 Breaking changes` sub-headings, underlined `x.y.z (date)` headings get plain category lines.

| Input | Type | Default | Description |
| --- | --- | --- | --- |
| `source-branch` | string | `develop` | Only run for PRs from this branch. Empty for any branch. |
| `changelog-path` | string | `""` | Changelog(s) to update, comma-separated, instead of finding them. |

| Secret | Required | Description |
| --- | --- | --- |
| `RELEASE_TOKEN` | no | Token to push the release commit with. Pushes with `GITHUB_TOKEN` don't trigger CI on that commit, and may be blocked by branch protection. |

| Output | Description |
| --- | --- |
| `version` | The release version. |
| `changelog` | The new section, without the version heading. |

Permissions: `contents: write`, `issues: read`, `pull-requests: write`.

## `release-draft.yml`

Runs when a pull request from `develop` (see `source-branch`) into `main`/`master` is merged, as a separate workflow from the changelog draft. Takes the version from the PR title, or from the topmost heading in the changelog, and creates (or updates) a **draft** release with that version's changelog section as notes, targeting the merge commit. Category lines become `###` headings. The tag is created when someone publishes the draft.

| Input | Type | Default | Description |
| --- | --- | --- | --- |
| `source-branch` | string | `develop` | Only run for merged PRs from this branch. Empty for any branch. |
| `changelog-path` | string | `""` | Changelog to read, instead of finding it. |
| `tag-prefix` | string | `""` | Prefix for tag and release name, e.g. `v`. |
| `prerelease` | boolean | `false` | Mark the release as a pre-release. |

| Output | Description |
| --- | --- |
| `version` | The release version. |
| `tag_name` | Tag of the draft release. |
| `html_url` | URL of the draft release. |

Permissions: `contents: write`.

## `python-release.yml`

Builds the sdist and wheel with `python -m build` (so with the project's own build backend, e.g. hatchling), runs `twine check`, saves both as a workflow artifact, and uploads them with `twine upload -r internal`. The wheel and the sdist are uploaded one at a time; a failed upload is retried up to 3 times, after 5, 10 and 20 seconds, with `--skip-existing`, because the internal index can answer 503 for a few seconds right after an upload. Meant for the internal libraries (`oe_utils`, `oe_geoutils`, `pyramid_oeauth`, …): the caller triggers it when the draft release from `release-draft.yml` is published.

When it runs for a tag (a `release` event, or started by hand on a tag), the package version must equal the tag without `tag-prefix`, so a release whose `pyproject.toml` wasn't bumped is not uploaded.

The index URL, username and password are secrets of the calling repo (or organization); nothing about the index is in this public repo. Only the upload step gets them: it writes them to a temporary `.pypirc` (mode `600`, in `runner.temp`) as the `internal` repository and passes it with `--config-file`. The file and the built distributions are removed at the end of the job, also when it fails, because self-hosted runners keep their disk. The build itself (and any build hooks) runs without the secrets.

The internal index is only reachable from our network, so the default runner is `self-hosted`.

| Input | Type | Default | Description |
| --- | --- | --- | --- |
| `runs-on` | string | `self-hosted` | Runner label, or a JSON list of labels. Must be able to reach the internal index. |
| `python-version` | string | `3.11` | Python version to build with. |
| `working-directory` | string | `.` | Directory with the `pyproject.toml`. |
| `build-command` | string | `""` | Replaces `python -m build`. Must write the sdist and wheel to `$DIST_DIR`. |
| `tag-prefix` | string | `""` | Prefix of the release tag, e.g. `v`. |
| `upload` | boolean | `true` | `false` to only build and check, e.g. on pushes to `develop`. |
| `skip-existing` | boolean | `false` | Pass `--skip-existing` to twine, for re-runs after a partial upload. |
| `artifact-name` | string | `dist` | Name of the workflow artifact with the sdist and wheel (kept 7 days). |
| `timeout-minutes` | number | `15` | |

| Secret | Required | Description |
| --- | --- | --- |
| `pypi-url` | when uploading | Upload URL of the internal index (the `repository` in `.pypirc`). |
| `pypi-username` | when uploading | |
| `pypi-password` | when uploading | |

Repos name these secrets differently, so pass them explicitly, e.g. `pypi-password: ${{ secrets.PYPI_INTERNAL_PASSWORD }}`.

| Output | Description |
| --- | --- |
| `version` | The version that was built. |
| `artifact-name` | Name of the workflow artifact with the sdist and wheel. |

Permissions: `contents: read`.

### Public PyPI

Public libraries (e.g. `crabpy_pyramid`) are published to pypi.org with [trusted publishing](https://docs.pypi.org/trusted-publishers/), so no PyPI token is stored. PyPI doesn't accept trusted publishing from inside a reusable workflow, so the upload is a job in the caller: [`templates/python-release-pypi.yml`](templates/python-release-pypi.yml) calls `python-release.yml` on `ubuntu-latest` with `upload: false`, and its `publish` job downloads the artifact and uploads it with [pypa/gh-action-pypi-publish](https://github.com/pypa/gh-action-pypi-publish). The publish job only runs for tags.

Setup, once per repo:

1. On pypi.org, under the project's **Manage → Publishing**, add a GitHub trusted publisher: owner `OnroerendErfgoed`, the repository, the caller's workflow file name (e.g. `python-release.yml`, not the shared workflow) and environment `pypi`.
2. In the repository's **Settings → Environments**, create the `pypi` environment. Required reviewers or a tag rule there limit who can publish.

Public repos must not use the self-hosted runners, and get no internal index secrets.

## `pr-labeler.yml`

Adds labels to a new PR based on its branch name, with [TimonVS/pr-labeler-action](https://github.com/TimonVS/pr-labeler-action) and the calling repo's `.github/pr-labeler.yml`.

| Input | Type | Default | Description |
| --- | --- | --- | --- |
| `configuration-path` | string | `.github/pr-labeler.yml` | Labeler configuration in the calling repo. |

Permissions: `contents: read`, `pull-requests: write`.

## `dependency-track.yml`

Scans a project's dependencies for known vulnerabilities with Dependency-Track and scores every finding with the OE risk formula. Dependency-Track keeps **one version of the project per environment** (`dev`, `test`, `prod`), holding the code deployed there. The caller template runs it in three ways:

| Trigger | What is scanned | Version in Dependency-Track | Issues | Sentry |
| --- | --- | --- | --- | --- |
| **Deploy**: `gh workflow run dependency-track.yml -f environment=prod -f ref=2.14.0` | the deployed ref, which is recorded first | `prod` | prod only | yes |
| **Nightly** (schedule, or a manual run without `environment`) | the commit recorded for each environment; one job per environment | `dev`, `test`, `prod` | prod only | yes |
| **Pull request** to `main`/`master` | the PR | `pr-<number>`, deleted when the job ends | yes | no (the PR fails) |

An environment without a recorded deployment is skipped by the nightly run, except `prod`, which then scans `main` or `master` (also in a repository whose default branch is `develop`). A manual run with `environment` but without `ref` rescans that environment's recorded deployment.

The deploy and the nightly run start from the default branch and check out the deployed commit themselves, so the caller workflow must be on the default branch, and older tags without it can still be scanned.

**The deploy record.** A deploy stores, on `<project> <environment>`, the properties `deploy/ref`, `deploy/sha`, `deploy/time` (UTC), `deploy/by` (the GitHub user who started the run) and `deploy/run`, before anything is built, so a failing scan never loses it. After the scan it adds `deploy/version` (from `pyproject.toml`) and sets the project description, e.g. *Deployed 2.14.0 (2.14.0 at a1b2c3d) on 2026-11-17 14:02 CET by jdoe*, which is the first thing you see when you open the project. The nightly run scans the recorded `deploy/sha`, so a branch that moved on after the deploy is not mistaken for what runs. Every scan outside PRs also keeps the scoring inputs as `risk/icr-b`, `risk/icr-i`, `risk/icr-c`, `risk/exposure` and `risk/epss-threshold`, so the server SBOMs of the same project (OS and services, uploaded by the Wazuh server) can be scored the same way.

1. **SBOMs.** The backend SBOM comes from `uv.lock` (`uv export --no-dev`), or with `sbom-source: requirements` from a pinned requirements file ([cyclonedx-py](https://github.com/CycloneDX/cyclonedx-python)). With `sbom-source: none` there is no backend SBOM and no `<project>-backend`: only the frontends are scanned, and the app version comes from `package.json` (in `backend-directory`, else the first frontend directory) instead of `pyproject.toml`. That is for a Node app such as a Nuxt site (campagnewebsite); there, `frontend-scope: lockfile` is the right scope, since the server runs its own `node_modules`, not just what a browser bundle ships. Each of the `frontend-directories` is installed with the package manager of its lockfile (pnpm, yarn or npm; pnpm and yarn through corepack, so `packageManager` in `package.json` is respected). Yarn 2+ reads neither `.npmrc` nor `HTTP(S)_PROXY`, so it gets the registry tokens from a temporary `.yarnrc.yml` and the runner's proxy as `YARN_HTTP(S)_PROXY`. With `frontend-scope: bundle` (default) a production build then records every npm package that reaches the browser: for Vue, `vite build` with `vite.config.*`; for Aurelia, webpack with `webpack.config.*` called as `({ production: true }, {})`. That covers modules in the bundle, Sass partials, assets, and files copied out of `node_modules` (`vite-plugin-static-copy`, `copy-webpack-plugin`); build tooling and devDependencies stay out. A directory without a bundler config, or whose build fails, falls back to its whole lockfile ([syft](https://github.com/anchore/syft)), with a warning; so does every directory with `frontend-scope: lockfile`. All frontends go to Dependency-Track as one SBOM, so during a migration the Aurelia and the Vue app are scanned together. The packages a frontend's `package.json` declares are its direct dependencies in that SBOM (the root's `dependsOn`); with uv, the backend SBOM has the full dependency graph. A `requirements` backend has none.
2. **Upload.** The SBOMs go to `<project>-backend` and `<project>-frontend`, children of `<project>`, all with the environment as version; `prod` is marked latest. The parent is classified as an application, the children as libraries (Wazuh adds `<project>-os` as operating system, `<project>-services` as platform and `<project>-database` as data). The job waits for the analysis. Scans of one environment never run at the same time; a new push to a PR cancels the scan of the previous one. A PR's throwaway version is deleted at the end of its job, also when it failed or was cancelled; one left behind anyway is deleted by the nightly run once the PR is closed.
3. **Risicoscore** per finding: `Impact x (CVSS weight + exploitability + exposure)`, with Impact = max(`icr-b`, `icr-i`, `icr-c`); CVSS weight <4.0: 1, 4.0-6.9: 2, 7.0-8.9: 3, >=9.0: 4 (v4, else v3, else the severity); exploitability CISA KEV: 3, EPSS >= `epss-threshold`: 2, else 1. Levels: Laag-middel <= 20, Hoog 21-35, Kritiek >= 36. The GHSA, PYSEC and CVE records of one issue count once. The job summary lists every finding with its calculation, e.g. `35 = 5 × (3 + 1 + 3)`.
4. **Issues** (pull requests and `prod`). Every library with findings from `ticket-level` gets one issue, listing all its advisories and the versions in use, labelled `ticket-labels` plus `backend` and/or `frontend` for the project(s) it is in (labels are only ever added, so labels set by hand stay). A hidden marker finds it again: an open issue is updated, never duplicated. Issues are never closed automatically; a closed issue, *completed* or *not planned*, is reopened by a `prod` scan while the library still has findings (PR runs leave it closed). Accepted risks are recorded in Dependency-Track instead, see below. `dev` and `test` only show their findings in Dependency-Track and Sentry.
5. **Fail** when the highest finding reaches `fail-level`.
6. **Sentry** (every environment, not on PRs). When the job fails on `fail-level` and the caller passes the `sentry-dsn` secret, the findings at `fail-level` go to Sentry as one event: level `fatal` for Kritiek (`error` for Hoog), message `<repo> <environment>: Kritiek, Risicoscore 45 (2 findings in 2 libraries)`, environment the environment, release the app version, tags `repository`, `max_level`, `max_risk` and `tier` (backend/frontend), and links to the run, the issues and Dependency-Track. The fingerprint is the repository and the environment: one Sentry issue per repo and environment, which every failing run adds an event to. A failed send shows as an error in the log, but does not change the result.
7. **Failed scans** (every environment, not on PRs). When a step breaks off before the job gets to the fail-level check (the SBOM, a frontend build, the Dependency-Track session or upload, the score, the issues), the environment goes unchecked: the job sends one event to Sentry, to `sentry-tooling-dsn`, or to `sentry-dsn` when that is not passed. Level `error`, message `<repo> <environment>: Dependency-Track scan failed (<step>)`, tags `repository`, `kind: scan-failed` and `step`, a link to the run; fingerprint `dependency-track-scan-failed`, repository and environment. A failing plan job (no session, so nothing is scanned) does the same with environment `all` for the nightly run. Failing on `fail-level` is not a failed scan and is not reported here. A job that hits `timeout-minutes` is cancelled before it can report.

There is no API key. The job exchanges its GitHub OIDC token for a short-lived Dependency-Track session ([workload identity federation](https://dependencytrack.github.io/docs/next/guides/administration/configuring-workload-identity-federation/), Dependency-Track 5.2+). Under Administration > Access Management in Dependency-Track, once per instance:

1. **Service account** `github-ci` with the permissions `BOM_UPLOAD`, `PROJECT_CREATION_UPLOAD`, `VIEW_PORTFOLIO` and `VIEW_VULNERABILITY` (reading the findings), `PORTFOLIO_MANAGEMENT_CREATE` (parent project, new properties), `PORTFOLIO_MANAGEMENT_READ` (reading the deploy record), `PORTFOLIO_MANAGEMENT_UPDATE` (properties, description) and `PORTFOLIO_MANAGEMENT_DELETE` (throwaway PR versions), and no API key. Dependency-Track cannot limit deleting to some versions: the workflow only deletes `pr-<number>` versions, but the account could delete any project.
2. **Workload identity provider** `github-actions`: type OpenID Connect, issuer `https://token.actions.githubusercontent.com`, audience `https://<dependency-track hostname>`, signing keys discovered from the issuer.
3. **Two bindings** on `github-ci` for provider `github-actions`, because GitHub uses two subject formats: `repo:OnroerendErfgoed/*`, and `repo:OnroerendErfgoed@1157802/*` for repositories created after 2026-07-15. Both with the condition `claims.repository_owner_id == "1157802"`.

| Input | Type | Default | Description |
| --- | --- | --- | --- |
| `environment` | string | `""` | Environment just deployed: `dev`, `test` or `prod`. Empty: every environment (nightly). Ignored on pull requests. |
| `ref` | string | `""` | Branch, tag or commit deployed to `environment`; recorded, then scanned. Empty: rescan the recorded deployment. |
| `icr-b`, `icr-i`, `icr-c` | number | required | ICR3.0 Beschikbaarheid, Integriteit, Confidentialiteit, 1-5. |
| `exposure` | number | required | 1 = internal and isolated, 2 = reachable internally, 3 = reachable from outside. |
| `epss-threshold` | string | `0.1` | EPSS score from which a finding counts as exploited in the wild. |
| `fail-level` | string | `Kritiek` | `Kritiek`, `Hoog` or `none`. |
| `ticket-level` | string | `Hoog` | `Kritiek`, `Hoog`, `Laag-middel` or `none`. |
| `ticket-labels` | string | `security,dependencies` | Comma-separated; the first one finds existing issues. |
| `runs-on` | string | `self-hosted` | Runner label, or a JSON list of labels. Public repos must use `ubuntu-latest`. |
| `project-name` | string | `""` | Parent project. Defaults to the repository name. |
| `backend-directory` | string | `.` | Directory holding `pyproject.toml` and `uv.lock` (or the requirements file). |
| `sbom-source` | string | `uv` | `uv` (`uv.lock`), `requirements` (`requirements-file`), or `none` for a project without a Python backend (needs `frontend-directories`). |
| `requirements-file` | string | `requirements.txt` | Pinned runtime requirements, relative to `backend-directory`, for `sbom-source: requirements`. |
| `frontend-directories` | string | `""` | Frontend directories, separated by spaces, commas or newlines; each with `package.json`, a lockfile and `vite.config.*` or `webpack.config.*`. Empty for no frontend. |
| `frontend-scope` | string | `bundle` | `bundle` (what a production build ships) or `lockfile` (everything in the lockfiles). |
| `node-version` | string | `22` | For the frontends. |
| `github-packages` | boolean | `true` | Install `@OnroerendErfgoed` frontend packages from GitHub Packages, with the job's token. |
| `server-hostname` | string | `""` | Falls back to the `DEPENDENCY_TRACK_HOSTNAME` Actions variable (org or repo), then to `test-dependencytrack.onroerenderfgoed.be`. |
| `workload-identity-provider` | string | `github-actions` | Provider name in Dependency-Track. |
| `service-account` | string | `github-ci` | Service account in Dependency-Track. |
| `timeout-minutes` | number | `30` | Per scan job. |

Permissions: `contents: read`, `id-token: write`, `issues: write`, `packages: read`, `pull-requests: read` (the nightly run checks whether a leftover PR version's PR is closed). Secrets: `sentry-dsn` (optional), the DSN of the shared `dependency-track` project in Sentry, kept as the organization secret `DEPENDENCY_TRACK_SENTRY_DSN`; `sentry-tooling-dsn` (optional), a separate Sentry project for failed scans (see below); we don't use it, failed scans go to `sentry-dsn`; `npm-token` (optional), a token for registry.npmjs.org for frontends with private packages there (e.g. `@govflanders`), as in `frontend-tests.yml`:

```yaml
    secrets:
      sentry-dsn: ${{ secrets.DEPENDENCY_TRACK_SENTRY_DSN }}
      npm-token: ${{ secrets.NPM_GOV_FLANDERS }} # only for private npm packages
```

In Sentry, an alert on that project (Monitors > Alerts) decides who hears about it: the triggers *a new issue is created* and *a resolved issue regresses* alert once per repo and environment, and again when it comes back after being resolved. Filter on the environment to route prod differently from dev and test.

### Accepting a risk

An advisory that does not apply to us gets a **vulnerability policy** in Dependency-Track (Policy Management > Vulnerability Policies; needs `POLICY_MANAGEMENT`) with *suppress* on. Suppressed findings are left out of the scan: no score, issue, failure or Sentry alert. A new advisory for the same library still shows up. Use a policy rather than suppressing a single finding, which only applies to one project version (and every environment and PR is a separate version).

Example: setuptools cannot be upgraded to a fixed version (>= 84.1.0) because of pyramid, and its two advisories only apply to macOS and Windows, while we build and deploy on Linux:

| Field | Value |
| --- | --- |
| Name | `setuptools: macOS/Windows-only advisories` |
| Condition | `component.name == "setuptools" && vuln.id in ["GHSA-h35f-9h28-mq5c", "PYSEC-2026-3447", "GHSA-xmj3-9gf7-h52w"]` |
| Analysis | *Not affected*, justification *Requires environment* |
| Details | GHSA-h35f-9h28-mq5c (= PYSEC-2026-3447): MANIFEST.in exclusion bypass when building an sdist, only on macOS APFS/HFS+. GHSA-xmj3-9gf7-h52w: Windows path escape during legacy wheel installation. We build and deploy on Linux only; setuptools cannot go to >= 84.1.0 because of pyramid. |
| Suppress | on |
| Valid until | one year ahead, to review it again |

List every ID the job summary shows for an advisory (`GHSA-… = PYSEC-… = CVE-…`): Dependency-Track keeps them as separate findings. Add `&& project.name == "<repository>"` to accept a risk for one project only.

## Versioning

Callers use the major tag `@v1`, which always points to the latest `v1.x.y` release.

- **Patch / minor** (`v1.x.y`): fixes and new optional inputs that keep the defaults. `v1` moves to the new release.
- **Major** (`v2.0.0`): renamed or removed inputs, changed defaults, new required secrets or permissions. Repos opt in by changing `@v1` to `@v2`.

Every release gets an entry in [CHANGELOG.md](CHANGELOG.md).

### Releasing

1. In a PR, move the changes in `CHANGELOG.md` under a `## x.y.z (YYYY-MM-DD)` heading, and merge it.
2. Tag the merge commit on `main` and create the release with the changelog entry as notes:

   ```bash
   git switch main && git pull
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin vX.Y.Z
   gh release create vX.Y.Z --verify-tag --title vX.Y.Z --notes "..."
   ```

3. Point the major tag at the new release, so callers on `@v1` get it:

   ```bash
   git tag -f -a v1 -m "v1 -> vX.Y.Z" vX.Y.Z^{}
   git push -f origin v1
   ```

   Both are annotated tags, so they have different hashes; check that they point to the same commit (the `^{}` lines):

   ```bash
   git ls-remote --tags origin | grep -E 'refs/tags/v1(\.[0-9]+\.[0-9]+)?\^\{\}$'
   ```

   For a new major version, create `v2` the same way, without `-f`.

## Development

All third-party actions are pinned to a commit SHA with the version in a comment; Dependabot proposes updates.

[`self-test.yml`](.github/workflows/self-test.yml) runs on every pull request and push to `main`:

| Job | Checks |
| --- | --- |
| `lint` | [actionlint](https://github.com/rhysd/actionlint) (with shellcheck) and [zizmor](https://docs.zizmor.sh/) on `.github/workflows/` and `templates/` |
| `scripts` | The inline `github-script` code of the changelog, release and Dependency-Track workflows, extracted from the workflow files and run against a temporary git repository with a mocked GitHub API |
| `python-pip-sync`, `python-pip`, `python-uv` | `python-tests.yml` with each installer against [`tests/fixtures/python-app`](tests/fixtures/python-app), a minimal Pyramid app |
| `python-services` | `python-tests.yml` with PostGIS, Redis and Elasticsearch, a DB setup command, and tests that check each service |
| `python-es-major` | `python-tests.yml` with `elasticsearch-version: "9"`: the version from the `ES_VERSION_9` variable, or the default `9.2.1` (the org variables aren't shared with this public repo), checked against `$ELASTICSEARCH_VERSION` |
| `python-release`, `python-release-artifact` | `python-release.yml` without upload: builds the fixture app, checks the distributions, and checks that the artifact holds one wheel and one sdist |
| `frontend-pnpm`, `frontend-npm`, `frontend-yarn` | `frontend-tests.yml` with each package manager against [`tests/fixtures/frontend-app`](tests/fixtures/frontend-app) and [`tests/fixtures/frontend-yarn`](tests/fixtures/frontend-yarn), with and without GitHub Packages, and with `node-version-file` |

Run the script tests locally (Node 22+, no dependencies):

```bash
node --test 'tests/*.test.mjs'
```

The fixture app's dependencies are pinned in `requirements-ci.txt` (for pip-sync and pip) and `uv.lock`, both resolved with releases at least two weeks old:

```bash
cd tests/fixtures/python-app
uv pip compile requirements-ci.in --universal --python-version 3.11 --exclude-newer <date> -o requirements-ci.txt
uv lock  # uses exclude-newer from pyproject.toml
```
