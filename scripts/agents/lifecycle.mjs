import fs from 'node:fs';
import path from 'node:path';
import { sha, json, writeJson, inside, project, getTask, localCommand, checkGuidance, mutateTask, inventory } from './core.mjs';

const ignored = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'coverage', 'generated', 'uploads', 'storage', 'private', 'var', '.vercel', '.turbo']);
const secret = name => /^\.env|^id_(?:rsa|ed25519)/i.test(name) || /\.(pem|key|p12|pfx)$/i.test(name) || !/\.(?:[cm]?[jt]sx?|md)$/i.test(name) && /credentials|secret|(?:^|[._-])token(?:[._-]|$)/i.test(name);
export function sourceFiles(root) {
  const files = [];
  function scan(relative = '', depth = 0) {
    if (depth > 30) throw new Error('Source discovery depth exceeded; narrow the project profile');
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      if (entry.isSymbolicLink() || ignored.has(entry.name) || secret(entry.name)) continue;
      const file = relative ? `${relative}/${entry.name}` : entry.name;
      if (file === '.agents/local' || file === '.agents/reports') continue;
      if (entry.isDirectory()) scan(file, depth + 1);
      else if (/\.(?:[cm]?[jt]sx?|css|scss|prisma|sql|json|md|ya?ml|toml)$/.test(file) && !/(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/.test(file)) {
        if (!inside(root, path.join(root, file))) throw new Error('Source discovery escaped project');
        if (fs.statSync(path.join(root, file)).size > 10 * 1024 * 1024) throw new Error('Source file exceeds discovery limit; refine profile');
        files.push(file);
        if (files.length > 20000) throw new Error('Source discovery limit exceeded; refine profile');
      }
    }
  }
  scan(); return files.sort();
}

