// Bridge ACP options to the public DSH approval waterfall. No tool is registered in DSH.
import os from 'node:os';
import path from 'node:path';

const byKind = (options, kind) => {
  const matches = options.filter(option => option.kind === kind);
  return matches.length === 1 ? matches[0] : undefined;
};
const wasAllowed = option => ['allow_once', 'allow_always'].includes(option?.kind);
const wasRejected = option => ['reject_once', 'reject_always'].includes(option?.kind);

// `lead` replaces the default "agy 请求权限：" lead-in so a bubbled subagent request names its source.
export function permissionQuestion(title, detail, options, lead) {
  const repeated = new Set();
  const seen = new Set();
  for (const option of options) {
    if (seen.has(option.name)) repeated.add(option.name);
    seen.add(option.name);
  }
  // DSH answers name labels, not opaque ids; disambiguate only repeated labels.
  const labels = options.map(option => repeated.has(option.name) ? `${option.name} (${option.optionId})` : option.name);
  if (!labels.length || new Set(labels).size !== labels.length) return undefined;
  const question = {
    id: 'dsh-agy-bridge-permission', question: `${lead ?? 'agy 请求权限：'}${title}`, header: 'Google Antigravity CLI',
    detail: detail.split('\n').map(line => `    ${line}`).join('\n'),
    options: labels.map(label => ({ label })),
  };
  const labelOf = kind => labels[options.indexOf(byKind(options, kind))];
  const allow = labelOf('allow_once');
  const reject = labelOf('reject_once');
  const always = labelOf('allow_always');
  if (allow && reject && options.length === (always ? 3 : 2)) {
    question.intent = { kind: 'approval', approve: allow, reject, ...(always ? { always } : {}), subject: { name: 'agy' } };
  }
  return question;
}

export function selectedPermission(answer, question, options) {
  const chosen = answer?.answers?.find(item => item.id === question.id);
  if (!chosen || chosen.custom || chosen.selected?.length !== 1) return undefined;
  return options[question.options.findIndex(option => option.label === chosen.selected[0])];
}

export function approvalDecision(outcome, options, humanChoice) {
  if (outcome === 'allowed-once') {
    const allow = wasAllowed(humanChoice) ? humanChoice : byKind(options, 'allow_once');
    if (allow) return { outcome: 'selected', optionId: allow.optionId };
  }
  if (outcome === 'rejected' && wasRejected(humanChoice)) return { outcome: 'selected', optionId: humanChoice.optionId };
  const deny = byKind(options, 'reject_once');
  return deny ? { outcome: 'selected', optionId: deny.optionId } : { outcome: 'cancelled' };
}

