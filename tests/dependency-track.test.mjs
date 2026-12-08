import fs from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractScript, makeRepo, mockGithub, read, runScript } from './harness.mjs';

const scoreScript = extractScript('dependency-track.yml', 'score');
const issuesScript = extractScript('dependency-track.yml', 'issues');
const sentryScript = extractScript('dependency-track.yml', 'sentry');
const frontendScript = extractScript('dependency-track.yml', 'frontend-sbom');
const targetsScript = extractScript('dependency-track.yml', 'targets');
const scanFailureScript = extractScript('dependency-track.yml', 'scan-failure-alert');
const planFailureScript = extractScript('dependency-track.yml', 'plan-failure-alert');

// Impact 5, exposure 3: Risicoscore = 5 x (CVSS weight + exploitability + 3).
const SCORE_ENV = { ICR_B: '5', ICR_I: '2', ICR_C: '1', EXPOSURE: '3', EPSS_THRESHOLD: '0.1' };
const ISSUE_ENV = {
  TICKET_LEVEL: 'Hoog',
  TICKET_LABELS: 'security,dependencies',
  RUN_URL: 'https://github.com/o/r/actions/runs/1',
  REF_NAME: 'master',
  IS_PR: 'false',
};

const component = (name, version, type = 'pypi') => ({ name, version, purl: `pkg:${type}/${name}@${version}` });
const finding = (comp, vulnerability) => ({ component: comp, vulnerability: { severityRank: 2, severity: 'MEDIUM', ...vulnerability } });

const requests = component('requests', '2.25.0');
const jinja2 = component('jinja2', '2.11.0');
const lodash = component('lodash', '4.17.20', 'npm');

