import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const encode = value => `${JSON.stringify(value, null, 2)}\n`;
const roleNames = ['coordinator', 'frontend', 'backend', 'design-reviewer', 'qa', 'security-reviewer', 'guidance-maintainer'];
export const genericSkill = `---
name: project-task-workflow
description: Inspect a coding project's own standards, reuse existing code, verify accepted behavior and maintain scoped guidance.
---

For repository-backed coding work, read applicable AGENTS.md and local profile/context first. Existing product guidance takes precedence over generic defaults. DoorstepFilings uses its installed filings-task-workflow; do not apply Filings architecture to other projects.

1. Inspect actual manifests, relevant source/consumers, current changes and available checks. New project discovery is read-only; use scripts/onboard.mjs --root <path> for a concrete preview. Install only when onboarding is authorized, using --apply --expected <preview fingerprint>.
2. Record acceptance criteria and inspect existing components/hooks/services before creating alternatives. Reuse or extend suitable code. Justify genuinely new responsibilities; filenames alone do not prove duplication.
3. Select relevant engineering, design/accessibility, QA/security and maintenance responsibilities. Do not spawn agents without authorization or load every available skill.
4. For current/uncertain external facts use authoritative documentation/web search; keep local reuse searches local. Never send secrets/private source or customer data to search. Use available browser/design/testing tools when relevant; do not invent plugin connections.
5. Implement the accepted scope through the real architecture. UI tasks cover theme, responsive/keyboard interactions and loading/error states. Respect existing package manager, API/form/validation conventions.
6. Select required checks by risk, run actual checks, diagnose/fix introduced failures, and rerun affected checks. Do not replace failed checks with weaker ones. Missing tools or browser access remain unverified. No claim of zero possible bugs.
7. After verification update affected local architecture/reuse/skill references. Factual upkeep is part of approved work; permission/security/global policy changes require review. Do not create a new skill for every feature or overwrite conflicting local instructions.
8. Report resulting behavior, reused elements, actual checks and remaining limits. Plan/review-only tasks do not authorize code edits. Local files do not configure ChatGPT web account settings.
`;

function safe(root, relative) {
  const file = path.resolve(root, relative);
  const rel = path.relative(root, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('Onboarding path escapes root');
  let current = file;
  while (current !== root) {
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error('Onboarding refuses symlink/junction destinations');
    current = path.dirname(current);
  }
  return file;
}

export function previewProject(inputRoot) {
  const root = fs.realpathSync(path.resolve(inputRoot));
  if (!fs.statSync(root).isDirectory()) throw new Error('Choose a project directory');
  const pkgFile = safe(root, 'package.json');
  const pkg = fs.existsSync(pkgFile) ? JSON.parse(fs.readFileSync(pkgFile, 'utf8')) : {};
  const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };
  const packageManager = fs.existsSync(safe(root, 'pnpm-lock.yaml')) ? 'pnpm' : fs.existsSync(safe(root, 'yarn.lock')) ? 'yarn' : fs.existsSync(safe(root, 'bun.lock')) || fs.existsSync(safe(root, 'bun.lockb')) ? 'bun' : pkg.packageManager?.split('@')[0] || 'npm';
  const frameworks = ['next', 'react', '@nestjs/core', 'vue', 'svelte', 'express'].filter(name => dependencies[name]);
  const markers = ['pyproject.toml', 'go.mod', 'Cargo.toml', 'composer.json'].filter(name => fs.existsSync(safe(root, name)));
  const native = safe(root, '.agents/project.json');
  const existingProduct = fs.existsSync(native) ? JSON.parse(fs.readFileSync(native, 'utf8')).product : null;
  const profile = { schemaVersion: 2, templateVersion: 2, id: digest(root).slice(0, 24), name: pkg.name || path.basename(root), packageManager, frameworks, languageMarkers: markers, commands: pkg.scripts || {}, sourceRoots: ['app', 'src', 'components', 'lib', 'tests'].filter(folder => fs.existsSync(safe(root, folder))), conventions: 'Inspect definitions and consumers; AGENTS.md and existing local standards remain authoritative.', existingProduct };
  const begin = '<!-- BEGIN:project-task-workflow -->'; const end = '<!-- END:project-task-workflow -->';
  const block = `${begin}\n## Reuse-first task workflow\n\nAt coding-task start read this repository's own standards and .agents/workflow-profile.json, then .agents/skills/project-task-workflow/SKILL.md. Inspect relevant existing code and consumers, record reuse/extend/create decisions, select required checks, implement and fix introduced defects, verify, then update affected architecture/skill references. Preserve existing framework, API, forms and package-manager conventions. Follow-ups resume the task. Do not auto-spawn agents, connect accounts, trust hooks or change permissions. Plan/review requests stay in their requested mode.\n${end}`;
  const files = { '.agents/workflow-profile.json': encode(profile), '.agents/skills/project-task-workflow/SKILL.md': genericSkill, '.agents/skills/project-task-workflow/scripts/onboard.mjs': fs.readFileSync(fileURLToPath(import.meta.url), 'utf8') };
  for (const role of roleNames) files[`.codex/agents/project-${role}.toml`] = `name = ${JSON.stringify(`project-${role}`)}\ndescription = ${JSON.stringify(`Project-scoped ${role} responsibility using this repository's conventions.`)}\ndeveloper_instructions = ${JSON.stringify(`Read this checkout AGENTS.md and .agents/workflow-profile.json. Use local project-task-workflow skill. Fulfil the ${role} responsibility within accepted scope. Design tasks require accessible responsive interactions; QA records actual checks; security reviewers prove access boundaries; maintainers update verified local facts. Reviewers remain read-only unless assigned edits. Reuse existing code and inspect consumers. Inherit permissions/model settings. No unrequested delegation, global policy changes, external writes or hook trust.`)}\n`;
  const agentsFile = safe(root, 'AGENTS.md');
  const agents = fs.existsSync(agentsFile) ? fs.readFileSync(agentsFile, 'utf8') : '';
  const payload = { root, profile, begin, end, block, files, existingAgentsHash: digest(agents) };
  return { ...payload, fingerprint: digest(encode(payload)) };
}