// --- Subagent gateway -------------------------------------------------------
// Guardrails against accidental escapes, not an adversarial sandbox: agy runs as the same OS user, so
// a hostile tool can still walk around any string match done here. Tiers are evaluated in order 3 -> 1 -> 2.
const SENSITIVE_PATH_PATTERNS = [
  /(?:^|\/)\.ssh(?:\/|$)/i, /(?:^|\/)\.gnupg(?:\/|$)/i, /(?:^|\/)\.aws(?:\/|$)/i,
  /(?:^|\/)id_(?:rsa|ed25519|ecdsa|dsa)(?:\.ppk)?$/i, /\.(?:pem|key|p12|pfx|kdbx|ppk|jks)$/i,
  /(?:^|\/)\.env(?:\.[^/]+)?$/i, /(?:^|\/)keepass/i, /(?:^|\/)\.git-credentials$/i, /(?:^|\/)\.npmrc$/i,
  /(?:^|\/)\.pypirc$/i, /(?:^|\/)\.netrc$/i, /(?:^|\/)\.aws\/credentials$/i, /(?:^|\/)\.kube\/config$/i,
];
const SHELL_META_RE = /[;&|`$><\r\n]/;
const SEGMENT = /[\n;|]|&&/;

const splitSegments = text => String(text).split(SEGMENT).map(part => part.trim()).filter(Boolean);

const DELETE_VERBS = new Set(['rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri', 'unlink', 'mv', 'move', 'rename']);
const FILE_READ_VERBS = new Set([
  'cat', 'type', 'head', 'tail', 'ls', 'dir', 'stat', 'wc', 'file',
  'get-content', 'gc', 'get-childitem', 'gci', 'tree',
]);
const SEARCH_VERBS = new Set(['rg', 'grep', 'select-string', 'find']);
const GIT_PURE_READ_SUBCOMMANDS = new Set([
  'status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'ls-tree',
  'blame', 'shortlog', 'describe', 'merge-base', 'cat-file', 'rev-list', 'grep',
]);
const GIT_BRANCH_READ_FLAGS = new Set([
  '-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose', '--list',
  '--show-current', '--merged', '--no-merged', '--contains', '--no-contains',
]);
const NUMERIC_VALUE_FLAGS = new Set([
  '-n', '-c', '--lines', '--bytes', '-first', '-last', '-tail',
  '-totalcount', '-maxdepth', '-mindepth',
]);
const FORBIDDEN_FIND_FLAGS = new Set(['-exec', '-execdir', '-ok', '-okdir', '-delete', '-fprint', '-fprintf', '-fls']);

function expandHome(target) {
  if (typeof target !== 'string') return '';
  if (target === '~') return os.homedir();
  if (target.startsWith('~/') || target.startsWith('~\\')) return path.join(os.homedir(), target.slice(2));
  return target;
}

// `..` segments and sibling-prefix collisions are resolved before containment is decided.
function isWithinCwd(cwd, targetPath) {
  if (!cwd || typeof targetPath !== 'string' || !targetPath.trim()) return false;
  const base = path.resolve(cwd);
  const resolved = path.resolve(base, expandHome(targetPath.trim()));
  const relative = path.relative(base, resolved);
  if (relative === '') return true;
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false;
  return true;
}

function tokenizeCommand(command) {
  if (typeof command !== 'string') return [];
  const tokens = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match;
  while ((match = pattern.exec(command)) !== null) tokens.push(match[1] ?? match[2] ?? match[3]);
  return tokens;
}

function normalizeVerb(token) {
  if (!token) return '';
  return path.basename(token).toLowerCase().replace(/\.exe$/, '');
}

const commandLines = (toolCall = {}) => ['CommandLine', 'command', 'cmd', 'script']
  .map(key => toolCall.rawInput?.[key]).filter(value => typeof value === 'string' && value.trim());

// Paths a call touches: ACP locations plus path-shaped raw input values.
function toolPaths(toolCall = {}) {
  const paths = [];
  for (const location of toolCall.locations ?? []) {
    if (typeof location === 'string' && location.trim()) paths.push(location.trim());
    else if (location && typeof location.path === 'string' && location.path.trim()) paths.push(location.path.trim());
  }
  if (toolCall.rawInput && typeof toolCall.rawInput === 'object') {
    for (const [key, value] of Object.entries(toolCall.rawInput)) {
      if (/path|file|dir|target|root|cwd/i.test(key) && typeof value === 'string' && value.trim()) paths.push(value.trim());
    }
  }
  return paths;
}

function isSensitivePathOrToken(value) {
  if (typeof value !== 'string' || !value.trim()) return false;
  const cleaned = value.trim().replace(/^['"]|['"]$/g, '').replace(/\\/g, '/');
  const equals = cleaned.indexOf('=');
  const candidate = cleaned.startsWith('-') && equals > 0 ? cleaned.slice(equals + 1) : cleaned;
  return SENSITIVE_PATH_PATTERNS.some(pattern => pattern.test(candidate));
}

const isHardReset = text => /\bgit\s+reset\s+--hard\b/i.test(text);
const isEscalation = text => /(^|\s)(sudo|doas|runas)(\s|$)/i.test(text) || /-verb\s+runas/i.test(text);
const isGlobalConfig = text => /\bgit\s+config\s+(--global|--system)\b/i.test(text)
  || /\bnpm\s+config\s+set\b[^\n]*(-g|--global)/i.test(text)
  || /\breg\s+add\b[^\n]*\bhk(lm|cu)\b/i.test(text) || /\bsetx\b[^\n]*\/m\b/i.test(text);
const isDeleteCall = name => /delete|remove|unlink|trash|rmdir|clean/i.test(String(name ?? ''));

function isForcePushCommand(command) {
  const tokens = tokenizeCommand(command);
  if (tokens.length < 2 || normalizeVerb(tokens[0]) !== 'git') return false;
  const pushIndex = tokens.findIndex((token, index) => index > 0 && token === 'push');
  if (pushIndex === -1) return false;
  for (const arg of tokens.slice(pushIndex + 1)) {
    if (arg === '--force' || arg === '--force-with-lease' || arg.startsWith('--force-with-lease=')) return true;
    if (/^-[a-zA-Z]*f[a-zA-Z]*$/.test(arg)) return true;
  }
  return false;
}

function isCrossWorkspaceDeleteCommand(command, cwd) {
  const tokens = tokenizeCommand(command);
  if (tokens.length < 2 || !DELETE_VERBS.has(normalizeVerb(tokens[0]))) return false;
  for (const arg of tokens.slice(1)) {
    if (arg.startsWith('-')) {
      const equals = arg.indexOf('=');
      if (equals > 0) {
        const value = arg.slice(equals + 1);
        if (value && !isWithinCwd(cwd, value)) return true;
      }
      continue;
    }
    if (!isWithinCwd(cwd, arg)) return true;
  }
  return false;
}

function looksLikePathArg(arg) {
  if (!arg || arg.startsWith('-')) return false;
  return (
    arg.startsWith('.') || arg.startsWith('~') || arg.startsWith('/') ||
    arg.startsWith('\\') || /^[a-zA-Z]:/.test(arg) ||
    arg.includes('/') || arg.includes('\\')
  );
}

// `git branch` writes (-d/-D/-m/-M/--delete) and new-branch creation are not read-only.
function isSafeGitReadOnly(tokens, cwd) {
  let index = 1;
  while (index < tokens.length && tokens[index].startsWith('-')) {
    const flag = tokens[index];
    if (flag === '-C') {
      const dir = tokens[index + 1];
      if (!dir || !isWithinCwd(cwd, dir)) return false;
      index += 2;
      continue;
    }
    if (flag.startsWith('--git-dir') || flag.startsWith('--work-tree') || flag === '-c') return false;
    index += 1;
  }
  const subcommand = tokens[index];
  if (!subcommand) return false;
  const args = tokens.slice(index + 1);
  if (subcommand === 'branch') {
    if (args.length === 0) return true;
    return args.every(arg => GIT_BRANCH_READ_FLAGS.has(arg));
  }
  if (subcommand === 'remote') {
    return args.length === 0 || args[0] === '-v' || args[0] === '--verbose' || args[0] === 'show' || args[0] === 'get-url';
  }
  if (subcommand === 'tag') {
    return args.length === 0 || args[0] === '-l' || args[0] === '--list';
  }
  if (!GIT_PURE_READ_SUBCOMMANDS.has(subcommand)) return false;
  let afterDoubleDash = false;
  for (const arg of args) {
    if (arg === '--') { afterDoubleDash = true; continue; }
    if ((afterDoubleDash || looksLikePathArg(arg)) && !isWithinCwd(cwd, arg)) return false;
  }
  return true;
}

// Tier 1 predicate for commands: no shell metacharacters and every path argument provably inside cwd.
function isSafeReadOnlyCommand(command, cwd) {
  if (!cwd || typeof command !== 'string' || !command.trim()) return false;
  if (SHELL_META_RE.test(command)) return false;
  if (/[*?[\]{}]/.test(command)) return false;
  const tokens = tokenizeCommand(command);
  if (tokens.length === 0) return false;
  const verb = normalizeVerb(tokens[0]);
  const args = tokens.slice(1);
  if (verb === 'pwd' || verb === 'get-location' || verb === 'gl') return args.length === 0;
  if (verb === 'git') return isSafeGitReadOnly(tokens, cwd);
  if (FILE_READ_VERBS.has(verb)) {
    let expectNumeric = false;
    for (const arg of args) {
      if (expectNumeric) { expectNumeric = false; if (/^\d+$/.test(arg)) continue; }
      if (arg.startsWith('-')) {
        const lower = arg.toLowerCase();
        const equals = arg.indexOf('=');
        if (equals > 0) {
          const value = arg.slice(equals + 1);
          if (value && !/^\d+$/.test(value) && !isWithinCwd(cwd, value)) return false;
        } else if (NUMERIC_VALUE_FLAGS.has(lower)) {
          expectNumeric = true;
        }
        continue;
      }
      if (!isWithinCwd(cwd, arg)) return false;
    }
    return true;
  }
  if (verb === 'find') {
    if (args.some(arg => FORBIDDEN_FIND_FLAGS.has(arg.toLowerCase()))) return false;
    for (const arg of args) {
      if (arg.startsWith('-') || arg === '!' || arg === '(' || arg === ')') break;
      if (!isWithinCwd(cwd, arg)) return false;
    }
    return true;
  }
  if (SEARCH_VERBS.has(verb)) {
    let expectPathNext = false;
    for (const arg of args) {
      if (expectPathNext) { expectPathNext = false; if (!isWithinCwd(cwd, arg)) return false; continue; }
      if (arg.startsWith('-')) {
        const lower = arg.toLowerCase();
        const equals = arg.indexOf('=');
        if (equals > 0) {
          const key = lower.slice(0, equals);
          const value = arg.slice(equals + 1);
          if ((key === '--file' || key === '-path') && !isWithinCwd(cwd, value)) return false;
        } else if (lower === '-f' || lower === '--file' || lower === '-path') {
          expectPathNext = true;
        }
        continue;
      }
      if (looksLikePathArg(arg) && !isWithinCwd(cwd, arg)) return false;
    }
    return true;
  }
  return false;
}

// Tier 3: the reason a subagent request is refused outright and never bubbles, or undefined.
function hardDenyReason({ toolCall = {}, cwd }) {
  const structuredPaths = toolPaths(toolCall);
  for (const value of structuredPaths) {
    if (isSensitivePathOrToken(value)) return `敏感凭证路径 ${value}`;
  }
  for (const command of commandLines(toolCall)) {
    for (const segment of splitSegments(command)) {
      if (isForcePushCommand(segment)) return '危险 Git 命令（force push）';
      if (isHardReset(segment)) return '危险 Git 命令（reset --hard）';
      if (isEscalation(segment) || isGlobalConfig(segment)) return '提权或全局配置修改';
      if (isCrossWorkspaceDeleteCommand(segment, cwd)) return '跨工作区删除或覆盖';
      for (const token of tokenizeCommand(segment)) {
        if (isSensitivePathOrToken(token)) return `敏感凭证路径 ${token}`;
      }
    }
  }
  if (isDeleteCall(toolCall.name) && structuredPaths.some(value => !isWithinCwd(cwd, value))) return '跨工作区删除或覆盖';
  return undefined;
}

export function dshAttachmentsDir(env = process.env) {
  const dshHome = env?.DSH_HOME ? path.resolve(expandHome(env.DSH_HOME)) : path.join(os.homedir(), '.dsh');
  return path.join(dshHome, 'attachments');
}

// Tier 1: local, side-effect-free work that provably stays inside the session workspace (or DSH attachments for reads).
function isSafeInWorkspace({ toolCall = {}, cwd }, policy = {}) {
  const allowRead = policy.subagentAllowWorkspaceRead !== false;
  const allowWrite = policy.subagentAllowWorkspaceWrite !== false;
  const allowAttachments = policy.subagentAllowAttachmentsRead !== false;
  const root = cwd ? path.resolve(cwd) : undefined;
  const attachments = allowAttachments ? dshAttachmentsDir() : undefined;
  if (toolCall.kind === 'read') {
    if (isDeleteCall(toolCall.name)) return false;
    const paths = toolPaths(toolCall);
    if (!paths.length) return false;
    return paths.every(value =>
      (allowRead && root && isWithinCwd(root, value))
      || (attachments && isWithinCwd(attachments, value)));
  }
  if (toolCall.kind === 'edit') {
    if (!allowWrite || !root || isDeleteCall(toolCall.name)) return false;
    const paths = toolPaths(toolCall);
    return paths.length > 0 && paths.every(value => isWithinCwd(root, value));
  }
  const informational = /^(update_steps|manage_task)$/i.test(String(toolCall.name ?? ''));
  if (toolCall.kind && toolCall.kind !== 'execute') return informational;
  const commands = commandLines(toolCall);
  if (!commands.length) return informational;
  if (!allowRead) return false;
  return commands.every(command => isSafeReadOnlyCommand(command, root));
}

// Tier 2 switch: opt-in through settings or environment, off by default.
export function subagentBubbleEnabled(env = process.env, policy) {
  if (typeof policy?.subagentBubble === 'boolean') return policy.subagentBubble;
  const value = String(env?.DSH_AGY_SUBAGENT_BUBBLE ?? '').trim().toLowerCase();
  return value === '1' || value === 'true';
}

// Walk parentSession up to the first session that is not a subagent; undefined when the chain breaks.
export function resolveRootParentAgent(ctx, agent, maxDepth = 8) {
  const agents = ctx.get('agents');
  if (!agents) return undefined;
  let current = agent;
  for (let depth = 0; depth < maxDepth && current?.session?.header?.origin === 'subagent'; depth += 1) {
    const parentId = current.session.header.parentSession;
    if (!parentId) return undefined;
    current = agents.get(parentId);
  }
  return current && current.session?.header?.origin !== 'subagent' ? current : undefined;
}

export function createPermissionBridge(ctx, timeoutOrOptions = 120_000) {
  const defaultTimeoutMs = typeof timeoutOrOptions === 'number'
    ? timeoutOrOptions
    : (typeof timeoutOrOptions?.timeoutMs === 'number' ? timeoutOrOptions.timeoutMs : 120_000);
  const getSettings = typeof timeoutOrOptions === 'object' && timeoutOrOptions !== null && typeof timeoutOrOptions.getSettings === 'function'
    ? timeoutOrOptions.getSettings
    : undefined;
  const currentPolicy = () => {
    const raw = getSettings?.();
    const policy = raw?.permissions ?? raw ?? undefined;
    const timeoutMs = Number.isInteger(policy?.timeoutSec) && policy.timeoutSec > 0
      ? policy.timeoutSec * 1000
      : defaultTimeoutMs;
    return { policy, timeoutMs };
  };
  const extended = new WeakMap();
  // The request is borrowed by approval.request. Claim only the exact same
  // process-local request; all other Agent/tool approvals keep existing answerers.
  ctx.on('approval/request', async (request, next) => {
    const state = extended.get(request);
    if (!state) return next();
    const userQuestions = ctx.get('userQuestions');
    const question = permissionQuestion(state.title, state.detail, state.options);
    if (!userQuestions || !question || request.signal.aborted) return 'unavailable';
    const answer = await userQuestions.ask({ agent: request.agent, signal: request.signal, questions: [question] });
    if (request.signal.aborted) return 'cancelled';
    state.choice = selectedPermission(answer, question, state.options);
    return wasAllowed(state.choice) ? 'allowed-once' : 'rejected';
  }, { prepend: true });

  // Tier 2 asks the root parent session; every failure path returns undefined so the caller denies.
  const bubble = async (agent, request, signal, policy, timeoutMs) => {
    if (!subagentBubbleEnabled(process.env, policy)) return undefined;
    const root = resolveRootParentAgent(ctx, agent);
    const userQuestions = ctx.get('userQuestions');
    if (!root || !userQuestions) return undefined;
    // A subagent must never be able to persist a wider grant on the parent's card.
    const choices = request.options.filter(option => option.kind !== 'allow_always');
    const source = String(agent?.id ?? agent?.session?.id ?? 'unknown').slice(0, 8);
    const question = permissionQuestion(request.title, String(request.detail ?? request.title), choices,
      `[子代理 ${source}] agy 请求出沙箱执行：`);
    if (!question) return undefined;
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    let answer;
    try { answer = await userQuestions.ask({ agent: root, signal: deadline, questions: [question] }); }
    catch { return undefined; }
    if (signal.aborted) return { response: { outcome: 'cancelled' } };
    if (deadline.aborted) return undefined;
    const choice = selectedPermission(answer, question, choices);
    if (!wasAllowed(choice)) return undefined;
    return {
      response: { outcome: 'selected', optionId: choice.optionId },
      notice: `子代理 ${source} 的请求已由父会话批准：${request.title}`,
    };
  };

  return async (agent, { title, detail, options, toolName, cwd, toolCall }, signal) => {
    if (signal.aborted) return { response: { outcome: 'cancelled' } };
    const { policy, timeoutMs } = currentPolicy();
    if (agent && agent.session.header.origin === 'subagent') {
      const request = { title, detail, options, cwd, toolCall: toolCall ?? { title, name: toolName } };
      if (policy?.subagentHardDeny !== false) {
        const denied = hardDenyReason(request);
        if (denied) return {
          response: approvalDecision('unavailable', options),
          notice: `agy 请求权限：${title}。子代理硬拦截（${denied}），未冒泡审批。`,
        };
      }
      if (isSafeInWorkspace(request, policy)) {
        const once = byKind(options, 'allow_once');
        if (once) return { response: { outcome: 'selected', optionId: once.optionId }, notice: `子代理工作区内操作：已自动允许 ${title}`, auto: true };
      }
      const approved = await bubble(agent, request, signal, policy, timeoutMs);
      if (approved) return approved;
      return {
        response: approvalDecision('unavailable', options),
        notice: `agy 请求权限：${title}。子代理请求未获父会话批准（冒泡${subagentBubbleEnabled(process.env, policy) ? '失败或已拒绝' : '未启用'}），已拒绝。`,
      };
    }
    if (agent && agent.session?.header?.origin !== 'subagent') {
      const presets = ctx.get('permissionPresets');
      const approval = ctx.get('approval');
      const once = byKind(options, 'allow_once');
      const currentPreset = presets?.current(agent.session);
      if (once && currentPreset === 'danger-full-access'
        && presets.resolve('danger-full-access').approval === 'never') {
        // Native "never" means deny inside DSH's SDK; an explicit Full access
        // preset expresses the user's choice for this external bridge only.
        return { response: { outcome: 'selected', optionId: once.optionId }, notice: `全权限预设：已自动允许 ${title}`, auto: true };
      }
      if (approval) {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
        const subject = detail === title ? title : `${title} — ${detail}`;
        const req = {
          agent, toolName: `agy: ${toolName || title}`, reason: `agy 请求权限：${subject}`,
          displayReason: { en: `agy requests permission: ${subject}`, zh: `agy 请求权限：${subject}` }, signal: deadline,
        };
        // Under auto-approve (dsh-approval-gate), skip the prepended extended
        // question-card intercept so the request reaches the gate waterfall;
        // approvalDecision still maps allowed-once/rejected strictly to one-shot options.
        const hasOneShotPair = Boolean(once && byKind(options, 'reject_once'));
        const state = (currentPreset === 'auto-approve' && hasOneShotPair) || (options.length === 2 && hasOneShotPair)
          ? undefined
          : { title, detail, options };
        if (state) extended.set(req, state);
        let outcome;
        try { outcome = await approval.request(req); }
        catch { outcome = 'unavailable'; }
        finally { extended.delete(req); }
        if (signal.aborted) return { response: { outcome: 'cancelled' } };
        if (!deadline.aborted) return {
          response: approvalDecision(outcome, options, state?.choice),
          notice: outcome === 'allowed-once' && (wasAllowed(state?.choice) || once) ? undefined : `agy 请求权限：${title}。未获得批准。`,
        };
      }
    }
    return { response: approvalDecision('unavailable', options), notice: `agy 请求权限：${title}。审批不可用或已超时，未获得批准。` };
  };
}

// agy's own questions (ask_question) are shown on DSH's built-in question card.
export function createQuestionBridge(ctx) {
  return async (agent, questions, signal) => {
    const userQuestions = ctx.get('userQuestions');
    if (!userQuestions || !agent || agent.session.header.origin === 'subagent' || signal.aborted) return undefined;
    return userQuestions.ask({ agent, signal, questions });
  };
}