// One issue in three sources (GitHub, OSV referencing the GHSA, NVD aliased by the GHSA), plus
// a second, unrelated advisory for the same component.
const BACKEND = [
  finding(requests, { source: 'GITHUB', vulnId: 'GHSA-aaaa-bbbb-cccc', aliases: [{ cveId: 'CVE-2024-1111' }], cvssV3BaseScore: 7.5, severityRank: 1, severity: 'HIGH' }),
  finding(requests, { source: 'OSV', vulnId: 'PYSEC-2024-1', references: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc', epssScore: 0.3 }),
  finding(requests, { source: 'NVD', vulnId: 'CVE-2024-1111', cvssV3BaseScore: 9.1, severityRank: 0, severity: 'CRITICAL' }),
  finding(requests, { source: 'GITHUB', vulnId: 'GHSA-dddd-eeee-ffff', cvssV3BaseScore: 5.3 }),
  finding(jinja2, { source: 'GITHUB', vulnId: 'GHSA-1111-2222-3333', cvssV3BaseScore: 3.1, severityRank: 3, severity: 'LOW' }),
];
const FRONTEND = [
  finding(lodash, { source: 'GITHUB', vulnId: 'GHSA-xxxx-yyyy-zzzz', cvssV3BaseScore: 7.2, isKev: true }),
];

const findingsFile = (backend = BACKEND, frontend = FRONTEND) => JSON.stringify({
  parentUrl: 'https://dt/projects/p',
  projects: [
    { label: 'backend', name: 'demo-backend', version: '1.0.0', url: 'https://dt/projects/b', findings: backend },
    { label: 'frontend', name: 'demo-frontend', version: '1.0.0', url: 'https://dt/projects/f', findings: frontend },
  ],
});

async function scored(files = { 'dt-findings.json': findingsFile() }, env = SCORE_ENV) {
  const dir = makeRepo(files);
  const result = await runScript(scoreScript, { dir, github: mockGithub(), env });
  return { dir, ...result, data: JSON.parse(read(dir, 'dt-scored.json')) };
}

test('merges the GHSA, PYSEC and CVE records of one issue and scores it', async () => {
  const { data, outputs, failures } = await scored();
  assert.deepEqual(failures, []);
  const merged = data.findings.find((f) => f.ids.includes('GHSA-aaaa-bbbb-cccc'));
  assert.deepEqual(merged.ids, ['GHSA-aaaa-bbbb-cccc', 'CVE-2024-1111', 'PYSEC-2024-1']);
  assert.deepEqual(merged.sources, ['GITHUB', 'NVD', 'OSV']);
  assert.equal(merged.severity, 'CRITICAL');
  assert.equal(merged.cvss, 9.1);
  assert.equal(merged.epss, 0.3);
  // CVSS 9.1 -> 4, EPSS 0.3 >= 0.1 -> 2, exposure 3, impact max(5, 2, 1) = 5.
  assert.equal(merged.risk, 45);
  assert.equal(merged.level, 'Kritiek');
  assert.equal(data.findings.length, 4);
  assert.equal(outputs['max-risk'], '45');
  assert.equal(outputs['max-level'], 'Kritiek');
});

test('shows the calculation of every score in the job summary', async () => {
  const { summary } = await scored();
  assert.match(summary, /Risicoscore = Impact 5 \(max of ICR B\/I\/C\) × \(CVSS weight \+ exploitability \+ exposure 3\)/);
  assert.match(summary, /EPSS >= 0\.1: 2/);
  // GHSA-dddd: CVSS 5.3 -> 2, no EPSS -> 1.
  assert.match(summary, /\| 30 \| 5 × \(2 \+ 1 \+ 3\) \| Hoog \| `requests@2\.25\.0` \| GHSA-dddd-eeee-ffff \|/);
});

test('applies the CVSS, KEV and EPSS weights and the level boundaries', async () => {
  const { data } = await scored();
  const byId = Object.fromEntries(data.findings.map((f) => [f.ids[0], f]));
  // KEV -> 3, CVSS 7.2 -> 3: 5 x (3 + 3 + 3) = 45.
  assert.equal(byId['GHSA-xxxx-yyyy-zzzz'].risk, 45);
  assert.equal(byId['GHSA-xxxx-yyyy-zzzz'].project, 'frontend');
  // CVSS 5.3 -> 2, no EPSS -> 1: 5 x 6 = 30.
  assert.equal(byId['GHSA-dddd-eeee-ffff'].risk, 30);
  assert.equal(byId['GHSA-dddd-eeee-ffff'].level, 'Hoog');
  // CVSS 3.1 -> 1: 5 x 5 = 25.
  assert.equal(byId['GHSA-1111-2222-3333'].level, 'Hoog');
  assert.deepEqual(data.findings.map((f) => f.risk), [45, 45, 30, 25]);
});

test('uses the severity when there is no CVSS score, and 4 when that is unknown too', async () => {
  const backend = [
    finding(requests, { source: 'GITHUB', vulnId: 'GHSA-low0-0000-0000', severity: 'LOW', severityRank: 3 }),
    finding(jinja2, { source: 'OSV', vulnId: 'PYSEC-0000-1', severity: null, severityRank: null }),
  ];
  const { data } = await scored({ 'dt-findings.json': findingsFile(backend, []) },
    { ...SCORE_ENV, ICR_B: '1', EXPOSURE: '1' });
  assert.deepEqual(data.findings.map((f) => [f.ids[0], f.wCvss, f.risk, f.level]),
    [['PYSEC-0000-1', 4, 12, 'Laag-middel'], ['GHSA-low0-0000-0000', 1, 6, 'Laag-middel']]);
});

test('does not merge an OSV record that references several GHSAs', async () => {
  const backend = [
    finding(requests, { source: 'GITHUB', vulnId: 'GHSA-aaaa-bbbb-cccc' }),
    finding(requests, { source: 'OSV', vulnId: 'PYSEC-2024-9', references: 'GHSA-aaaa-bbbb-cccc GHSA-dddd-eeee-ffff' }),
  ];
  const { data } = await scored({ 'dt-findings.json': findingsFile(backend, []) });
  assert.equal(data.findings.length, 2);
});

test('reports no findings as risk 0, level none', async () => {
  const { outputs, summary } = await scored({ 'dt-findings.json': findingsFile([], []) });
  assert.equal(outputs['max-risk'], '0');
  assert.equal(outputs['max-level'], 'none');
  assert.match(summary, /0 findings/);
});

test('rejects ICR and exposure values out of range', async () => {
  await assert.rejects(scored(undefined, { ...SCORE_ENV, ICR_C: '6' }), /ICR_C must be an integer 1-5/);
  await assert.rejects(scored(undefined, { ...SCORE_ENV, EXPOSURE: '0' }), /EXPOSURE must be an integer 1-3/);
});

async function issues({ repoIssues = [], env = {}, existingLabels = [] } = {}) {
  const { dir } = await scored();
  const github = mockGithub({ repoIssues, existingLabels });
  const result = await runScript(issuesScript, { dir, github, env: { ...ISSUE_ENV, ...env } });
  return { github, ...result };
}

test('creates one issue per library with all its advisories', async () => {
  const { github, failures, outputs } = await issues();
  assert.deepEqual(failures, []);
  // Highest risk first, then by name; requests has two advisories, jinja2 is Hoog.
  assert.deepEqual(github.calls.createIssue.map((i) => i.title), [
    'Update lodash (Kritiek: 1 advisory)',
    'Update requests (Kritiek: 2 advisories)',
    'Update jinja2 (Hoog: 1 advisory)',
  ]);
  const requestsIssue = github.calls.createIssue[1];
  assert.deepEqual(requestsIssue.labels, ['security', 'dependencies', 'backend']);
  assert.deepEqual(github.calls.createIssue[0].labels, ['security', 'dependencies', 'frontend']);
  assert.match(requestsIssue.body, /<!-- dependency-track-library: pkg:pypi\/requests -->/);
  assert.match(requestsIssue.body, /\[GHSA-aaaa-bbbb-cccc\]\(https:\/\/github.com\/advisories\/GHSA-aaaa-bbbb-cccc\) = \[CVE-2024-1111\]/);
  assert.match(requestsIssue.body, /GHSA-dddd-eeee-ffff/);
  assert.match(requestsIssue.body, /\| 2\.25\.0 \| backend \|/);
  assert.equal(outputs.created, '100,101,102');
  assert.deepEqual(github.calls.listForRepo[0], { owner: 'OnroerendErfgoed', repo: 'demo', state: 'all', labels: 'security', per_page: 100 });
});

test('only creates issues from ticket-level', async () => {
  const { github } = await issues({ env: { TICKET_LEVEL: 'Kritiek' } });
  assert.deepEqual(github.calls.createIssue.map((i) => i.title.split(' (')[0]), ['Update lodash', 'Update requests']);
});

test('updates the open issue of a library instead of creating a second one', async () => {
  const open = {
    number: 7, state: 'open', title: 'old', body: 'old\n<!-- dependency-track-library: pkg:pypi/requests -->',
    labels: [{ name: 'security' }, { name: 'dependencies' }, { name: 'wontfix-yet' }],
  };
  const { github, outputs } = await issues({ repoIssues: [open] });
  assert.equal(github.calls.updateIssue.length, 1);
  assert.equal(github.calls.updateIssue[0].issue_number, 7);
  assert.equal(github.calls.updateIssue[0].title, 'Update requests (Kritiek: 2 advisories)');
  assert.equal(github.calls.updateIssue[0].labels, undefined); // labels set by hand stay
  assert.deepEqual(github.calls.addLabels, [{ owner: 'OnroerendErfgoed', repo: 'demo', issue_number: 7, labels: ['backend'] }]);
  assert.ok(!github.calls.createIssue.some((i) => i.title.startsWith('Update requests')));
  assert.equal(outputs.updated, '7');
});

test('adds no labels an open issue already has', async () => {
  const open = {
    number: 7, state: 'open', body: '<!-- dependency-track-library: pkg:pypi/requests -->',
    labels: [{ name: 'security' }, { name: 'dependencies' }, { name: 'backend' }],
  };
  const { github } = await issues({ repoIssues: [open] });
  assert.deepEqual(github.calls.addLabels, []);
});

test('labels a library found in the backend and the frontend with both', async () => {
  const shared = component('lodash', '4.17.20', 'npm');
  const backend = [finding(shared, { source: 'GITHUB', vulnId: 'GHSA-xxxx-yyyy-zzzz', cvssV3BaseScore: 7.2 })];
  const frontend = [finding(shared, { source: 'GITHUB', vulnId: 'GHSA-xxxx-yyyy-zzzz', cvssV3BaseScore: 7.2 })];
  const dir = makeRepo({ 'dt-findings.json': findingsFile(backend, frontend) });
  await runScript(scoreScript, { dir, github: mockGithub(), env: SCORE_ENV });
  const github = mockGithub();
  await runScript(issuesScript, { dir, github, env: ISSUE_ENV });
  assert.equal(github.calls.createIssue.length, 1);
  assert.deepEqual(github.calls.createIssue[0].labels, ['security', 'dependencies', 'backend', 'frontend']);
  assert.match(github.calls.createIssue[0].body, /\| 4\.17\.20 \| backend \|[^\n]*\n\| 4\.17\.20 \| frontend \|/);
  // The same advisory in both projects counts once. CVSS 7.2 -> 3, no KEV/EPSS -> 1: 5 x 7 = 35.
  assert.equal(github.calls.createIssue[0].title, 'Update lodash (Hoog: 1 advisory)');
});

test('reopens an issue closed as not planned too: accepted risks are suppressed in Dependency-Track', async () => {
  const closed = { number: 8, state: 'closed', state_reason: 'not_planned', body: '<!-- dependency-track-library: pkg:npm/lodash -->' };
  const { github, outputs } = await issues({ repoIssues: [closed] });
  assert.deepEqual(github.calls.updateIssue.map((i) => [i.issue_number, i.state]), [[8, 'open']]);
  assert.match(github.calls.createComment[0].body, /add a vulnerability policy that suppresses these advisories/);
  assert.equal(outputs.reopened, '8');
});

test('reopens a completed issue on a scheduled run, but not on a pull request', async () => {
  const closed = { number: 9, state: 'closed', state_reason: 'completed', body: '<!-- dependency-track-library: pkg:npm/lodash -->' };
  const nightly = await issues({ repoIssues: [closed] });
  assert.deepEqual(nightly.github.calls.updateIssue.map((i) => [i.issue_number, i.state]), [[9, 'open']]);
  assert.match(nightly.github.calls.createComment[0].body, /Reopened: still vulnerable on master/);
  assert.equal(nightly.outputs.reopened, '9');

  const pr = await issues({ repoIssues: [closed], env: { IS_PR: 'true', REF_NAME: 'PR #5' } });
  assert.equal(pr.github.calls.updateIssue.length, 0);
  assert.ok(!pr.github.calls.createIssue.some((i) => i.title.startsWith('Update lodash')));
});

test('links no Dependency-Track project for a throwaway PR version', async () => {
  const dir = makeRepo({ 'dt-findings.json': findingsFile().replace('"https://dt/projects/p"', 'null') });
  await runScript(scoreScript, { dir, github: mockGithub(), env: SCORE_ENV });
  const github = mockGithub();
  await runScript(issuesScript, { dir, github, env: { ...ISSUE_ENV, IS_PR: 'true', REF_NAME: 'PR #5' } });
  const body = github.calls.createIssue[0].body;
  assert.match(body, /on PR #5\. This description/);
  assert.doesNotMatch(body, /Dependency-Track\]\(null\)/);
});

test('accepts labels that already exist', async () => {
  const { failures, github } = await issues({ existingLabels: ['security', 'dependencies', 'backend', 'frontend'] });
  assert.deepEqual(failures, []);
  assert.deepEqual(github.calls.createLabel.map((l) => l.name), ['security', 'dependencies', 'backend', 'frontend']);
  assert.equal(github.calls.createIssue.length, 3);
});

const SENTRY_ENV = {
  SENTRY_DSN: 'https://abc123@sentry.example.be/7',
  FAIL_LEVEL: 'Kritiek',
  TICKET_LABELS: 'security,dependencies',
  VERSION: '1.4.2',
  REPOSITORY: 'OnroerendErfgoed/demo',
  ENVIRONMENT: 'prod',
  REF_NAME: 'prod (1.4.2 at abcdef1)',
  REPO_URL: 'https://github.com/OnroerendErfgoed/demo',
  RUN_URL: 'https://github.com/o/r/actions/runs/1',
};

async function sentry(env = {}) {
  const { dir } = await scored();
  const result = await runScript(sentryScript, { dir, github: mockGithub(), env: { ...SENTRY_ENV, ...env } });
  const sent = result.outputs.send === 'true';
  return {
    ...result,
    url: sent ? read(dir, 'sentry.url') : null,
    envelope: sent ? read(dir, 'sentry.envelope').trimEnd().split('\n').map((line) => JSON.parse(line)) : null,
  };
}

test('builds one Sentry event per repository and environment from the findings at fail-level', async () => {
  const { outputs, failures, url, envelope, secrets } = await sentry();
  assert.deepEqual(failures, []);
  assert.equal(outputs.send, 'true');
  assert.equal(url, 'https://sentry.example.be/api/7/envelope/?sentry_key=abc123&sentry_version=7');
  assert.deepEqual(secrets, ['abc123']);
  const [header, item, event] = envelope;
  assert.equal(header.event_id, event.event_id);
  assert.match(event.event_id, /^[0-9a-f]{32}$/);
  assert.deepEqual(item, { type: 'event' });
  assert.equal(event.level, 'fatal');
  assert.deepEqual(event.fingerprint, ['dependency-track', 'OnroerendErfgoed/demo', 'prod']);
  assert.equal(event.message.formatted, 'OnroerendErfgoed/demo prod: Kritiek, Risicoscore 45 (2 findings in 2 libraries)');
  assert.equal(event.environment, 'prod');
  assert.equal(event.contexts.dependency_track.scanned, 'prod (1.4.2 at abcdef1)');
  assert.equal(event.release, '1.4.2');
  assert.deepEqual(event.tags, { repository: 'OnroerendErfgoed/demo', max_level: 'Kritiek', max_risk: '45', tier: 'backend,frontend' });
  assert.equal(event.contexts.dependency_track.issues,
    'https://github.com/OnroerendErfgoed/demo/issues?q=is%3Aissue%20is%3Aopen%20label%3Asecurity');
  assert.equal(event.contexts.dependency_track.dependency_track, 'https://dt/projects/p');
  assert.equal(event.extra.findings.length, 2);
  assert.match(event.extra.findings[0], /^45 Kritiek \S+ GHSA-/);
});

test('includes Hoog findings in the Sentry event when fail-level is Hoog', async () => {
  const { envelope } = await sentry({ FAIL_LEVEL: 'Hoog' });
  const event = envelope[2];
  assert.equal(event.level, 'fatal');
  assert.equal(event.extra.findings.length, 4);
  assert.equal(event.message.formatted, 'OnroerendErfgoed/demo prod: Kritiek, Risicoscore 45 (4 findings in 3 libraries)');
});

test('keeps a path prefix of the Sentry DSN', async () => {
  const { url } = await sentry({ SENTRY_DSN: 'https://k@sentry.example.be/sentry/12' });
  assert.equal(url, 'https://sentry.example.be/sentry/api/12/envelope/?sentry_key=k&sentry_version=7');
});

test('sends nothing without a DSN or without findings at fail-level', async () => {
  assert.equal((await sentry({ SENTRY_DSN: '' })).outputs.send, 'false');
  const { dir } = await scored({ 'dt-findings.json': findingsFile([BACKEND[4]], []) });
  const { outputs } = await runScript(sentryScript, { dir, github: mockGithub(), env: SENTRY_ENV });
  assert.equal(outputs.send, 'false');
});

test('rejects a malformed DSN without printing it', async () => {
  await assert.rejects(sentry({ SENTRY_DSN: 'https://sentry.example.be/7' }), /must look like https:\/\/<key>@<host>/);
  await assert.rejects(sentry({ SENTRY_DSN: 'abc123' }), (e) => e.message === 'sentry-dsn is not a URL');
});

const FAILURE_ENV = {
  SENTRY_DSN: 'https://abc123@sentry.example.be/9',
  REPOSITORY: 'OnroerendErfgoed/demo',
  ENVIRONMENT: 'dev',
  REF_NAME: 'dev (1.4.2 at abcdef1)',
  VERSION: '1.4.2',
  RUN_URL: 'https://github.com/o/r/actions/runs/1',
  STEPS: JSON.stringify({
    checkout: { outcome: 'success', conclusion: 'success', outputs: {} },
    version: { outcome: 'success', conclusion: 'success', outputs: { version: '1.4.2' } },
    'backend-sbom': { outcome: 'success', conclusion: 'success', outputs: {} },
    'frontend-builds': { outcome: 'failure', conclusion: 'failure', outputs: {} },
    'frontend-sbom': { outcome: 'skipped', conclusion: 'skipped', outputs: {} },
  }),
};

async function scanFailure(env = {}, script = scanFailureScript) {
  const dir = makeRepo({ 'README.md': '' });
  const result = await runScript(script, { dir, github: mockGithub(), env: { ...FAILURE_ENV, ...env } });
  const sent = result.outputs.send === 'true';
  return {
    ...result,
    url: sent ? read(dir, 'scan-failure.url') : null,
    envelope: sent ? read(dir, 'scan-failure.envelope').trimEnd().split('\n').map((line) => JSON.parse(line)) : null,
  };
}

test('reports a failed scan to Sentry, naming the step that failed', async () => {
  const { outputs, failures, url, envelope, secrets } = await scanFailure();
  assert.deepEqual(failures, []);
  assert.equal(outputs.send, 'true');
  assert.equal(url, 'https://sentry.example.be/api/9/envelope/?sentry_key=abc123&sentry_version=7');
  assert.deepEqual(secrets, ['abc123']);
  const [header, item, event] = envelope;
  assert.equal(header.event_id, event.event_id);
  assert.deepEqual(item, { type: 'event' });
  assert.equal(event.level, 'error');
  assert.equal(event.message.formatted, 'OnroerendErfgoed/demo dev: Dependency-Track scan failed (Frontend builds)');
  assert.deepEqual(event.fingerprint, ['dependency-track-scan-failed', 'OnroerendErfgoed/demo', 'dev']);
  assert.equal(event.environment, 'dev');
  assert.equal(event.release, '1.4.2');
  assert.deepEqual(event.tags, { repository: 'OnroerendErfgoed/demo', kind: 'scan-failed', step: 'Frontend builds' });
  assert.deepEqual(event.contexts.dependency_track.failed_steps, ['Frontend builds']);
  assert.equal(event.contexts.dependency_track.run, 'https://github.com/o/r/actions/runs/1');
});

test('reports a failed plan for every environment, with an unnamed step as unknown', async () => {
  const { envelope } = await scanFailure({
    ENVIRONMENT: 'all', REF_NAME: '', VERSION: '',
    STEPS: JSON.stringify({ 'dt-session': { outcome: 'success' }, targets: { outcome: 'success' } }),
  }, planFailureScript);
  const event = envelope[2];
  assert.equal(event.message.formatted, 'OnroerendErfgoed/demo all: Dependency-Track scan failed (unknown step)');
  assert.equal(event.release, undefined);
  assert.equal(event.contexts.dependency_track.scanned, undefined);
  assert.equal(event.tags.step, 'unknown');
});

test('warns instead of failing when no DSN is passed for a failed scan', async () => {
  const { outputs, failures, warnings } = await scanFailure({ SENTRY_DSN: '' });
  assert.equal(outputs.send, 'false');
  assert.deepEqual(failures, []);
  assert.match(warnings[0], /not reported to Sentry/);
});

test('the plan and scan jobs share one failure script', () => {
  assert.equal(planFailureScript, scanFailureScript);
});

async function frontendSbom(files, index) {
  const dir = makeRepo(files);
  // The index holds absolute paths, as the Frontend builds step writes them.
  fs.writeFileSync(`${dir}/frontends/index.tsv`, index.map(([d, source, file]) => `${d}\t${source}\t${dir}/${file}\n`).join(''));
  const result = await runScript(frontendScript, { dir, github: mockGithub(), env: { WORK: `${dir}/frontends`, VERSION: '1.4.2', PROJECT: 'demo' } });
  return { ...result, bom: JSON.parse(read(dir, 'frontend.bom.json')) };
}

test('combines the frontends into one SBOM: build packages and lockfile components', async () => {
  const { failures, bom } = await frontendSbom({
    // What each frontend declares: its direct dependencies (vite is declared but not shipped)
    'frontend/package.json': JSON.stringify({ dependencies: { vue: '^3.5.0', '@OnroerendErfgoed/pyoes': '0.26' }, devDependencies: { vite: '^7.0.0' } }),
    'legacy/apps/package.json': JSON.stringify({ dependencies: { jquery: '2.2.4' } }),
    'frontends/1.bundled.json': JSON.stringify([
      { name: 'vue', version: '3.5.39' },
      { name: '@OnroerendErfgoed/pyoes', version: '0.26.2' },
      { name: 'jquery', version: '2.2.4' },
    ]),
    'frontends/2.json': JSON.stringify({ components: [
      { name: 'jquery', version: '2.2.4', purl: 'pkg:npm/jquery@2.2.4' },
      { name: 'binding', group: '@aurelia', version: '1.0.0', purl: 'pkg:npm/%40aurelia/binding@1.0.0' },
      { name: 'requests', version: '2.0.0', purl: 'pkg:pypi/requests@2.0.0' },
      { name: 'no-purl', version: '1.0.0' },
    ] }),
  }, [
    ['frontend', 'bundle', 'frontends/1.bundled.json'],
    ['legacy/apps', 'lockfile', 'frontends/2.json'],
  ]);
  assert.deepEqual(failures, []);
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.deepEqual(bom.metadata.component, { type: 'application', 'bom-ref': 'demo-frontend', name: 'demo-frontend', version: '1.4.2' });
  assert.deepEqual(bom.components.map((c) => c.purl), [
    'pkg:npm/%40aurelia/binding@1.0.0',
    'pkg:npm/%40OnroerendErfgoed/pyoes@0.26.2',
    'pkg:npm/jquery@2.2.4',
    'pkg:npm/vue@3.5.39',
  ]);
  const pyoes = bom.components[1];
  assert.deepEqual(pyoes, { type: 'library', 'bom-ref': pyoes.purl, name: '@OnroerendErfgoed/pyoes', version: '0.26.2', purl: pyoes.purl });
  assert.equal(bom.components[0].name, '@aurelia/binding');
  // Direct: declared in a package.json and in the SBOM; @aurelia/binding is only pulled in
  assert.deepEqual(bom.dependencies, [{ ref: 'demo-frontend', dependsOn: [
    'pkg:npm/%40OnroerendErfgoed/pyoes@0.26.2',
    'pkg:npm/jquery@2.2.4',
    'pkg:npm/vue@3.5.39',
  ] }]);
});

// In-memory Dependency-Track: projects { uuid: { name, version, parent?, properties: [] } }.
function fakeDt(projects = {}) {
  const calls = [];
  const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  const fetch = async (url, { method, body }) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/api/, '');
    const data = body ? JSON.parse(body) : undefined;
    calls.push([method, path, data]);
    const withVersions = (uuid) => ({
      uuid,
      ...projects[uuid],
      // Only GET /v1/project/{uuid} is relied on for the versions.
      versions: Object.entries(projects).filter(([, p]) => p.name === projects[uuid].name).map(([id, p]) => ({ uuid: id, version: p.version })),
    });
    let m;
    if (method === 'GET' && path === '/v1/project/lookup') {
      const uuid = Object.keys(projects).find((id) => projects[id].name === u.searchParams.get('name') && projects[id].version === u.searchParams.get('version'));
      return uuid ? json(200, withVersions(uuid)) : json(404);
    }
    if (method === 'PUT' && path === '/v1/project') {
      const uuid = `p${Object.keys(projects).length + 1}`;
      projects[uuid] = { ...data, properties: [] };
      return json(201, withVersions(uuid));
    }
    if ((m = path.match(/^\/v1\/project\/([^/]+)\/property$/))) {
      const props = projects[m[1]].properties;
      const find = () => props.find((p) => p.groupName === data.groupName && p.propertyName === data.propertyName);
      if (method === 'GET') return json(200, props);
      if (method === 'PUT') { if (find()) return json(409); props.push(data); return json(201, data); }
      if (method === 'POST') { find().propertyValue = data.propertyValue; return json(200, find()); }
      if (method === 'DELETE') { props.splice(props.indexOf(find()), 1); return json(204); }
    }
    if ((m = path.match(/^\/v1\/project\/([^/]+)\/children$/))) {
      return json(200, Object.entries(projects).filter(([, p]) => p.parent === m[1]).map(([uuid, p]) => ({ uuid, ...p })));
    }
    if ((m = path.match(/^\/v1\/project\/([^/]+)$/))) {
      if (method === 'GET') return projects[m[1]] ? json(200, withVersions(m[1])) : json(404);
      if (method === 'PATCH') { Object.assign(projects[m[1]], data); return json(200, projects[m[1]]); }
      if (method === 'DELETE') { delete projects[m[1]]; return json(204); }
    }
    return json(500, { unexpected: `${method} ${path}` });
  };
  return { projects, calls, fetch };
}