export function fingerprint(root, check = 'typecheck', files = []) {
  const tooling = ['guidance', 'agent-tests', 'agent-lint'].includes(check);
  const selected = sourceFiles(root).filter(file => {
    if (tooling) return /^(?:scripts\/agents\/|\.agents\/(?:shared|context|rules|skills)\/|\.codex\/)/.test(file) || ['package.json', 'AGENTS.md', '.agents/project.json', '.agents/generated.json', '.agents/transferred.json'].includes(file);
    if (file.startsWith('.agents/') || file.startsWith('.codex/') || file.startsWith('scripts/agents/') || file.endsWith('.md')) return false;
    return check !== 'lint' || files.includes(file) || /(?:^|\/)(?:eslint\.config\.|\.eslintrc|tsconfig|package\.json)/.test(file);
  });
  for (const lock of ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb']) if (fs.existsSync(path.join(root, lock))) selected.push(lock);
  for (const file of files) if (!selected.includes(file)) selected.push(file);
  return sha(selected.sort().map(file => {
    const target = safeFile(root, file);
    return `${file}:${fs.existsSync(target) ? sha(fs.readFileSync(target)) : 'missing'}`;
  }).join('\n'));
}

export function safeFile(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\0')) throw new Error('Invalid source path');
  const target = path.resolve(root, relative);
  if (!inside(root, target)) throw new Error('Path escapes project');
  const normalized = path.relative(root, target).replaceAll('\\', '/');
  if (normalized.split('/').some(part => secret(part) || ignored.has(part)) || fs.existsSync(target) && fs.lstatSync(target).isSymbolicLink()) throw new Error('Protected or private source path');
  return target;
}

export function checkSpec(root, check, files = []) {
  const normalized = [...new Set(files.map(file => path.relative(root, safeFile(root, file)).replaceAll('\\', '/')))].sort();
  if (!['typecheck', 'tests', 'lint', 'guidance', 'agent-tests', 'agent-lint', 'browser', 'integration', 'reference-cases', 'build', 'prisma'].includes(check)) throw new Error('Unknown verification kind');
  const recipe = sha(localCommand.toString());
  return { id: sha(json([fs.realpathSync(root), check, normalized, recipe, process.version])).slice(0, 24), check, files: normalized, project: project(root).kind, recipe };
}

export function configureTask(root, session, { mode = 'implement', risk = 'behavior', files = [], required = [], workId } = {}) {
  if (!['implement', 'plan', 'review'].includes(mode) || !['behavior', 'cosmetic'].includes(risk)) throw new Error('Invalid task mode/risk');
  const task = getTask(root, session);
  if (!task) throw new Error('Start a task first');
  if (task.mode && task.mode !== mode) throw new Error('Task mode changed; start a separate task with --new');
  const checks = ['guidance'];
  const tooling = task.tags.includes('agent-rules');
  const docsOnly = task.tags.length > 0 && task.tags.every(tag => ['docs', 'agent-rules'].includes(tag));
  if (mode === 'implement') {
    if (tooling) checks.push('agent-tests', 'agent-lint');
    if (!docsOnly) {
      checks.push('typecheck', 'lint');
      if (risk !== 'cosmetic') checks.push('tests');
      if (task.tags.includes('ui')) checks.push('browser');
      if (task.tags.some(tag => ['api', 'auth', 'uploads', 'payments'].includes(tag))) checks.push('integration');
      if (task.tags.some(tag => ['tax', 'imports'].includes(tag))) checks.push('reference-cases');
      if (task.tags.includes('data')) checks.push('prisma');
    }
  }
  checks.push(...required);
  const specs = [...new Set(checks)].map(check => checkSpec(root, check, check === 'lint' ? files : []));
  return mutateTask(root, session, current => {
    const existing = (current.requiredChecks || []).filter(spec => !(spec.check === 'lint' && spec.files.length === 0 && files.length > 0));
    // Requirements only accumulate. Replacing an unresolved lint scope is an explicit task change.
    current.requiredChecks = [...new Map([...existing, ...specs].map(spec => [spec.id, spec])).values()];
    current.mode = mode; current.risk = risk;
    current.workId = workId || current.workId || null;
    if (current.workId && !/^[a-zA-Z0-9_-]{1,80}$/.test(current.workId)) throw new Error('Use a short non-sensitive work ID');
    current.peerRequired = Boolean(mode === 'implement' && current.withSibling && current.tags.includes('api'));
    return current;
  });
}

export function buildReuseIndex(root) {
  const files = sourceFiles(root);
  const entries = files.filter(file => /^(?:components|lib|src|store|types|app)\//.test(file) && /\.[cm]?[jt]sx?$/.test(file)).map(file => {
    const content = fs.readFileSync(safeFile(root, file), 'utf8');
    return { path: file, hash: sha(content), exports: [...content.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|interface|type)\s+(\w+)/g)].slice(0, 20).map(match => match[1]) };
  });
  return { version: 2, project: project(root).kind, entries, note: 'Discovery candidates only; inspect definitions and consumers before reuse.' };
}

export function preflight(root, session) {
  const current = getTask(root, session); if (!current) throw new Error('Start a task first');
  if (current.preflight?.indexFile && fs.existsSync(safeFile(root, current.preflight.indexFile))) return current;
  const index = buildReuseIndex(root);
  const guidanceHashes = Object.fromEntries(sourceFiles(root).filter(file => file === 'AGENTS.md' || /^\.agents\/(?:context|shared)\/.+\.md$/.test(file)).map(file => [file, sha(fs.readFileSync(safeFile(root, file)))]));
  const relative = `.agents/local/reuse/${current.id}.json`;
  const indexFile = safeFile(root, relative);
  writeJson(indexFile, index);
  return mutateTask(root, session, task => {
    if (task.id !== current.id) throw new Error('Task changed during preflight');
    task.preflight = { at: new Date().toISOString(), inventoryHash: sha(json(inventory(root))), sourceState: fingerprint(root), indexHash: sha(json(index)), indexFile: relative, sourceCount: index.entries.length, guidanceHashes };
    return task;
  });
}

