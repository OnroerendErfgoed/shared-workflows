# Changelog

## 2.8.0 (2026-12-18)

- `dependency-track.yml`: `sbom-source: none` for a project without a Python backend, such as a Nuxt site (campagnewebsite). The Backend SBOM step is skipped instead of failing on the missing `uv.lock` (which sent every run to Sentry as a failed scan), only `<project>-frontend` is uploaded, and the app version comes from `package.json` (in `backend-directory`, else the first frontend directory) when there is no `pyproject.toml`. It needs `frontend-directories`, and fails with an error without them. For a Node app that runs on the server, use `frontend-scope: lockfile`: the server has its whole `node_modules`, not just what a browser bundle ships (#46).

## 2.7.3 (2026-12-14)

- `python-tests.yml`: the "Wait for services" step checks postgres over TCP (`pg_isready -h 127.0.0.1`). On first start the postgres/postgis image runs its init scripts (`CREATE DATABASE`, `CREATE EXTENSION postgis`) on a temporary server that only listens on the Unix socket, so the old check passed during the init, and a `db-setup-command` that ran `pg_terminate_backend` could kill the init and stop the container. The step also fails right away, with the container's log, when the postgres container has stopped, instead of a later step failing with `cannot exec in a stopped state`.

## 2.7.2 (2026-12-10)

- `dependency-track.yml`: frontends on yarn 2+ install on the self-hosted runners. Yarn 2+ ignores `HTTP(S)_PROXY`, so it connected straight to the registries and the firewall refused it (`ECONNREFUSED`); the runner's proxy is now passed as `YARN_HTTP_PROXY` / `YARN_HTTPS_PROXY`. Yarn 2+ also ignores the temporary `.npmrc`, so the GitHub Packages and npm tokens are given to it in the `.yarnrc.yml` of a throwaway home (`npmScopes`, `npmRegistries`), still as `${...}` references. Yarn 1, pnpm and npm are unchanged.

## 2.7.1 (2026-12-09)

- `python-release.yml`: the wheel and the sdist are uploaded one at a time, and a failed upload is retried up to 3 times after a pause (5, 10, 20 seconds) with `--skip-existing`. The internal index answered 503 to the sdist sent straight after the wheel, and twine's own retries come without a pause, so the release failed although the sdist uploaded fine by hand.

## 2.7.0 (2026-12-08)

- `dependency-track.yml`: the frontend SBOM marks its direct dependencies, so Dependency-Track tells the libraries a frontend declares from the ones they pull in (the uv backend SBOM already did, through `uv export`). The root component gets a `bom-ref`, and its `dependsOn` lists the components whose name a frontend's `package.json` declares (`dependencies`, `devDependencies`). Only the direct edges, not the full graph. Vulnerability analysis is unchanged: every component still counts, transitive ones included (#41).

## 2.6.1 (2026-12-04)

- `dependency-track.yml`: installs the latest uv instead of the version the project asks for, so a project that pins an old uv no longer fails on `uv run --no-project` while reading the app version (#39).

## 2.6.0 (2026-12-03)

- `changelog-draft.yml`: a release section edited by hand is no longer redrafted. When the last commit that changed the changelog on the PR branch is not the workflow's release commit, the section is kept and the PR comment says so; delete the section to redraft it.
- `changelog-draft.yml`: 🔒 Security is shown as the last category of a release section. An issue labelled `bug` and `security` is still listed under Security.
- `release-draft.yml`: the 🔒 Security category line becomes a `###` heading in the release notes, like the other categories.

## 2.5.0 (2026-12-03)

- `changelog-draft.yml`: a later run replaces the section of the release version, when it is the newest section, instead of leaving the changelog alone, so issues added after the first draft are listed. The caller template also runs on new commits on the release PR (`synchronize`) and uses `@v2`; add `synchronize` to existing callers to redraft automatically, or re-run the workflow from the PR.

## 2.4.2 (2026-12-02)

- `dependency-track.yml`: with `frontend-scope: bundle`, webpack 4 frontends record the npm packages in their bundle. Webpack 4 stats have no `nameForCondition`, so only files copied out of `node_modules` were found (geoportaal: 5 of 56 packages); the module's `identifier` is now used as fallback. Webpack 5 and Vite are unchanged.

## 2.4.1 (2026-12-02)

- `dependency-track.yml`: the caller template no longer passes `sentry-tooling-dsn`; failed scans go to the regular `sentry-dsn` (the `dependency-track` project). The optional secret stays, for whoever wants a separate project.

## 2.4.0 (2026-12-02)

- `dependency-track.yml`: a scan outside a pull request that fails before the fail-level check (SBOM, frontend build, Dependency-Track session or upload, score, issues), or a failing plan job, sends one event to Sentry naming the failed step: `<repo> <environment>: Dependency-Track scan failed (<step>)`, one Sentry issue per repository and environment. New optional secret `sentry-tooling-dsn` (organization secret `DEPENDENCY_TRACK_TOOLING_SENTRY_DSN`, the `dependency-track-tooling` project); without it the event goes to `sentry-dsn`. Every step of the workflow now has an id.

## 2.3.0 (2026-11-30)

- `dependency-track.yml`: `<project> <environment>` is created under the collection project `Applications <environment>` (created when missing, the same collection the Wazuh job uses) instead of at the root; a project at the root is moved there on its next run, one with a parent stays where it is. Throwaway PR versions go under `Pull requests open`.

## 2.2.0 (2026-11-18)

- `changelog-draft.yml`: issues of type `Deploy` are administrative and left out of the changelog, whatever their labels. A PR linked only to a Deploy issue is not listed as unlinked, and sub-issues of a Deploy issue are listed without it as their parent.

## 2.1.0 (2026-11-17)

- `dependency-track.yml`: `<project>-backend` and `<project>-frontend` are classified as libraries in Dependency-Track (the SBOM's `metadata.component.type`); the parent stays an application.

## 2.0.0 (2026-11-17)

- **Breaking**, `dependency-track.yml` v2: Dependency-Track keeps one version per environment (`dev`, `test`, `prod`) instead of one per app version and PR branch. New inputs `environment` and `ref`: the deploy tool dispatches the caller with them, the job records the deployment on `<project> <environment>` (properties `deploy/ref`, `deploy/sha`, `deploy/time`, `deploy/by`, `deploy/run`, `deploy/version`, and the description) and scans it. The nightly run scans the commit recorded for each environment, in one job per environment; prod without a recorded deployment scans `main`/`master`. Pull requests are scanned in a throwaway version `pr-<number>`, deleted when the job ends (leftovers of closed PRs by the nightly run). Issues are created for PRs and prod only; Sentry alerts for every environment, with the environment in the message, `environment` and the fingerprint. Every scan outside PRs stores the scoring inputs as `risk/*` properties. Removed: the `project-version` input and the `max-risk`/`max-level` outputs. The caller needs `pull-requests: read` and the `workflow_dispatch` inputs of the template; the `github-ci` service account needs `PORTFOLIO_MANAGEMENT_READ`, `PORTFOLIO_MANAGEMENT_UPDATE` and `PORTFOLIO_MANAGEMENT_DELETE` besides its current permissions.

## 1.11.0 (2026-11-16)

- `changelog-draft.yml`: issues with the label `security` are listed under a new 🔒 Security heading, between 💥 Breaking changes and 🐛 Bugs. First match still wins, so a `breaking` security issue stays under Breaking changes, and a security bug moves from Bugs to Security.

## 1.10.0 (2026-11-16)

- `dependency-track.yml`: new optional `npm-token` secret, a token for registry.npmjs.org, so frontends with private packages there (e.g. `@govflanders`) can be installed. Pass it as in `frontend-tests.yml`: `npm-token: ${{ secrets.NPM_GOV_FLANDERS }}`. The caller template has it commented out.

## 1.9.2 (2026-11-13)

- `dependency-track.yml`: the nightly run always scans `main` or `master` (version from `pyproject.toml`, marked latest), also in repositories whose default branch is `develop`, where the schedule fires. A renamed branch the API redirects to is not mistaken for `master`.

## 1.9.1 (2026-11-13)

- `dependency-track.yml`: an issue closed as *not planned* is reopened by the nightly run like a *completed* one. Accept a risk with a suppressing vulnerability policy in Dependency-Track instead; its findings are left out of the scan. The reopen comment says so, and the README has an example.

## 1.9.0 (2026-11-13)

- `dependency-track.yml`: on PRs and nightly, uploads CycloneDX SBOMs of the backend (uv.lock, or a requirements file) and optional frontends to Dependency-Track: Vue (Vite) and Aurelia (webpack), with pnpm, yarn or npm, limited to the packages a production build ships to the browser, authenticated with the job's GitHub OIDC token instead of an API key. Scores every finding with the OE Risicoscore (ICR impact x CVSS, KEV/EPSS and exposure), creates or updates one issue per vulnerable library, and fails from a configurable level. On scheduled and manual runs that fail, sends the findings at `fail-level` to Sentry as one event per repository, with the optional `sentry-dsn` secret. Caller template in `templates/dependency-track.yml`.

## 1.8.0 (2026-11-13)

- `python-tests.yml`: new `linter` input to choose the linter: `flake8` (default), `ruff` (`ruff check --output-format=github`) or `none`. `lint-command` now defaults to `auto` (the command of `linter`); a custom command still replaces it and `lint-command: ""` still skips the lint, so existing callers are unchanged.

## 1.7.1 (2026-11-12)

- `changelog-draft.yml`: issues of type `Task` are listed under 🧹 Other instead of ✨ Features.

## 1.7.0 (2026-11-04)

- `changelog-draft.yml`: also bumps the version in the Sphinx `conf.py` of a `doc`/`docs` directory (`release` gets `x.y.z`; `version` gets `x.y` when it held a short version, else `x.y.z`) and in `CITATION.cff` (`version`, and `date-released` set to today). Only quoted values in `conf.py` are changed; `cff-version` and the versions of references in `CITATION.cff` are left alone.

## 1.6.0 (2026-10-30)

- `python-tests.yml`: the PostGIS, Redis and Elasticsearch services are no longer health-checked before the first step. A "Wait for services" step after the install checks them (`pg_isready`, `redis-cli ping`, `curl localhost:9200`), up to 12 times every 10 seconds, so the services start while the project installs. When a service doesn't come up, the step fails with the last 50 lines of the services' logs.

## 1.5.0 (2026-10-29)

- `python-tests.yml`: `elasticsearch-version: "8"` or `"9"` uses the version in the `ES_VERSION_8` or `ES_VERSION_9` Actions variable, so the Elasticsearch versions are set once for the organization. Without the variable (e.g. in a public repo it isn't shared with), `8.2.0` / `9.2.1` is used, with a notice in the log. A specific version still works. The version used is available as `$ELASTICSEARCH_VERSION`.
- `self-test.yml`: tests `elasticsearch-version: "9"`.
- `templates/ci.yml`: uses `elasticsearch-version: "9"`.

## 1.4.0 (2026-10-28)

- `python-release.yml`: new reusable workflow that builds a library's sdist and wheel, checks them with twine and against the release tag, saves them as a workflow artifact, and uploads them to the internal index with `twine upload -r internal`. The index URL and credentials are secrets of the caller, written to a temporary `.pypirc` for the upload step only. With `upload: false`, a caller can publish the artifact to public PyPI instead.
- `templates/python-release-pypi.yml`: caller for public libraries that publishes the artifact to pypi.org with trusted publishing.
- `self-test.yml`: builds the fixture app with `python-release.yml` (without upload) and checks the artifact.

## 1.3.0 (2026-10-28)

- `frontend-tests.yml`: new reusable workflow for frontend tests with pnpm, yarn or npm (corepack), `@OnroerendErfgoed` packages from GitHub Packages, an optional `npm-token` secret for registry.npmjs.org, and optional lint. The registry tokens are only available during the install.
- `self-test.yml`: runs `frontend-tests.yml` with every package manager.
- README: the release check compares the commits the tags point to.

## 1.2.0 (2026-10-28)

- `python-tests.yml`: the pip-sync / pip virtualenv is created with `--clear`, so a virtualenv left in `runner.temp` by an earlier job on a self-hosted runner no longer breaks the install.

## 1.1.0 (2026-10-27)

- `changelog-draft.yml`: sub-issues are listed under their top-level parent issue, in the parent's category. The parent is shown even when it is not part of the release. Issue type `Collection` counts as a feature. `.rst` changelogs get blank lines around the nested lists.

## 1.0.0 (2026-10-26)

First version of the shared workflows.

- `python-tests.yml`: Python tests on self-hosted or GitHub-hosted runners, with a Python version matrix, pip-sync / pip / uv installs, optional PostGIS, Redis and Elasticsearch services, a DB setup command, flake8 or custom lint, and orgoro/coverage or Coveralls. The coverage XML path is in `$COVERAGE_XML`.
- `changelog-draft.yml`: based on `prepare-release.yml`. Runs for `release x.y.z` PRs from `develop` (`source-branch` input). Groups issues into 💥 Breaking changes / 🐛 Bugs / ✨ Features / 🧹 Other, finds changelogs in subdirectories, and detects the heading style from the content.
- `release-draft.yml`: based on `draft-release.yml`. Runs when that PR is merged. Same changelog lookup, category headings in the release notes, `tag-prefix` and `prerelease` inputs, outputs `version`, `tag_name` and `html_url`.
- `pr-labeler.yml`: the PR labeler used in 51 repos.
- Caller templates in `templates/`.
- `self-test.yml`: actionlint, zizmor, script tests, and `python-tests.yml` against a fixture app with every installer and all services.