const deployProps = (sha, ref) => [
  { groupName: 'deploy', propertyName: 'sha', propertyValue: sha },
  { groupName: 'deploy', propertyName: 'ref', propertyValue: ref },
  { groupName: 'deploy', propertyName: 'version', propertyValue: '1.0.0' },
];

async function targets(dt, { env = {}, pullRequest, branches = ['master'], commits = {}, prs = {} } = {}) {
  const github = mockGithub();
  const notFound = () => Object.assign(new Error('Not Found'), { status: 404 });
  github.rest.repos.getBranch = async ({ branch }) => { if (!branches.includes(branch)) throw notFound(); return { data: { name: branch } }; };
  github.rest.repos.getCommit = async ({ ref }) => { if (!commits[ref]) throw Object.assign(new Error('No commit'), { status: 422 }); return { data: { sha: commits[ref] } }; };
  github.rest.pulls = { get: async ({ pull_number: n }) => { if (!prs[n]) throw notFound(); return { data: { state: prs[n] } }; } };
  const previousFetch = globalThis.fetch;
  globalThis.fetch = dt.fetch;
  try {
    const result = await runScript(targetsScript, {
      dir: makeRepo({}),
      github,
      pullRequest,
      env: {
        DT_URL: 'https://dt', DT_TOKEN: 't', PROJECT: 'demo', EVENT: 'schedule', ENVIRONMENT: '', REF: '', REF_NAME: 'develop',
        ACTOR: 'dev1', RUN_URL: 'https://github.com/o/r/actions/runs/1', ...env,
      },
    });
    return { ...result, targets: JSON.parse(result.outputs.targets) };
  } finally {
    globalThis.fetch = previousFetch;
  }
}

