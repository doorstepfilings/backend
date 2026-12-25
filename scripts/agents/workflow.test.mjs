import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readJson, writeJson, findRoot, route, inside, filePolicy, extractPaths, startTask, getTask, sync, checkGuidance, expectedFiles, localCommand, agentToml, sourceState } from './core.mjs';
import { handleHook } from './hook.mjs';

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
function fixture(t, kind = 'frontend') {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), process.platform === 'win32' ? 'filings workflow & ' : 'filings workflow "quoted" & '));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  writeJson(path.join(base, '.agents/project.json'), { product: 'DoorstepFilings', kind });
  writeJson(path.join(base, 'package.json'), { scripts: { test: 'node --test' }, dependencies: {} });
  fs.cpSync(path.join(repository, '.agents/shared'), path.join(base, '.agents/shared'), { recursive: true });
  for (const relative of ['AGENTS.md', '.agents/context/PROJECT_OVERVIEW.md', '.agents/context/ARCHITECTURE.md', '.agents/context/WORKFLOW.md']) {
    fs.mkdirSync(path.dirname(path.join(base, relative)), { recursive: true }); fs.writeFileSync(path.join(base, relative), '# Fixture\n');
  }
  fs.writeFileSync(path.join(base, '.agents/CHATGPT_PROJECT_INSTRUCTIONS.md'), '# Fixture project instructions\n');
  return base;
}

test('task tags select relevant skills and report unknown tags', t => {
  const root = fixture(t); const selected = route(root, ['ui', 'api', 'unrecognized', 'ui']);
  assert.deepEqual(selected.unknown, ['unrecognized']);
  assert.equal(selected.skills.filter(value => value === 'filings-design-quality').length, 1);
  assert(!selected.skills.includes('filings-bug-fix'));
});

test('root discovery works in a nested folder and rejects unrelated trees', t => {
  const root = fixture(t); const child = path.join(root, 'app/dashboard'); fs.mkdirSync(child, { recursive: true });
  assert.equal(findRoot(child), root); assert.equal(findRoot(path.parse(root).root), null);
});

test('path guard rejects traversal and out-of-root paths', t => {
  const root = fixture(t);
  assert.equal(filePolicy(root, '../outside.ts').allowed, false);
  assert.equal(inside(root, path.join(root, 'child/new.ts')), true);
});

test('secret filenames are blocked even for reads', t => {
  const root = fixture(t);
  for (const file of ['.env', '.env.local', '.envbackup', 'folder/.ENV.production', 'credentials.json']) assert.equal(filePolicy(root, file, { read: true }).allowed, false);
});

test('generated files are protected; dependency updates require task scope', t => {
  const root = fixture(t);
  assert.equal(filePolicy(root, '.next/cache/test.json').allowed, false);
  assert.equal(filePolicy(root, 'package-lock.json').allowed, false);
  assert.equal(filePolicy(root, 'package-lock.json', { dependencyChange: true }).allowed, true);
});

test('existing migrations are protected while new reviewed paths can be created', t => {
  const root = fixture(t); const file = path.join(root, 'prisma/migrations/old/migration.sql'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '-- fixture');
  assert.equal(filePolicy(root, 'prisma/migrations/old/migration.sql').allowed, false);
  assert.equal(filePolicy(root, 'prisma/migrations/new/migration.sql').allowed, true);
});

test('legitimate duplicate framework and skill filenames are allowed', t => {
  const root = fixture(t);
  for (const file of ['app/a/page.tsx', 'app/b/page.tsx', 'app/a/layout.tsx', 'app/b/route.ts', '.agents/skills/a/SKILL.md', '.agents/skills/b/SKILL.md']) assert.equal(filePolicy(root, file).allowed, true);
});

test('junctions cannot route new files outside the project', t => {
  const root = fixture(t); const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'filings-outside-')); t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  const link = path.join(root, 'escape');
  fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(filePolicy(root, 'escape/new.ts').allowed, false);
});

test('patch adapter checks add, update, delete and move destination paths', () => {
  const command = '*** Begin Patch\n*** Add File: app/a/page.tsx\n+x\n*** Update File: lib/a.ts\n*** Move to: ../escape.ts\n@@\n-a\n+b\n*** Delete File: lib/b.ts\n*** End Patch';
  assert.deepEqual(extractPaths({ command }, 'apply_patch').paths, ['app/a/page.tsx', 'lib/a.ts', '../escape.ts', 'lib/b.ts']);
  assert.equal(extractPaths({}, 'apply_patch').ambiguous, true);
  assert.equal(extractPaths({}, 'mcp__fs__write_file').ambiguous, true);
});

