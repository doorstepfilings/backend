import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

export const sha = value => crypto.createHash('sha256').update(value).digest('hex');
export const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export const json = value => `${JSON.stringify(value, null, 2)}\n`;
export const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  try { fs.writeFileSync(temporary, json(value)); fs.renameSync(temporary, file); }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
};
export const normalize = value => value.split(path.sep).join('/');

export function findRoot(start) {
  let current = path.resolve(start);
  while (true) {
    if (fs.existsSync(path.join(current, '.agents/project.json'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function project(root) {
  const config = readJson(path.join(root, '.agents/project.json'));
  if (config.product !== 'DoorstepFilings' || !['frontend', 'backend'].includes(config.kind)) throw new Error('Not a supported Filings project');
  return config;
}

export const workflow = root => readJson(path.join(root, '.agents/shared/workflow.json'));

export function route(root, tags = []) {
  const registry = workflow(root);
  const result = { tags: [], unknown: [], skills: ['filings-task-workflow'], rules: ['00-shared.md', '15-reuse-workflow.md'], roles: ['filings-coordinator'] };
  for (const tag of [...new Set(tags)]) {
    const entry = registry.tags[tag];
    if (!entry) { result.unknown.push(tag); continue; }
    result.tags.push(tag);
    for (const key of ['skills', 'rules', 'roles']) result[key].push(...entry[key]);
  }
  for (const key of ['skills', 'rules', 'roles']) result[key] = [...new Set(result[key])];
  return result;
}

// Resolve the nearest existing ancestor too: new files must not escape via junctions.
export function resolvedPath(candidate) {
  let current = path.resolve(candidate);
  const tail = [];
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) throw new Error('Cannot resolve path');
    tail.unshift(path.basename(current)); current = parent;
  }
  return path.join(fs.realpathSync(current), ...tail);
}

export function inside(root, candidate) {
  const relative = path.relative(resolvedPath(root), resolvedPath(candidate));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

export function filePolicy(root, file, { dependencyChange = false, read = false } = {}) {
  if (typeof file !== 'string' || !file || file.includes('\0') || file.includes('\n')) return { allowed: false, reason: 'Ambiguous file path' };
  let target;
  try { target = path.resolve(root, file); if (!inside(root, target)) return { allowed: false, reason: 'Path escapes this project; use an explicit authorized task in the target project' }; }
  catch { return { allowed: false, reason: 'Cannot safely resolve path' }; }
  const relative = normalize(path.relative(resolvedPath(root), resolvedPath(target)));
  const parts = relative.split('/');
  if (parts.some(part => /^\.env/i.test(part)) || /(?:^|\/)(?:credentials(?:\.[^/]+)?|id_rsa|id_ed25519)$/i.test(relative)) return { allowed: false, reason: 'Secret file access is prohibited by Filings rules' };
  if (!read && parts.some(part => ['node_modules', '.next', 'dist', 'coverage', 'generated', 'agent-state'].includes(part))) return { allowed: false, reason: 'Generated or local state path; use its owning tool' };
  if (!read && /(?:^|\/)prisma\/migrations\//.test(relative) && fs.existsSync(target)) return { allowed: false, reason: 'Existing migration requires explicit applied-history review; add a reviewed migration instead' };
  if (!read && /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(relative) && !dependencyChange) return { allowed: false, reason: 'Dependency update must be recorded as authorized in the active task' };
  return { allowed: true, relative };
}

export function extractPaths(input, toolName = '') {
  if (!input || typeof input !== 'object') return { paths: [], supported: false };
  const tool = toolName.split('__').at(-1).toLowerCase();
  const read = /^(read|read_file|view_image)$/.test(tool);
  if (/^(write|edit|write_file|edit_file|read|read_file|view_image)$/.test(tool)) {
    const file = input.file_path ?? input.path;
    return { paths: typeof file === 'string' ? [file] : [], supported: typeof file === 'string', read, ambiguous: !read && typeof file !== 'string' };
  }
  if (tool === 'apply_patch') {
    const patch = input.command ?? input.patch ?? input.input;
    if (typeof patch !== 'string') return { paths: [], supported: false, ambiguous: true };
    const paths = [...patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)\r?$/gm)].map(match => match[1].trimEnd());
    return { paths, supported: paths.length > 0, ambiguous: paths.length === 0 };
  }
  return { paths: [], supported: false };
}

export function gitPaths(root) {
  const outputs = [
    spawnSync('git', ['diff', '--name-only', '-z', 'HEAD'], { cwd: root, encoding: 'utf8', shell: false }),
    spawnSync('git', ['ls-files', '--others', '--exclude-standard', '-z'], { cwd: root, encoding: 'utf8', shell: false }),
  ];
  if (outputs.some(item => item.status !== 0)) return null;
  return [...new Set(outputs.flatMap(item => item.stdout.split('\0').filter(Boolean)))].sort();
}

function directories(root, relative) {
  const folder = path.join(root, relative);
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory() && !entry.isSymbolicLink()).map(entry => entry.name).sort();
}

export function inventory(root) {
  const config = project(root);
  const pkg = readJson(path.join(root, 'package.json'));
  const commands = Object.fromEntries(Object.entries(pkg.scripts ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  const result = { product: config.product, kind: config.kind, commands, dependencies: { ...pkg.dependencies, ...pkg.devDependencies } };
  result.areas = config.kind === 'frontend' ? directories(root, 'app') : directories(root, 'src/modules');
  if (config.kind === 'backend' && fs.existsSync(path.join(root, 'prisma/schema.prisma'))) {
    result.models = [...fs.readFileSync(path.join(root, 'prisma/schema.prisma'), 'utf8').matchAll(/^model\s+(\w+)\s*\{/gm)].map(match => match[1]);
  }
  return result;
}

export function sourceState(root) {
  // Hash code/config, never arbitrary private uploads, prompts, env files or Git diff contents.
  const roots = ['app', 'components', 'lib', 'src', 'store', 'types', 'tests', 'scripts/agents', '.agents/shared'];
  const files = ['package.json', 'tsconfig.json', 'eslint.config.mjs', 'prisma/schema.prisma'];
  const scan = relative => {
    if (!fs.existsSync(path.join(root, relative))) return;
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      if (entry.isSymbolicLink() || entry.name.startsWith('.') || ['node_modules', 'generated', 'uploads', 'storage'].includes(entry.name)) continue;
      const file = `${relative}/${entry.name}`;
      if (entry.isDirectory()) scan(file);
      else if (/\.(?:[cm]?[jt]sx?|css|prisma|md|json)$/.test(file)) files.push(file);
    }
  };
  for (const relative of roots) scan(relative);
  return sha(files.sort().map(relative => {
    const file = path.join(root, relative);
    if (!fs.existsSync(file)) return `${relative}:missing`;
    if (!inside(root, file)) throw new Error('Source fingerprint path escapes project');
    return `${relative}:${sha(fs.readFileSync(file))}`;
  }).join('\n'));
}

export function taskPath(root, session = process.env.CODEX_THREAD_ID || 'manual') {
  const target = path.join(root, '.agents/local/tasks', `${sha(session).slice(0, 24)}.json`);
  if (!inside(root, target)) throw new Error('Task state escapes this project');
  return target;
}
export function getTask(root, session) {
  const file = taskPath(root, session);
  return fs.existsSync(file) ? readJson(file) : null;
}
export function mutateTask(root, session, update) {
  const file = taskPath(root, session); const lock = `${file}.lock`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let descriptor;
  try {
    descriptor = fs.openSync(lock, 'wx');
    const previous = fs.existsSync(file) ? readJson(file) : null;
    const next = update(previous);
    next.revision = (previous?.revision || 0) + 1;
    writeJson(file, next); return next;
  } finally { if (descriptor !== undefined) { fs.closeSync(descriptor); fs.unlinkSync(lock); } }
}
export function startTask(root, { session, tags = [], criteria = [], fresh = false, dependencyChange = false, withSibling = false } = {}) {
  return mutateTask(root, session, previous => {
  const active = !fresh && previous?.status === 'active';
  const task = active ? previous : { id: crypto.randomUUID(), status: 'active', tags: [], criteria: [], baselinePaths: gitPaths(root), inventoryHash: sha(json(inventory(root))), verification: [], startedAt: new Date().toISOString() };
  task.tags = [...new Set([...task.tags, ...tags])];
  task.criteria = [...new Set([...task.criteria, ...criteria])];
  task.dependencyChange = Boolean(task.dependencyChange || dependencyChange);
  task.withSibling = Boolean(task.withSibling || withSibling);
  task.updatedAt = new Date().toISOString();
  return task;
  });
}

function walk(folder, prefix = '') {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    if (entry.isSymbolicLink()) throw new Error('Symlinks are not allowed in managed guidance');
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walk(path.join(folder, entry.name), relative) : [relative];
  });
}

export function agentToml(role, global = false) {
  const scope = global ? 'Use only for DoorstepFilings checkouts identified by .agents/project.json product DoorstepFilings; otherwise decline this role and follow that project guidance. ' : '';
  return `# Generated from .agents/shared/workflow.json; do not edit this copy.\nname = ${JSON.stringify(role.name)}\ndescription = ${JSON.stringify(role.description)}\ndeveloper_instructions = ${JSON.stringify(`${scope}Read the current checkout AGENTS.md and relevant project skill. ${role.instructions} Workflow v2: inspect source and consumers before edits, record reuse decisions, run applicable preflight checks, satisfy the task-specific required-check matrix, fix introduced failures, then maintain verified guidance and synchronize. Use current authoritative research and browser/design tools when relevant. Plan/review mode preserves its boundaries; scope-specific failures cannot be hidden by other passing checks. Inherit user permissions and model settings. Do not spawn agents unless authorized.`)}\n`;
}

export function expectedFiles(root) {
  const output = new Map();
  for (const file of walk(path.join(root, '.agents/shared/rules'))) {
    output.set(`.agents/rules/${file}`, `<!-- Generated from backend .agents/shared/rules/${file}; do not edit this copy. -->\n${fs.readFileSync(path.join(root, '.agents/shared/rules', file), 'utf8')}`);
  }
  for (const file of walk(path.join(root, '.agents/shared/skills'))) {
    output.set(`.agents/skills/${file}`, fs.readFileSync(path.join(root, '.agents/shared/skills', file), 'utf8'));
  }
  for (const role of workflow(root).roles) output.set(`.codex/agents/${role.name}.toml`, agentToml(role));
  // Fixed command text contains no event-supplied interpolation. Node locates the project from cwd.
  const launcher = 'node -e "const f=require(\'node:fs\'),p=require(\'node:path\');let d=process.cwd();while(!f.existsSync(p.join(d,\'.agents/project.json\'))){const n=p.dirname(d);if(n===d)throw Error(\'Filings project not found\');d=n;}import(require(\'node:url\').pathToFileURL(p.join(d,\'scripts/agents/hook.mjs\')).href);"';
  const hooks = {};
  for (const event of ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']) {
    hooks[event] = [{ hooks: [{ type: 'command', command: launcher, timeout: 8, additionalContextLimit: 1200, statusMessage: `Filings ${event} guidance` }] }];
  }
  output.set('.codex/hooks.json', json({ description: 'Filings project guidance; review and trust through /hooks. No credentials, network calls or automatic tests.', hooks }));
  return output;
}

export function sync(root, { check = false } = {}) {
  const manifestFile = path.join(root, '.agents/generated.json');
  const previous = fs.existsSync(manifestFile) ? readJson(manifestFile) : { files: {} };
  const expected = expectedFiles(root);
  const changes = [];
  for (const [relative, content] of expected) {
    const target = path.join(root, relative);
    if (!inside(root, target)) throw new Error('Managed path escapes project');
    const actual = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
    if (actual === content) continue;
    if (!check && actual !== null && previous.files[relative] !== sha(actual)) throw new Error(`Sync conflict: ${relative}. Review destination edits; no overwrite performed.`);
    changes.push(relative);
  }
  for (const relative of Object.keys(previous.files)) {
    if (!expected.has(relative)) throw new Error(`Obsolete generated file requires explicit review: ${relative}`);
  }
  const inventoryFile = path.join(root, '.agents/context/INVENTORY.json');
  const currentInventory = json(inventory(root));
  if (check) {
    if (!fs.existsSync(inventoryFile) || fs.readFileSync(inventoryFile, 'utf8') !== currentInventory) changes.push('.agents/context/INVENTORY.json');
    if (!fs.existsSync(manifestFile)) changes.push('.agents/generated.json');
    return changes;
  }
  for (const relative of changes) { const target = path.join(root, relative); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, expected.get(relative)); }
  const next = { version: workflow(root).version, files: Object.fromEntries([...expected].map(([file, content]) => [file, sha(content)])) };
  if (!fs.existsSync(manifestFile) || fs.readFileSync(manifestFile, 'utf8') !== json(next)) writeJson(manifestFile, next);
  if (!fs.existsSync(inventoryFile) || fs.readFileSync(inventoryFile, 'utf8') !== currentInventory) fs.writeFileSync(inventoryFile, currentInventory);
  return changes;
}

export function checkGuidance(root) {
  project(root);
  const issues = sync(root, { check: true }).map(file => `Generated drift: ${file}`);
  const registry = workflow(root);
  for (const file of ['AGENTS.md', '.agents/context/PROJECT_OVERVIEW.md', '.agents/context/ARCHITECTURE.md', '.agents/context/WORKFLOW.md']) if (!fs.existsSync(path.join(root, file))) issues.push(`Missing ${file}`);
  for (const [tag, selection] of Object.entries(registry.tags)) {
    for (const skill of selection.skills) if (!registry.skills.includes(skill)) issues.push(`Unknown skill in ${tag}: ${skill}`);
    for (const role of selection.roles) if (!registry.roles.some(item => item.name === role)) issues.push(`Unknown role in ${tag}: ${role}`);
    for (const rule of selection.rules) if (!fs.existsSync(path.join(root, '.agents/rules', rule))) issues.push(`Missing rule in ${tag}: ${rule}`);
  }
  for (const skill of registry.skills) {
    const file = path.join(root, '.agents/skills', skill, 'SKILL.md');
    if (!fs.existsSync(file)) { issues.push(`Missing skill ${skill}`); continue; }
    const body = fs.readFileSync(file, 'utf8');
    if (!body.startsWith(`---\nname: ${skill}\ndescription: `)) issues.push(`Invalid skill metadata: ${skill}`);
  }
  const snapshot = path.join(root, '.agents/context/INVENTORY.json');
  if (!fs.existsSync(snapshot) || fs.readFileSync(snapshot, 'utf8') !== json(inventory(root))) issues.push('Project inventory drift: run agents:sync and review architecture facts');
  const generated = path.join(root, '.agents/generated.json');
  if (!fs.existsSync(generated)) issues.push('Missing generated ownership manifest');
  else for (const [file, content] of expectedFiles(root)) if (readJson(generated).files[file] !== sha(content)) issues.push(`Ownership manifest drift: ${file}`);
  const transferred = path.join(root, '.agents/transferred.json');
  if (project(root).kind === 'frontend' && fs.existsSync(transferred)) {
    for (const [file, hash] of Object.entries(readJson(transferred).files)) {
      const target = path.join(root, file);
      if (!inside(root, target)) { issues.push('Invalid transferred ownership path'); continue; }
      if (!fs.existsSync(target) || sha(fs.readFileSync(target)) !== hash) issues.push(`Shared snapshot/tool drift: ${file}`);
    }
    const upstream = project(root).sharedSource;
    if (upstream && fs.existsSync(path.resolve(root, upstream, 'workflow.json'))) {
      const sourceRoot = path.resolve(root, upstream, '../..');
      if (project(sourceRoot).kind !== 'backend') issues.push('Invalid canonical guidance source');
      else for (const [file, hash] of Object.entries(readJson(transferred).files)) {
        if (!/^(?:\.agents\/shared\/|scripts\/agents\/|\.agents\/CHATGPT_PROJECT_INSTRUCTIONS\.md$)/.test(file)) { issues.push('Invalid upstream source path'); continue; }
        const source = path.join(sourceRoot, file);
        if (!inside(sourceRoot, source) || !fs.existsSync(source) || sha(fs.readFileSync(source)) !== hash) issues.push(`Canonical update pending: ${file}`);
      }
    }
  }
  return issues;
}

export function localCommand(root, name, files = []) {
  const kind = project(root).kind;
  const executable = process.execPath;
  if (name === 'guidance') return { executable, args: [path.join(root, 'scripts/agents/cli.mjs'), 'check'] };
  if (name === 'agent-tests') return { executable, args: ['--test', ...fs.readdirSync(path.join(root, 'scripts/agents')).filter(file => file.endsWith('.test.mjs')).sort().map(file => path.join(root, 'scripts/agents', file))] };
  if (name === 'agent-lint') return { executable, args: [path.join(root, 'node_modules/eslint/bin/eslint.js'), '--config', path.join(root, 'scripts/agents/eslint.config.mjs'), path.join(root, 'scripts/agents'), '--no-fix'] };
  if (name === 'typecheck') return { executable, args: [...(kind === 'backend' ? ['--no-webstorage'] : []), path.join(root, 'node_modules/typescript/bin/tsc'), '--noEmit'] };
  if (name === 'tests') {
    if (kind === 'backend') return { executable, args: ['--no-webstorage', path.join(root, 'node_modules/jest/bin/jest.js'), '--runInBand', '--detectOpenHandles'] };
    const tests = fs.readdirSync(path.join(root, 'tests')).filter(file => file.endsWith('.test.mjs')).map(file => path.join(root, 'tests', file));
    return { executable, args: ['--test', ...tests] };
  }
  if (name === 'lint') {
    if (!files.length) throw new Error('Lint requires explicit --files; whole-repo auto-fix is never a check');
    for (const file of files) if (!filePolicy(root, file, { read: true }).allowed || !/\.(?:[cm]?[jt]sx?)$/.test(file)) throw new Error('Unsupported lint path');
    return { executable, args: [path.join(root, 'node_modules/eslint/bin/eslint.js'), '--no-fix', '--', ...files.map(file => path.resolve(root, file))] };
  }
  throw new Error(`Unsupported check ${name}; use typecheck, tests, lint, guidance, agent-tests or agent-lint. Run builds/browser/Prisma checks explicitly when relevant`);
}