test('scans a pull request in a throwaway version that creates issues', async () => {
  const { targets: t } = await targets(fakeDt(), { env: { EVENT: 'pull_request' }, pullRequest: { number: 12 } });
  assert.deepEqual(t, [{ environment: 'pr-12', checkout: '', ref: '', label: 'PR #12', deploy: false, issues: true, throwaway: true, latest: false }]);
});

test('records a deployment on the environment and scans the deployed commit', async () => {
  const dt = fakeDt({ p1: { name: 'demo', version: 'test', properties: deployProps('a'.repeat(40), 'old') } });
  const { targets: t } = await targets(dt, { env: { EVENT: 'workflow_dispatch', ENVIRONMENT: 'test', REF: 'feature/x' }, commits: { 'feature/x': 'b'.repeat(40) } });
  assert.deepEqual(t, [{ environment: 'test', checkout: 'b'.repeat(40), ref: 'feature/x', label: 'test (feature/x at bbbbbbb)', deploy: true, issues: false, throwaway: false, latest: false }]);
  const props = Object.fromEntries(dt.projects.p1.properties.map((p) => [p.propertyName, p.propertyValue]));
  assert.equal(props.sha, 'b'.repeat(40));
  assert.equal(props.ref, 'feature/x');
  assert.equal(props.by, 'dev1');
  assert.equal(props.run, 'https://github.com/o/r/actions/runs/1');
  assert.ok(!('version' in props), 'the old version is removed until the scan knows the new one');
  assert.match(dt.projects.p1.description, /^Deployed feature\/x \(bbbbbbb\) on \d{4}-\d\d-\d\d \d\d:\d\d UTC by dev1; scan pending$/);
});