test('shell tool input is explicitly unsupported instead of treated as verified', () => {
  assert.equal(extractPaths({ command: 'some shell command' }, 'Bash').supported, false);
});

test('sync is deterministic; check mode reports drift without writing', t => {
  const root = fixture(t); assert(sync(root).length > 0);
  const file = path.join(root, '.codex/hooks.json'); const before = fs.readFileSync(file, 'utf8');
  assert.deepEqual(sync(root), []); assert.deepEqual(sync(root, { check: true }), []); assert.deepEqual(checkGuidance(root), []);
  const registry = readJson(path.join(root, '.agents/shared/workflow.json')); registry.roles[0].description += ' changed'; writeJson(path.join(root, '.agents/shared/workflow.json'), registry);
  assert(sync(root, { check: true }).includes('.codex/agents/filings-coordinator.toml'));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('destination edits produce a conflict and no generated changes are overwritten', t => {
  const root = fixture(t); sync(root);
  const file = path.join(root, '.agents/skills/filings-bug-fix/SKILL.md'); fs.appendFileSync(file, '\nManual edit\n');
  assert.throws(() => sync(root), /Sync conflict/); assert(fs.readFileSync(file, 'utf8').includes('Manual edit'));
});

test('missing tools cannot produce a successful recorded check', t => {
  const root = fixture(t); const spec = localCommand(root, 'typecheck');
  const result = spawnSync(spec.executable, spec.args, { cwd: root, encoding: 'utf8', shell: false });
  assert.notEqual(result.status, 0);
  assert.throws(() => localCommand(root, 'lint'), /explicit/);
  assert.throws(() => localCommand(root, 'arbitrary-command'), /Unsupported/);
});

test('lint paths remain argv values and cannot become shell commands', t => {
  const root = fixture(t); const file = 'lib/space & quote\' name.ts';
  const spec = localCommand(root, 'lint', [file]);
  assert.equal(spec.args.at(-1), path.resolve(root, file)); assert(spec.args.includes('--no-fix')); assert(spec.args.includes('--'));
});

test('follow-up task resumes id and criteria; new task gets a separate id', t => {
  const root = fixture(t);
  const first = startTask(root, { session: 'one', tags: ['ui'], criteria: ['Keyboard opens accordion'] });
  const follow = startTask(root, { session: 'one', tags: ['api'] });
  assert.equal(follow.id, first.id); assert.deepEqual(follow.criteria, first.criteria); assert.deepEqual(follow.tags, ['ui', 'api']);
  assert.notEqual(startTask(root, { session: 'one', fresh: true }).id, first.id);
  assert.equal(getTask(root, 'two'), null);
});

test('prompt hook routes without persisting prompt contents', t => {
  const root = fixture(t); const prompt = '[ui] Private fixture text that must not be stored';
  handleHook({ cwd: root, hook_event_name: 'UserPromptSubmit', session_id: 'privacy', prompt });
  const task = getTask(root, 'privacy'); assert.deepEqual(task.tags, ['ui']); assert(!JSON.stringify(task).includes('Private fixture'));
});

test('pre-tool guard uses Codex deny shape without granting permissions', t => {
  const root = fixture(t);
  const denial = handleHook({ cwd: root, hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: .env.local\n*** End Patch' } });
  assert.equal(denial.hookSpecificOutput.permissionDecision, 'deny'); assert(!('continue' in denial));
  assert.deepEqual(handleHook({ cwd: root, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: 'app/a/page.tsx' } }), {});
});

test('stop hook never requests automatic continuation or loops', t => {
  const root = fixture(t); const input = { cwd: root, hook_event_name: 'Stop', session_id: 'stop' };
  const result = handleHook(input); assert(result.systemMessage); assert(!('decision' in result));
  assert.deepEqual(handleHook({ ...input, stop_hook_active: true }), {});
});

test('malformed inputs and unknown events report unverified instead of success', t => {
  assert(handleHook(null).systemMessage.includes('no check was verified'));
  const root = fixture(t); assert(handleHook({ cwd: root, hook_event_name: 'NotAnEvent' }).systemMessage.includes('no check was verified'));
});

test('roles inherit model and permissions and contain no fabricated config fields', t => {
  const root = fixture(t); const registry = readJson(path.join(root, '.agents/shared/workflow.json'));
  assert.equal(registry.roles.length, 7); assert.equal(registry.skills.length, 6);
  for (const role of registry.roles) {
    const text = agentToml(role, true); assert(text.includes('name = ')); assert(text.includes('description = ')); assert(text.includes('developer_instructions = '));
    assert(!/^model\s*=/m.test(text)); assert(!/^sandbox_mode\s*=/m.test(text));
  }
});

test('hook registrations are unique and use a fixed payload-free launcher', t => {
  const root = fixture(t); const hooks = JSON.parse(expectedFiles(root).get('.codex/hooks.json')).hooks;
  for (const [event, entries] of Object.entries(hooks)) {
    assert.equal(entries.length, 1); assert.equal(entries[0].hooks.length, 1);
    const handler = entries[0].hooks[0]; assert(handler.timeout <= 8); assert(!handler.command.includes('tool_input')); assert(!handler.command.includes('execSync'));
    assert(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop'].includes(event));
  }
});

test('code fingerprint changes after source edits and ignores local task evidence', t => {
  const root = fixture(t); const before = sourceState(root); startTask(root, { session: 'state' }); assert.equal(sourceState(root), before);
  fs.mkdirSync(path.join(root, 'lib')); fs.writeFileSync(path.join(root, 'lib/new.ts'), 'export const value = 1;'); assert.notEqual(sourceState(root), before);
});

test('CLI records missing tools as unverified and exits unsuccessfully', t => {
  const root = fixture(t); startTask(root, { session: 'cli', criteria: ['Tool failure stays visible'] });
  const run = spawnSync(process.execPath, [path.join(repository, 'scripts/agents/cli.mjs'), 'verify', '--session', 'cli', '--check', 'typecheck'], { cwd: root, encoding: 'utf8', shell: false });
  assert.equal(run.status, 1); assert.equal(getTask(root, 'cli').verification[0].status, 'unverified');
});

test('backend-to-frontend transfer works standalone and refuses destination conflicts', t => {
  const backend = fixture(t, 'backend'); const frontend = fixture(t, 'frontend');
  fs.cpSync(path.join(repository, 'scripts/agents'), path.join(backend, 'scripts/agents'), { recursive: true });
  sync(backend);
  const run = args => spawnSync(process.execPath, [path.join(repository, 'scripts/agents/cli.mjs'), ...args], { cwd: backend, encoding: 'utf8', shell: false });
  const first = run(['sync', '--target', frontend]); assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(checkGuidance(frontend), []);
  assert.equal(run(['sync', '--target', frontend, '--check']).status, 0);
  const copied = path.join(frontend, '.agents/skills/filings-bug-fix/SKILL.md'); fs.appendFileSync(copied, '\nKeep my edit\n');
  const conflict = run(['sync', '--target', frontend]); assert.equal(conflict.status, 1); assert(conflict.stderr.includes('conflict')); assert(fs.readFileSync(copied, 'utf8').includes('Keep my edit'));
});

test('authorized fullstack scope permits the verified peer but not other projects', t => {
  const root = fixture(t); const peer = fixture(t, 'backend');
  writeJson(path.join(root, '.agents/project.json'), { product: 'DoorstepFilings', kind: 'frontend', sibling: peer });
  const input = { cwd: root, session_id: 'fullstack', hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(peer, 'src/new.ts') } };
  assert.equal(handleHook(input).hookSpecificOutput.permissionDecision, 'deny');
  startTask(root, { session: 'fullstack', withSibling: true }); assert.deepEqual(handleHook(input), {});
  assert.equal(handleHook({ ...input, tool_input: { file_path: path.join(peer, '.env.local') } }).hookSpecificOutput.permissionDecision, 'deny');
});

test('registered launcher runs from a nested cwd and consumes JSON stdin safely', t => {
  const root = fixture(t); fs.cpSync(path.join(repository, 'scripts/agents'), path.join(root, 'scripts/agents'), { recursive: true });
  const cwd = path.join(root, 'app/nested'); fs.mkdirSync(cwd, { recursive: true });
  const definition = JSON.parse(expectedFiles(root).get('.codex/hooks.json')).hooks.SessionStart[0].hooks[0];
  // Execute only the fixed, generated command; all event input is separate stdin.
  const run = spawnSync(definition.command, { cwd, shell: true, input: JSON.stringify({ cwd, hook_event_name: 'SessionStart' }), encoding: 'utf8', timeout: 8000 });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(run.stdout).hookSpecificOutput.hookEventName, 'SessionStart');
});
