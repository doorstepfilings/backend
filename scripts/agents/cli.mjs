import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { findRoot, project, workflow, route, sha, readJson, writeJson, inside, expectedFiles, sync, checkGuidance, startTask, getTask, agentToml, mutateTask } from './core.mjs';
import { configureTask, preflight, recordReuse, recordEvidence, manualEvidence, guidanceImpact, completionIssues, runSpec, fingerprint, saveBaseline } from './lifecycle.mjs';
import { genericSkill } from './onboard.mjs';

const ownRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const command = args.shift() || 'help';
const option = name => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };
const options = name => args.flatMap((value, index) => value === name && args[index + 1] ? [args[index + 1]] : []);
const list = name => { const at = args.indexOf(name); if (at < 0) return []; const tail = args.slice(at + 1); const end = tail.findIndex(value => value.startsWith('--')); return end < 0 ? tail : tail.slice(0, end); };
const exists = file => fs.existsSync(file);
const say = value => console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));

function transfer(source, target, check) {
  if (project(source).kind !== 'backend') throw new Error('Shared changes originate in the backend; frontend snapshots cannot publish canonical policy');
  if (project(target).kind !== 'frontend' || path.resolve(source) === path.resolve(target)) throw new Error('Target must be the Filings frontend');
  if (!inside(path.dirname(target), target)) throw new Error('Invalid target');
  const ownedFile = path.join(target, '.agents/transferred.json');
  const prior = exists(ownedFile) ? readJson(ownedFile).files : {};
  const copies = new Map();
  const collect = (relative) => {
    for (const entry of fs.readdirSync(path.join(source, relative), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error('Source symlinks are not transferable');
      const file = `${relative}/${entry.name}`;
      if (entry.isDirectory()) collect(file);
      else copies.set(file, fs.readFileSync(path.join(source, file), 'utf8'));
    }
  };
  collect('.agents/shared'); collect('scripts/agents');
  copies.set('.agents/CHATGPT_PROJECT_INSTRUCTIONS.md', fs.readFileSync(path.join(source, '.agents/CHATGPT_PROJECT_INSTRUCTIONS.md'), 'utf8'));
  const generatedPriorFile = path.join(target, '.agents/generated.json');
  const generatedPrior = exists(generatedPriorFile) ? readJson(generatedPriorFile).files : {};
  const all = new Map([...copies, ...expectedFiles(source)]);
  const before = new Map();
  for (const [relative, content] of all) {
    const destination = path.join(target, relative);
    if (!inside(target, destination)) throw new Error('Transfer path escapes target');
    const actual = exists(destination) ? fs.readFileSync(destination, 'utf8') : null;
    before.set(relative, actual);
    if (!check && actual !== null && actual !== content && (prior[relative] ?? generatedPrior[relative]) !== sha(actual)) throw new Error(`Transfer conflict: ${relative}; review destination edits first`);
  }
  const changes = [...all].filter(([relative, content]) => before.get(relative) !== content).map(([relative]) => relative);
  if (check) return changes;
  for (const relative of changes) {
    const destination = path.join(target, relative);
    const current = exists(destination) ? fs.readFileSync(destination, 'utf8') : null;
    if (current !== before.get(relative)) throw new Error(`Concurrent edit: ${relative}; transfer stopped`);
    fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.writeFileSync(destination, all.get(relative));
  }
  writeJson(ownedFile, { version: workflow(source).version, files: Object.fromEntries([...copies].map(([file, content]) => [file, sha(content)])) });
  sync(target);
  return changes;
}

function installGlobal(root, check) {
  const home = os.homedir();
  const codexHome = process.env.CODEX_HOME || path.join(home, '.codex');
  const backend = project(root).kind === 'backend' ? root : path.resolve(root, '../doorstepfilings-backend');
  const frontend = project(root).kind === 'frontend' ? root : path.resolve(root, '../doorstepfilings-frontend');
  if (project(backend).kind !== 'backend' || project(frontend).kind !== 'frontend') throw new Error('Both Filings projects must be available for the global router');
  const roots = [frontend, backend].map(value => value.replaceAll('\\', '/'));
  const registry = workflow(root);
  const content = `---\nname: filings-workflow\ndescription: Route DoorstepFilings frontend/backend coding work to their installed roles, skills and task guidance.\n---\n\nUse only when the active checkout is ${roots.join(' or ')} (or a verified worktree of one), identified by .agents/project.json product DoorstepFilings. Other projects use their own guidance.\n\nRead the current checkout AGENTS.md, .agents/context/PROJECT_OVERVIEW.md and ARCHITECTURE.md. Start with local .agents/skills/filings-task-workflow/SKILL.md. Task tags select the other five installed skills via .agents/shared/workflow.json. Roles are in .codex/agents/. Use agents:doctor and agents:check for availability/drift.\n\nFollow-ups resume the active task. Defining roles does not authorize delegation. Shared source lives in the backend .agents/shared; never overwrite conflicting generated copies. Plugins require confirmed connection and external writes require authorization. Local guidance does not configure ChatGPT web conversations.\n`;
  const files = new Map([[path.join(home, '.agents/skills/filings-workflow/SKILL.md'), content]]);
  files.set(path.join(home, '.agents/skills/project-task-workflow/SKILL.md'), genericSkill);
  files.set(path.join(home, '.agents/skills/project-task-workflow/scripts/onboard.mjs'), fs.readFileSync(path.join(root, 'scripts/agents/onboard.mjs'), 'utf8'));
  for (const role of registry.roles) files.set(path.join(codexHome, 'agents', `${role.name}.toml`), agentToml(role, true));
  const manifestFile = path.join(codexHome, 'filings-workflow-install.json');
  const prior = exists(manifestFile) ? readJson(manifestFile).files : {};
  const pending = [];
  for (const [file, text] of files) {
    if (!exists(file)) pending.push(file);
    else if (fs.readFileSync(file, 'utf8') !== text) {
      if (!check && prior[file] !== sha(fs.readFileSync(file, 'utf8'))) throw new Error(`Global install conflict: ${file}`);
      pending.push(file);
    }
  }
  const agentsFile = path.join(codexHome, 'AGENTS.md');
  const begin = '<!-- BEGIN:filings-workflow -->'; const end = '<!-- END:filings-workflow -->';
  const block = `${begin}\n## DoorstepFilings project routing\n\nFor ${roots.join(' and ')} or verified worktrees, read the current checkout AGENTS.md and local .agents/skills/filings-task-workflow/SKILL.md at task start. Load only relevant local rules/skills from .agents/shared/workflow.json. Resume task context across follow-ups; refresh verified project facts after changes. Global Filings roles are scoped to these projects. Do not apply Filings rules to Books or unrelated projects. Do not auto-spawn agents, connect plugins, change permissions or trust hooks.\n${end}`;
  const actualAgents = exists(agentsFile) ? fs.readFileSync(agentsFile, 'utf8') : '';
  const start = actualAgents.indexOf(begin); const finish = actualAgents.indexOf(end);
  if ((start < 0) !== (finish < 0) || (start >= 0 && finish < start)) throw new Error('Malformed global routing block; review manually');
  const oldBlock = start < 0 ? null : actualAgents.slice(start, finish + end.length);
  if (oldBlock && oldBlock !== block && prior.globalBlock !== sha(oldBlock) && !check) throw new Error('Global routing block was manually edited; review before replacement');
  let nextAgents = oldBlock ? actualAgents.replace(oldBlock, block) : `${actualAgents}${actualAgents && !actualAgents.endsWith('\n') ? '\n' : ''}\n${block}\n`;
  const generalBegin = '<!-- BEGIN:project-task-workflow -->'; const generalEnd = '<!-- END:project-task-workflow -->';
  const generalBlock = `${generalBegin}\n## Reuse-first coding workflow\n\nFor repository-backed coding tasks read applicable project instructions and inspect structure, existing definitions/consumers and baseline checks before editing. Use the global project-task-workflow skill for generic discovery; enrolled products use their specialized local workflow. Record reuse/extend/create decisions and required checks, implement accepted scope, test and fix introduced defects, then update verified project architecture/skills and sync scoped copies. Research current external facts with authoritative sources; never send private data to search. UI tasks require theme reuse and relevant responsive/keyboard/browser checks. Missing checks remain unverified. New-project discovery is read-only until onboarding is authorized; preserve local stack/package-manager/API/form conventions. Plan/review requests do not authorize product edits. Follow-ups resume tasks. Do not auto-spawn agents, connect accounts, trust hooks or expand permissions.\n${generalEnd}`;
  const generalStart = nextAgents.indexOf(generalBegin); const generalFinish = nextAgents.indexOf(generalEnd);
  if ((generalStart < 0) !== (generalFinish < 0) || generalStart >= 0 && generalFinish < generalStart) throw new Error('Malformed generic global block');
  const oldGeneral = generalStart < 0 ? null : nextAgents.slice(generalStart, generalFinish + generalEnd.length);
  if (oldGeneral && oldGeneral !== generalBlock && prior.generalBlock !== sha(oldGeneral) && !check) throw new Error('Generic global workflow was manually edited');
  nextAgents = oldGeneral ? nextAgents.replace(oldGeneral, generalBlock) : `${nextAgents}\n${generalBlock}\n`;
  if (actualAgents !== nextAgents) pending.push(agentsFile);
  if (check) return pending;
  for (const [file, text] of files) {
    if (!pending.includes(file)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text);
  }
  if (actualAgents !== nextAgents) { fs.mkdirSync(path.dirname(agentsFile), { recursive: true }); fs.writeFileSync(agentsFile, nextAgents); }
  writeJson(manifestFile, { version: registry.version, roots, globalBlock: sha(block), generalBlock: sha(generalBlock), files: Object.fromEntries([...files].map(([file, text]) => [file, sha(text)])) });
  return pending;
}

function verify(root, checks = options('--check'), phase = 'final') {
  if (!checks.length) throw new Error('Specify --check typecheck, --check tests or --check lint --files <paths>');
  const files = list('--files');
  const session = option('--session');
  const task = getTask(root, session);
  if (!task || task.status !== 'active') throw new Error('Start or resume a task before recording verification');
  const results = [];
  for (const name of checks) {
    let result;
    try {
      const spec = runSpec(root, name, name === 'lint' ? files : []);
      const missing = spec.args.find(value => value.includes('node_modules') && !exists(value));
      if (missing) throw new Error('Required local tool is unavailable; no packages downloaded');
      say(`Running ${name}...`);
      const run = spawnSync(spec.executable, spec.args, { cwd: root, stdio: 'inherit', shell: false, timeout: 300000 });
      result = { check: name, files: spec.files, command: [spec.executable, ...spec.args], origin: 'executed', phase, status: run.error ? 'unverified' : run.status === 0 ? 'passed' : 'failed', exitCode: run.status, at: new Date().toISOString(), sourceState: spec.sourceState };
      if (fingerprint(root, name, spec.files) !== spec.sourceState) { result.status = 'unverified'; result.reason = 'Source changed while this check ran'; }
      if (run.error) result.reason = run.error.code || 'Tool execution failed';
    } catch (error) { result = { check: name, files: name === 'lint' ? files : [], phase, status: 'unverified', reason: error.message, at: new Date().toISOString() }; }
    results.push(result); say(result);
    recordEvidence(root, session, result, task.id);
  }
  // Refuse to attach evidence to a different/new task created while the check ran.
  if (results.some(result => result.status !== 'passed')) process.exitCode = 1;
}

try {
  const root = findRoot(process.cwd()) || findRoot(ownRoot);
  if (!root) throw new Error('Run from a configured Filings checkout');
  project(root);
  if (command === 'sync') {
    const target = option('--target'); const check = args.includes('--check');
    const changed = target ? transfer(root, path.resolve(root, target), check) : sync(root, { check });
    say({ mode: check ? 'check' : 'sync', changes: changed });
    if (check && changed.length) process.exitCode = 1;
  } else if (command === 'check') {
    const issues = checkGuidance(root); say({ status: issues.length ? 'failed' : 'passed', issues }); if (issues.length) process.exitCode = 1;
  } else if (command === 'doctor') {
    const kind = project(root).kind;
    const available = file => exists(path.join(root, file));
    say({ root, kind, node: process.version, tools: { typescript: available('node_modules/typescript/bin/tsc'), eslint: available('node_modules/eslint/bin/eslint.js'), ...(kind === 'backend' ? { jest: available('node_modules/jest/bin/jest.js') } : {}) }, guidanceIssues: checkGuidance(root), hookTrust: 'Not inspected or modified. Review project definitions with /hooks; changed definitions require trust.', globalHookSource: exists(path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'hooks.json')) ? 'Present; inspect for duplicate registrations without exposing configuration secrets' : 'No standalone global hooks.json found', activeTask: getTask(root, option('--session'))?.id ?? null });
  } else if (command === 'task:start') {
    const tags = (option('--tags') || '').split(',').map(value => value.trim()).filter(Boolean);
    if (tags.some(value => !/^[a-z][a-z-]{0,40}$/.test(value))) throw new Error('Use comma-separated non-sensitive task tags');
    const criteria = options('--criteria');
    if (criteria.some(value => value.length > 300 || value.includes('\n'))) throw new Error('Use short, non-sensitive acceptance criteria, not raw prompts');
    const session = option('--session');
    startTask(root, { session, tags, criteria, fresh: args.includes('--new'), dependencyChange: args.includes('--dependency-change'), withSibling: args.includes('--with-sibling') });
    let task = configureTask(root, session, { mode: option('--mode') || 'implement', risk: option('--risk') || 'behavior', files: list('--files'), required: (option('--require') || '').split(',').filter(Boolean), workId: option('--work-id') });
    if (!task.preflight) task = preflight(root, session);
    say({ taskId: task.id, routing: route(root, task.tags), criteria: task.criteria, requiredChecks: task.requiredChecks, baseline: 'Structure indexed; run preflight --static for applicable baseline checks before edits' });
  } else if (command === 'preflight') {
    const task = preflight(root, option('--session')); say(task.preflight);
    if (args.includes('--static')) {
      const checks = [...new Set((task.requiredChecks || []).map(spec => spec.check).filter(check => ['typecheck', 'lint', 'agent-lint'].includes(check)))];
      if (checks.length) verify(root, checks, 'preflight');
    }
  } else if (command === 'reuse') {
    const task = recordReuse(root, option('--session'), { decision: option('--decision'), candidates: options('--candidate'), reason: option('--reason') }); say({ reuse: task.reuse });
  } else if (command === 'evidence') {
    const task = manualEvidence(root, option('--session'), { check: option('--check'), files: list('--files'), proof: option('--proof'), status: option('--status'), command: option('--observed-command') }); say(task.verification.at(-1));
  } else if (command === 'baseline') {
    const task = saveBaseline(root, option('--session'), { check: option('--check'), files: list('--files'), reason: option('--reason'), proof: option('--proof') }); say({ limitations: task.baselineIssues });
  } else if (command === 'maintain') {
    sync(root);
    if (args.includes('--sync-peer')) {
      if (!getTask(root, option('--session'))?.withSibling) throw new Error('Peer sync needs approved task sibling scope');
      transfer(root, path.resolve(root, project(root).sibling), false);
    }
    const task = guidanceImpact(root, option('--session'), { files: list('--files'), reason: option('--reason') }); say({ guidance: task.guidance });
  } else if (command === 'task:complete') {
    const session = option('--session'); const task = getTask(root, session);
    if (!task || task.status !== 'active') throw new Error('No active task');
    const baseline = args.includes('--with-baseline-limitations');
    const issues = completionIssues(root, task, { baseline });
    if (task.peerRequired) {
      const peerRoot = path.resolve(root, project(root).sibling); const peer = getTask(peerRoot, session);
      if (!task.workId || peer?.workId !== task.workId) issues.push('Matching peer work ID required');
      else if (!['complete', 'complete_with_baseline_limitations'].includes(peer.status)) issues.push(...completionIssues(peerRoot, peer, { baseline }).map(issue => `Peer: ${issue}`));
      else if (completionIssues(peerRoot, { ...peer, status: 'active' }, { baseline }).length) issues.push('Peer evidence is stale/incomplete');
    }
    if (issues.length) throw new Error(issues.join('; '));
    if (!args.includes('--criteria-verified')) throw new Error('Review all acceptance criteria then pass --criteria-verified; checks alone do not prove them');
    const completed = mutateTask(root, session, current => {
      if (current.id !== task.id || current.revision !== task.revision) throw new Error('Task changed during completion');
      current.status = baseline ? 'complete_with_baseline_limitations' : 'complete'; return current;
    }); say({ status: completed.status, taskId: completed.id });
  } else if (command === 'verify') verify(root);
  else if (command === 'install-global') {
    const check = args.includes('--check'); const changes = installGlobal(root, check); say({ mode: check ? 'check' : 'installed', changes, scope: 'Local Codex only; ChatGPT web instructions and account plugin connections unchanged' }); if (check && changes.length) process.exitCode = 1;
  } else say('Commands: doctor, check, sync, task:start, preflight [--static], reuse, verify, evidence, baseline, maintain [--sync-peer], task:complete --criteria-verified, install-global. See .agents/context/WORKFLOW.md for flags and required evidence.');
} catch (error) { console.error(`Filings workflow: ${error.message}`); process.exitCode = 1; }