test('creates the environment version on its first deployment, marked latest for prod', async () => {
  const dt = fakeDt();
  const { targets: t } = await targets(dt, { env: { EVENT: 'workflow_dispatch', ENVIRONMENT: 'prod', REF: '2.0.0' }, commits: { '2.0.0': 'c'.repeat(40) } });
  assert.equal(t[0].issues, true);
  assert.equal(t[0].latest, true);
  const puts = dt.calls.filter(([m, p]) => m === 'PUT' && p === '/v1/project').map(([, , body]) => body);
  // First the collection "Applications prod", then the app under it
  assert.deepEqual(puts[0],
    { name: 'Applications', version: 'prod', classifier: 'APPLICATION', isLatest: true, collectionLogic: 'AGGREGATE_DIRECT_CHILDREN' });
  const group = Object.entries(dt.projects).find(([, p]) => p.name === 'Applications')[0];
  assert.deepEqual(puts[1],
    { name: 'demo', version: 'prod', classifier: 'APPLICATION', isLatest: true, collectionLogic: 'AGGREGATE_DIRECT_CHILDREN', parent: { uuid: group } });
});

test('creates the app under an existing "Applications <environment>" collection', async () => {
  const dt = fakeDt({ g1: { name: 'Applications', version: 'test' } });
  await targets(dt, { env: { EVENT: 'workflow_dispatch', ENVIRONMENT: 'test', REF: '2.0.0' }, commits: { '2.0.0': 'c'.repeat(40) } });
  const puts = dt.calls.filter(([m, p]) => m === 'PUT' && p === '/v1/project').map(([, , body]) => body);
  assert.equal(puts.length, 1, 'the collection is not created again');
  assert.deepEqual(puts[0].parent, { uuid: 'g1' });
});