export function recordReuse(root, session, { decision, candidates = [], reason }) {
  if (!['reuse', 'extend', 'create', 'not-applicable'].includes(decision) || typeof reason !== 'string' || reason.length < 12 || reason.length > 500) throw new Error('Record a reuse/extend/create decision and a short concrete reason');
  if (['reuse', 'extend'].includes(decision) && !candidates.length) throw new Error('Reuse/extend needs inspected source candidates');
  for (const file of candidates) if (!fs.existsSync(safeFile(root, file)) || !fs.statSync(safeFile(root, file)).isFile()) throw new Error('Reuse candidate must be an existing source file');
  return mutateTask(root, session, task => {
    if (!task.preflight) throw new Error('Run preflight before recording reuse');
    task.reuse = [...(task.reuse || []), { decision, candidates, reason, at: new Date().toISOString() }].slice(-50);
    return task;
  });
}

export function recordEvidence(root, session, result, expectedTask) {
  return mutateTask(root, session, task => {
    if (expectedTask && task.id !== expectedTask) throw new Error('Task changed during verification');
    const id = checkSpec(root, result.check, result.files || []).id;
    task.verification = [...task.verification, { ...result, checkId: id }].slice(-200);
    return task;
  });
}

export function manualEvidence(root, session, { check, files = [], proof, status, command }) {
  if (!['browser', 'integration', 'reference-cases', 'build', 'prisma'].includes(check)) throw new Error('Machine checks cannot be attested manually');
  if (!['passed', 'failed', 'unverified'].includes(status)) throw new Error('Record actual observed status');
  const normalized = proof?.replaceAll('\\', '/');
  if (!normalized?.startsWith('.agents/reports/') || !/\.(?:md|json|png)$/.test(normalized)) throw new Error('Proof must be a non-sensitive report artifact under .agents/reports/');
  const target = safeFile(root, normalized);
  if (!fs.existsSync(target) || fs.statSync(target).size === 0) throw new Error('Proof artifact is missing or empty');
  if (!command || command.length > 300) throw new Error('Record the actual observed tool/command without secrets');
  const spec = checkSpec(root, check, files);
  return recordEvidence(root, session, { ...spec, status, origin: 'attested-observation', observedCommand: command, proof: normalized, proofHash: sha(fs.readFileSync(target)), sourceState: fingerprint(root, check, files), at: new Date().toISOString() });
}

export function guidanceImpact(root, session, { files = [], reason }) {
  if (!reason || reason.length < 12 || reason.length > 500) throw new Error('Explain the verified guidance impact or why no semantic update is needed');
  for (const file of files) {
    if (!file.startsWith('.agents/context/') && !file.startsWith('.agents/shared/') && file !== 'AGENTS.md') throw new Error('Guidance evidence must reference authored project context or shared guidance');
    if (!fs.existsSync(safeFile(root, file))) throw new Error('Guidance file is missing');
  }
  const task = getTask(root, session);
  if (!task?.preflight?.indexFile) throw new Error('Preflight index required before maintenance');
  const previous = JSON.parse(fs.readFileSync(safeFile(root, task.preflight.indexFile), 'utf8'));
  const index = buildReuseIndex(root);
  const oldEntries = new Map(previous.entries.map(entry => [entry.path, entry.hash]));
  const changes = index.entries.filter(entry => oldEntries.get(entry.path) !== entry.hash).map(entry => entry.path);
  const added = index.entries.filter(entry => !oldEntries.has(entry.path)).map(entry => entry.path);
  if (added.length && files.length === 0) throw new Error('New feature source requires a verified architecture or skill-reference update');
  if (added.length && !files.some(file => task.preflight.guidanceHashes?.[file] !== sha(fs.readFileSync(safeFile(root, file))))) throw new Error('New feature source needs an actual authored guidance change, not an unchanged reference');
  writeJson(safeFile(root, '.agents/context/FEATURE_INDEX.json'), index);
  const issues = checkGuidance(root);
  if (issues.length) throw new Error(`Resolve guidance drift first: ${issues[0]}`);
  return mutateTask(root, session, task => {
    task.guidance = { files, reason, changedSources: changes, addedSources: added, runtimeState: fingerprint(root), state: fingerprint(root, 'guidance'), at: new Date().toISOString() };
    return task;
  });
}

