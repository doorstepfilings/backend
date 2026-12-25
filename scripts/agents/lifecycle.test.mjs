import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { readJson, writeJson, startTask, getTask, mutateTask, taskPath, sync } from './core.mjs';
import { configureTask, preflight, recordReuse, recordEvidence, guidanceImpact, completionIssues, checkSpec, fingerprint, manualEvidence } from './lifecycle.mjs';
import { previewProject, applyOnboarding } from './onboard.mjs';
import { handleHook } from './hook.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'filings-v2 & '));
  t.after(() => {
    const resolved = fs.realpathSync(root);
    assert.equal(path.dirname(resolved).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase());
    assert(path.basename(resolved).startsWith('filings-v2 & '));
    fs.rmSync(resolved, { recursive: true, force: true });
  });
  writeJson(path.join(root, '.agents/project.json'), { product: 'DoorstepFilings', kind: 'frontend' });
  writeJson(path.join(root, 'package.json'), { name: 'fixture', scripts: {} });
  fs.cpSync(path.join(repository, '.agents/shared'), path.join(root, '.agents/shared'), { recursive: true });
  for (const file of ['AGENTS.md', '.agents/context/PROJECT_OVERVIEW.md', '.agents/context/ARCHITECTURE.md', '.agents/context/WORKFLOW.md']) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), '# Existing project rules\n'); }
  sync(root); return root;
}
function start(root, tags = ['agent-rules']) {
  startTask(root, { session: 'v2', tags, criteria: ['Accepted behavior is verified'] });
  configureTask(root, 'v2'); preflight(root, 'v2');
  for (const spec of getTask(root, 'v2').requiredChecks.filter(item => ['typecheck', 'lint', 'agent-lint'].includes(item.check))) result(root, spec.check, spec.files, 'passed', 'preflight');
  recordReuse(root, 'v2', { decision: 'not-applicable', reason: 'Synthetic tooling fixture with no application component changes' });
}
function result(root, check, files = [], status = 'passed', phase = 'final') {
  const spec = checkSpec(root, check, files);
  recordEvidence(root, 'v2', { ...spec, status, phase, sourceState: fingerprint(root, check, files), origin: 'synthetic-test-fixture' });
}
function maintained(root) { guidanceImpact(root, 'v2', { reason: 'Verified synthetic fixture requires no semantic project changes' }); }

test('required-check matrix blocks a task with only one passing check', t => {
  const root = fixture(t); start(root); maintained(root); result(root, 'guidance');
  assert(completionIssues(root, getTask(root, 'v2')).some(issue => issue.includes('agent-tests')));
});

test('all current required checks plus reuse and maintenance allow completion', t => {
  const root = fixture(t); start(root); maintained(root);
  for (const check of ['guidance', 'agent-tests', 'agent-lint']) result(root, check);
  assert.deepEqual(completionIssues(root, getTask(root, 'v2')), []);
});

test('preflight results cannot masquerade as final verification', t => {
  const root = fixture(t); start(root); maintained(root);
  for (const check of ['guidance', 'agent-tests', 'agent-lint']) result(root, check, [], 'passed', 'preflight');
  assert(completionIssues(root, getTask(root, 'v2')).some(issue => issue.includes('missing/failed')));
});

test('lint file scopes and projects have distinct evidence identities', t => {
  const root = fixture(t); const other = fixture(t);
  assert.notEqual(checkSpec(root, 'lint', ['lib/a.ts']).id, checkSpec(root, 'lint', ['lib/b.ts']).id);
  assert.notEqual(checkSpec(root, 'typecheck').id, checkSpec(other, 'typecheck').id);
});

test('a passing lint scope cannot hide another scoped failure', t => {
  const root = fixture(t); start(root);
  configureTask(root, 'v2', { required: ['lint'], files: ['lib/a.ts'] }); configureTask(root, 'v2', { required: ['lint'], files: ['lib/b.ts'] });
  maintained(root); result(root, 'lint', ['lib/a.ts'], 'failed'); result(root, 'lint', ['lib/b.ts']);
  assert(completionIssues(root, getTask(root, 'v2')).some(issue => issue.includes(checkSpec(root, 'lint', ['lib/a.ts']).id)));
});

test('root config, proxy and newly added source directories invalidate runtime evidence', t => {
  const root = fixture(t); const before = fingerprint(root);
  fs.writeFileSync(path.join(root, 'proxy.ts'), 'export const proxy = 1;'); assert.notEqual(fingerprint(root), before);
  const second = fingerprint(root); fs.mkdirSync(path.join(root, 'new-domain')); fs.writeFileSync(path.join(root, 'new-domain/auth-token.ts'), 'export const tokenHandler = 1;'); assert.notEqual(fingerprint(root), second);
});

test('secret files and local records are excluded from fingerprints', t => {
  const root = fixture(t); const before = fingerprint(root);
  fs.writeFileSync(path.join(root, '.env.fixture'), 'SYNTHETIC_ONLY=fixture'); start(root);
  assert.equal(fingerprint(root), before);
});

test('new feature sources require a guidance update and refresh feature index', t => {
  const root = fixture(t); start(root); fs.mkdirSync(path.join(root, 'components')); fs.writeFileSync(path.join(root, 'components/new-feature.tsx'), 'export function NewFeature() {}');
  assert.throws(() => maintained(root), /architecture or skill-reference update/);
  fs.appendFileSync(path.join(root, '.agents/context/ARCHITECTURE.md'), '\nNewFeature is the new reusable UI fixture.\n');
  guidanceImpact(root, 'v2', { files: ['.agents/context/ARCHITECTURE.md'], reason: 'Verified architecture now describes the new reusable feature' });
  assert(readJson(path.join(root, '.agents/context/FEATURE_INDEX.json')).entries.some(entry => entry.path === 'components/new-feature.tsx'));
});