export function applyOnboarding(inputRoot, expected) {
  const preview = previewProject(inputRoot);
  if (!expected || expected !== preview.fingerprint) throw new Error('Project changed or preview fingerprint missing; review a fresh preview');
  if (preview.profile.existingProduct === 'DoorstepFilings') throw new Error('Filings already has a specialized adapter; use agents:preflight and maintain instead');
  const root = preview.root;
  const manifestFile = safe(root, '.agents/workflow-onboarding.json');
  const prior = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : { files: {} };
  for (const [relative, text] of Object.entries(preview.files)) {
    const file = safe(root, relative);
    if (fs.existsSync(file)) {
      const actual = fs.readFileSync(file, 'utf8');
      if (actual !== text && prior.files[relative] !== digest(actual)) throw new Error(`Onboarding conflict: ${relative}`);
    }
  }
  const agentsFile = safe(root, 'AGENTS.md');
  const agents = fs.existsSync(agentsFile) ? fs.readFileSync(agentsFile, 'utf8') : '';
  const start = agents.indexOf(preview.begin); const finish = agents.indexOf(preview.end);
  if ((start < 0) !== (finish < 0) || start >= 0 && finish < start) throw new Error('Malformed existing workflow block');
  const previousBlock = start < 0 ? null : agents.slice(start, finish + preview.end.length);
  if (previousBlock && previousBlock !== preview.block && prior.block !== digest(previousBlock)) throw new Error('Local workflow block changed; review before replacing');
  const nextAgents = previousBlock ? agents.replace(previousBlock, preview.block) : `${agents}${agents.endsWith('\n') || !agents ? '' : '\n'}\n${preview.block}\n`;
  function atomic(relative, text) {
    const file = safe(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${crypto.randomUUID()}.tmp`;
    try { fs.writeFileSync(temporary, text); fs.renameSync(temporary, file); }
    finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
  }
  for (const [file, text] of Object.entries(preview.files)) atomic(file, text);
  atomic('AGENTS.md', nextAgents);
  atomic('.agents/workflow-onboarding.json', encode({ version: 2, files: Object.fromEntries(Object.entries(preview.files).map(([file, text]) => [file, digest(text)])), block: digest(preview.block) }));
  return { installed: Object.keys(preview.files), preservedExistingInstructions: true, hooksInstalled: false };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    const args = process.argv.slice(2); const option = name => args[args.indexOf(name) + 1];
    if (!args.includes('--root')) throw new Error('Specify --root <project directory>; preview is read-only');
    const root = option('--root');
    const result = args.includes('--apply') ? applyOnboarding(root, args.includes('--expected') ? option('--expected') : null) : previewProject(root);
    console.log(encode(result));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
