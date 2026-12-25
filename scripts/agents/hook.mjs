import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { findRoot, project, route, getTask, startTask, extractPaths, filePolicy, checkGuidance } from './core.mjs';
import { completionIssues, missingStaticBaseline } from './lifecycle.mjs';

export function handleHook(input) {
  if (!input || typeof input !== 'object' || typeof input.cwd !== 'string' || typeof input.hook_event_name !== 'string') return { systemMessage: 'Filings hook input is unsupported; no check was verified.' };
  const root = findRoot(input.cwd);
  if (!root) return {};
  project(root);
  const event = input.hook_event_name;
  const session = input.session_id || 'manual';
  const context = text => ({ hookSpecificOutput: { hookEventName: event, additionalContext: text.slice(0, 4000) } });
  if (event === 'SessionStart') return context('DoorstepFilings workflow v2: read AGENTS.md, project overview and architecture, then relevant skills. Start/preflight before edits, inspect existing source and consumers, record reuse and required checks. Research current external facts with authoritative sources and use actual browser evidence for UI. Implement, test/fix, maintain and sync verified guidance, then complete through the CLI. Follow-ups resume the task. Hooks do not grant permissions or authorize delegation.');
  if (event === 'UserPromptSubmit') {
    // Only classify ephemeral prompt text. Never store or echo it.
    const prompt = typeof input.prompt === 'string' ? input.prompt.slice(0, 20000).toLowerCase() : '';
    const tags = [...prompt.matchAll(/\[(ui|frontend|backend|api|auth|uploads|data|tax|imports|payments|bug|qa|review|docs|agent-rules)\]/g)].map(match => match[1]);
    for (const [pattern, tag] of [[/\b(ui|layout|design|accordion|skeleton)\b/, 'ui'], [/\b(bug|broken|error|failing)\b/, 'bug'], [/\b(api|endpoint|dto)\b/, 'api'], [/\b(test|testing|qa)\b/, 'qa'], [/\b(skill|rules|hook|agent)\b/, 'agent-rules']]) if (pattern.test(prompt)) tags.push(tag);
    let task = getTask(root, session);
    if (task?.status === 'active' || tags.length) task = startTask(root, { session, tags });
    const selected = route(root, task?.tags ?? tags);
    return context(`Task routing (advisory, verify intent): ${JSON.stringify(selected)}. Read selected local skill files. Resume the existing task unless the user explicitly starts another. Record non-sensitive acceptance criteria with agents:task:start; never save raw prompts. Generated rules/skills originate in backend .agents/shared/.`);
  }
  if (event === 'PreToolUse') {
    const extracted = extractPaths(input.tool_input, input.tool_name ?? '');
    const deny = reason => ({ hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny', permissionDecisionReason: reason } });
    if (extracted.ambiguous || (!extracted.supported && /^(?:Write|Edit|write_file|edit_file|apply_patch)$/.test(input.tool_name ?? ''))) return deny('Cannot safely identify file mutation paths. Use a supported structured edit payload.');
    if (!extracted.supported) return {}; // Arbitrary shell/MCP coverage is explicitly not guaranteed.
    const task = getTask(root, session);
    if (!extracted.read && task?.status === 'active' && missingStaticBaseline(task).length) return deny('Run agents:preflight --static with the task lint file scope before editing. Failed baseline checks may be fixed; unavailable checks remain unverified.');
    for (const file of extracted.paths) {
      const settings = { dependencyChange: Boolean(task?.dependencyChange), read: extracted.read };
      let result = filePolicy(root, file, settings);
      if (!result.allowed && task?.withSibling && project(root).sibling) {
        const sibling = path.resolve(root, project(root).sibling);
        // Explicit task scope can include the verified Filings peer, never arbitrary projects.
        try {
          if (project(sibling).kind !== project(root).kind) result = filePolicy(sibling, path.resolve(root, file), settings);
        } catch { /* Keep original denial if peer identity is unavailable. */ }
      }
      if (!result.allowed) return deny(result.reason);
    }
    return {}; // Never auto-approve permission requests.
  }
  if (event === 'PostToolUse') {
    const extracted = extractPaths(input.tool_input, input.tool_name ?? '');
    if (!extracted.supported || extracted.read) return {};
    return context('After this edit, batch relevant checks; do not run whole-repo auto-fix or full tests on each write. For new routes/modules/contracts, update verified architecture facts and run agents:check. Keep existing unrelated changes.');
  }
  if (event === 'Stop') {
    if (input.stop_hook_active) return {};
    const issues = checkGuidance(root);
    const task = getTask(root, session);
    const warnings = [...issues];
    if (task?.status === 'active' && task.requiredChecks) warnings.push(...completionIssues(root, task).slice(0, 4));
    if (task?.status === 'active' && !task.criteria.length) warnings.push('Active task has no recorded acceptance criteria; confirm them from the request.');
    if (task?.status === 'active' && !task.verification.length) warnings.push('No recorded verification for active task; report checks actually run or mark unverified.');
    return warnings.length ? { systemMessage: `Filings completion reminder: ${warnings.slice(0, 6).join(' ')} No automatic continuation or success claim.` } : {};
  }
  return { systemMessage: 'Filings hook event is unsupported; no check was verified.' };
}

// Imported by the fixed launcher as well as executable directly. Tests import without consuming stdin.
if (!process.env.FILINGS_HOOK_TEST && (process.argv[1] === undefined || pathToFileURL(process.argv[1]).href === import.meta.url)) {
  let input;
  try {
    const raw = fs.readFileSync(0, 'utf8');
    if (Buffer.byteLength(raw) > 1024 * 1024) throw new Error('Payload too large');
    input = JSON.parse(raw);
    process.stdout.write(`${JSON.stringify(handleHook(input))}\n`);
  } catch {
    if (input?.hook_event_name === 'PreToolUse') process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Filings path check failed; operation was not verified.' } })}\n`);
    else process.stdout.write(`${JSON.stringify({ systemMessage: 'Filings hook failed or input was invalid; no check was verified.' })}\n`);
  }
}