test('repeated preflight cannot erase the original feature-change baseline', t => {
  const root = fixture(t); start(root); const original = getTask(root, 'v2').preflight;
  fs.mkdirSync(path.join(root, 'lib')); fs.writeFileSync(path.join(root, 'lib/added.ts'), 'export const added = true;');
  preflight(root, 'v2'); assert.deepEqual(getTask(root, 'v2').preflight, original);
  assert.throws(() => maintained(root), /architecture or skill-reference update/);
});

test('reuse and preflight are enforced before implementation completion', t => {
  const root = fixture(t); startTask(root, { session: 'v2', tags: ['docs'], criteria: ['Fixture'] }); configureTask(root, 'v2');
  assert(completionIssues(root, getTask(root, 'v2')).includes('Project preflight missing'));
  assert.throws(() => recordReuse(root, 'v2', { decision: 'extend', candidates: [], reason: 'Need inspected source references' }), /candidates/);
});

test('plan mode has no product edit/reuse or application-test requirement', t => {
  const root = fixture(t); startTask(root, { session: 'v2', tags: ['ui'], criteria: ['Reviewable plan'] }); configureTask(root, 'v2', { mode: 'plan' }); preflight(root, 'v2'); result(root, 'guidance');
  assert.deepEqual(completionIssues(root, getTask(root, 'v2')), []);
});

test('UI work requires browser evidence and machine checks cannot be manually attested', t => {
  const root = fixture(t); start(root, ['ui']); assert(getTask(root, 'v2').requiredChecks.some(spec => spec.check === 'browser'));
  assert.throws(() => manualEvidence(root, 'v2', { check: 'typecheck' }), /cannot be attested/);
});

test('manual proof artifact changes invalidate the observation', t => {
  const root = fixture(t); start(root); configureTask(root, 'v2', { required: ['browser'] }); maintained(root);
  const proof = '.agents/reports/qa/browser.md'; fs.mkdirSync(path.dirname(path.join(root, proof)), { recursive: true }); fs.writeFileSync(path.join(root, proof), 'Synthetic observed browser result');
  manualEvidence(root, 'v2', { check: 'browser', status: 'passed', proof, command: 'Synthetic browser fixture observation' });
  fs.appendFileSync(path.join(root, proof), ' changed'); assert(completionIssues(root, getTask(root, 'v2')).includes('Proof artifact changed'));
});

test('task mutation locks prevent lost concurrent updates and stale task evidence', t => {
  const root = fixture(t); start(root); const lock = `${taskPath(root, 'v2')}.lock`; fs.writeFileSync(lock, 'fixture');
  assert.throws(() => mutateTask(root, 'v2', task => task)); fs.unlinkSync(lock);
  assert.throws(() => recordEvidence(root, 'v2', { check: 'guidance' }, 'wrong-task-id'), /changed/);
});

test('structured edits require static baseline but a reproduced failure may be fixed', t => {
  const root = fixture(t); startTask(root, { session: 'v2', tags: ['agent-rules'], criteria: ['Baseline before editing'] }); configureTask(root, 'v2'); preflight(root, 'v2');
  const input = { cwd: root, session_id: 'v2', hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'scripts/example.mjs' } };
  assert.equal(handleHook(input).hookSpecificOutput.permissionDecision, 'deny');
  result(root, 'agent-lint', [], 'failed', 'preflight');
  assert.deepEqual(handleHook(input), {});
});

test('new-project preview is read-only and preserves its package manager and local rules', t => {
  const root = fixture(t); fs.unlinkSync(path.join(root, '.agents/project.json'));
  writeJson(path.join(root, 'package.json'), { name: 'other-product', packageManager: 'pnpm@10', scripts: { test: 'custom-test' }, dependencies: { vue: '3' } });
  const before = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8'); const preview = previewProject(root);
  assert.equal(preview.profile.packageManager, 'pnpm'); assert.deepEqual(preview.profile.frameworks, ['vue']); assert.equal(preview.profile.commands.test, 'custom-test');
  assert.equal(fs.existsSync(path.join(root, '.agents/workflow-profile.json')), false);
  applyOnboarding(root, preview.fingerprint); assert(fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8').startsWith(before));
  assert.equal(fs.existsSync(path.join(root, '.codex/hooks.json')), true); // existing Filings fixture hook was preserved, none added by onboarding
  assert.equal(applyOnboarding(root, previewProject(root).fingerprint).hooksInstalled, false);
});

test('onboarding rejects stale previews, local conflicts and overwriting Filings adapter', t => {
  const root = fixture(t); assert.throws(() => applyOnboarding(root, previewProject(root).fingerprint), /specialized adapter/);
  fs.unlinkSync(path.join(root, '.agents/project.json')); const preview = previewProject(root); fs.appendFileSync(path.join(root, 'AGENTS.md'), 'New instruction');
  assert.throws(() => applyOnboarding(root, preview.fingerprint), /fresh preview/);
  applyOnboarding(root, previewProject(root).fingerprint); fs.appendFileSync(path.join(root, '.agents/skills/project-task-workflow/SKILL.md'), 'Preserve this edit');
  assert.throws(() => applyOnboarding(root, previewProject(root).fingerprint), /conflict/);
});