export function completionIssues(root, task, { baseline = false } = {}) {
  const issues = [];
  if (!task || task.status !== 'active') return ['No active task'];
  if (!task.criteria?.length) issues.push('Acceptance criteria missing');
  if (!task.preflight) issues.push('Project preflight missing');
  issues.push(...missingStaticBaseline(task).map(check => `Preflight static check missing: ${check}`));
  if (task.mode === 'implement' && !task.reuse?.length) issues.push('Reuse decision missing');
  if (!task.requiredChecks?.length) issues.push('Required-check matrix missing; configure task:start');
  for (const spec of task.requiredChecks || []) {
    if (spec.check === 'lint' && !spec.files.length) { issues.push('Lint file scope missing; start a new scoped task if requirements were incomplete'); continue; }
    const result = [...task.verification].reverse().find(item => item.checkId === spec.id && item.phase !== 'preflight');
    const limited = baseline && result?.status === 'failed' && task.baselineIssues?.some(item => item.checkId === spec.id && item.sourceState === result.sourceState);
    if (limited) {
      const limitation = task.baselineIssues.find(item => item.checkId === spec.id && item.sourceState === result.sourceState);
      if (!fs.existsSync(safeFile(root, limitation.proof)) || sha(fs.readFileSync(safeFile(root, limitation.proof))) !== limitation.proofHash) issues.push('Baseline limitation proof changed');
    }
    if (!result || result.status !== 'passed' && !limited) issues.push(`Required ${spec.check} (${spec.id}) is missing/failed/unverified`);
    if (result && result.sourceState !== fingerprint(root, spec.check, spec.files)) issues.push(`Stale ${spec.check} evidence`);
    if (result?.proof && (!fs.existsSync(safeFile(root, result.proof)) || sha(fs.readFileSync(safeFile(root, result.proof))) !== result.proofHash)) issues.push('Proof artifact changed');
  }
  if (checkGuidance(root).length) issues.push('Guidance drift remains');
  if (task.mode === 'implement' && (!task.guidance || task.guidance.state !== fingerprint(root, 'guidance') || task.guidance.runtimeState !== fingerprint(root))) issues.push('Guidance impact review is missing/stale');
  return issues;
}

export function missingStaticBaseline(task) {
  if (task?.mode !== 'implement') return [];
  return (task.requiredChecks || []).filter(spec => ['typecheck', 'lint', 'agent-lint'].includes(spec.check) && !task.verification.some(result => result.checkId === spec.id && result.phase === 'preflight' && ['passed', 'failed'].includes(result.status))).map(spec => spec.check);
}

export function runSpec(root, check, files) {
  const spec = checkSpec(root, check, files);
  return { ...spec, ...localCommand(root, check, spec.files), sourceState: fingerprint(root, check, spec.files) };
}

export function saveBaseline(root, session, { check, files, reason, proof }) {
  const task = getTask(root, session); const spec = checkSpec(root, check, files);
  const result = [...task.verification].reverse().find(item => item.checkId === spec.id);
  if (!result || result.status !== 'failed' || result.sourceState !== fingerprint(root, check, spec.files)) throw new Error('Baseline limitation needs a current failed check');
  if (!reason || reason.length < 30 || !proof?.startsWith('.agents/reports/')) throw new Error('Provide evidence of unchanged unrelated baseline failure and a concrete scope explanation');
  const target = safeFile(root, proof); if (!fs.existsSync(target)) throw new Error('Baseline report is missing');
  return mutateTask(root, session, current => { current.baselineIssues = [...(current.baselineIssues || []), { checkId: spec.id, sourceState: result.sourceState, reason, proof, proofHash: sha(fs.readFileSync(target)) }]; return current; });
}