test('rejects an unknown environment or ref', async () => {
  await assert.rejects(targets(fakeDt(), { env: { ENVIRONMENT: 'staging' } }), /environment must be dev, test, prod or empty/);
  await assert.rejects(targets(fakeDt(), { env: { ENVIRONMENT: 'dev', REF: 'nope' } }), /'nope' is no branch, tag or commit/);
  await assert.rejects(targets(fakeDt(), { env: { ENVIRONMENT: 'dev' } }), /No deployment recorded for dev/);
});

test('nightly: scans each recorded deployment, prod falls back to master, deletes versions of closed PRs', async () => {
  const dt = fakeDt({
    p1: { name: 'demo', version: 'dev', properties: deployProps('d'.repeat(40), 'feature/y') },
    p2: { name: 'demo', version: 'pr-3', properties: [] },
    p3: { name: 'demo-backend', version: 'pr-3', parent: 'p2', properties: [] },
    p4: { name: 'demo', version: 'pr-4', properties: [] },
  });
  const { targets: t, warnings } = await targets(dt, { prs: { 3: 'closed', 4: 'open' } });
  assert.deepEqual(t.map((x) => [x.environment, x.checkout, x.label, x.issues]), [
    ['dev', 'd'.repeat(40), 'dev (feature/y at ddddddd)', false],
    ['prod', 'master', 'prod (master, no deployment recorded)', true],
  ]);
  assert.match(warnings[0], /No deployment recorded for prod: scanning master/);
  assert.deepEqual(Object.keys(dt.projects).sort(), ['p1', 'p4']);
});
