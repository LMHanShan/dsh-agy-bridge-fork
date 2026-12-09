// Pure model/usage parsing and the incremental cursor kept for each DSH session.
export const MODES = ['default', 'accept-edits', 'auto', 'plan'];
export const PROVIDER_NAME = 'Google Antigravity CLI';
export const CONTEXT_WINDOW = 1_048_576;

const EFFORT_NAMES = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh' };
const EFFORT_ORDER = Object.keys(EFFORT_NAMES);
const MODEL_EFFORT = /-(low|medium|high|xhigh)$/;
// Gemini and Claude read images; GPT-OSS is text-only.
export const modelModalities = id => /^(gemini|claude)/.test(id) ? ['text', 'image'] : ['text'];

export function parseModels(tsv) {
  const families = new Map();
  for (const line of tsv.trim().split(/\r?\n/)) {
    const [slug, display, extra] = line.split('\t');
    if (!/^[a-z0-9][a-z0-9.-]*$/.test(slug) || !display || extra !== undefined) throw new Error('Unexpected `agy models` TSV');
    const effort = slug.match(MODEL_EFFORT)?.[1] ?? '';
    const id = slug.replace(MODEL_EFFORT, '');
    const name = effort ? display.replace(/\s*\((?:low|medium|high|xhigh)\)$/i, '') : display;
    const family = families.get(id) ?? { id, name, slugs: {} };
    family.slugs[effort] = slug;
    families.set(id, family);
  }
  return [...families.values()].map(family => {
    const levels = EFFORT_ORDER.filter(id => family.slugs[id]);
    // 默认思考档位取「中」（medium）；模型没有 medium 时回退到最高的常规档（排除 xhigh），再回退到首档。
    const defaultEffort = levels.includes('medium') ? 'medium' : levels.findLast(id => id !== 'xhigh') ?? levels[0];
    return { ...family, levels, defaultEffort };
  });
}

export function visibleModels(families, hiddenModels) {
  const hidden = new Set(hiddenModels);
  const visible = families.filter(model => !hidden.has(model.id));
  // A newer CLI can remove the last visible family. Keep a usable picker in that case.
  return visible.length ? visible : families;
}

export function validateHiddenModels(families, hiddenModels) {
  const ids = new Set(families.map(model => model.id));
  if (hiddenModels.some(id => !ids.has(id))) throw new Error('模型清单变了，请刷新后再保存。');
  if (new Set(hiddenModels).size >= ids.size) throw new Error('至少保留一个可见模型。');
}

export function modelRoute(families, id) {
  const family = families.find(model => model.id === id || Object.values(model.slugs).includes(id));
  if (!family) throw Object.assign(new Error(`agy 当前没有模型 ${id}；请刷新目录并重新选择。`), { code: 'UNKNOWN_MODEL' });
  const legacyEffort = family.levels.find(effort => family.slugs[effort] === id);
  const fallback = legacyEffort ?? family.defaultEffort;
  return {
    info(provider) {
      const reasoning = family.levels.length > 1 ? {
        efforts: family.levels.map(id => ({ id, name: EFFORT_NAMES[id] })), defaultEffort: fallback,
      } : undefined;
      return { provider, id, name: `agy-${family.name}`, inputModalities: modelModalities(family.id), context: { contextWindow: CONTEXT_WINDOW }, ...(reasoning ? { reasoning } : {}) };
    },
    slug(effort) {
      if (effort !== undefined && (family.levels.length < 2 || !family.levels.includes(effort))) {
        const available = family.levels.join(' / ');
        throw Object.assign(new Error(`agy 模型 ${id} 不支持思考档位 ${effort}。${available ? `实际档位：${available}。` : '此模型没有可选档位。'}`),
          { code: 'UNSUPPORTED_REASONING_EFFORT' });
      }
      return family.slugs[effort ?? fallback ?? ''];
    },
  };
}

export function parseQuota(tsv) {
  const groups = { 'Gemini Models': 'gemini', 'Claude and GPT models': 'claudeGpt' };
  const periods = { 'Five Hour Limit Remaining': 'fiveHours', 'Weekly Limit Remaining': 'week' };
  const seen = new Set();
  const rows = tsv.trim().split(/\r?\n/).map(line => {
    const [name, metric, percent, resetAt, extra] = line.split('\t');
    const group = groups[name], period = periods[metric];
    const remaining = Number(percent?.slice(0, -1));
    const resetValue = resetAt || null;
    if (!Object.hasOwn(groups, name) || !Object.hasOwn(periods, metric) || !/^\d+(?:\.\d+)?%$/.test(percent)
      || remaining < 0 || remaining > 100 || (resetValue !== null && !Number.isFinite(Date.parse(resetValue))) || extra !== undefined) {
      throw new Error('Unexpected `agy usage` TSV');
    }
    const key = `${group}/${period}`;
    if (seen.has(key)) throw new Error(`Duplicate agy quota row: ${key}`);
    seen.add(key);
    return { group, period, remaining, resetAt: resetValue };
  });
  if (rows.length !== 4) throw new Error('Expected four agy quota rows');
  return rows;
}

export function parseQuotaJson(raw) {
  let payload;
  try { payload = JSON.parse(raw); }
  catch { throw Object.assign(new Error('Unexpected `agy usage --json` output'), { code: 'INVALID_JSON' }); }
  if (payload?.status !== 'SUCCESS' || payload?.command?.name !== 'usage' || !Array.isArray(payload?.command?.data?.groups)) {
    throw new Error(`Unexpected \`agy usage --json\` output (status: ${payload?.status ?? 'unknown'})`);
  }
  const bucketMap = {
    'gemini-5h': ['gemini', 'fiveHours'],
    'gemini-weekly': ['gemini', 'week'],
    '3p-5h': ['claudeGpt', 'fiveHours'],
    '3p-weekly': ['claudeGpt', 'week'],
  };
  const seen = new Set();
  const rows = [];
  for (const groupEntry of payload.command.data.groups) {
    if (!Array.isArray(groupEntry?.buckets)) throw new Error('Unexpected `agy usage --json` output');
    for (const bucket of groupEntry.buckets) {
      if (!bucket || !Object.hasOwn(bucketMap, bucket.id)) {
        throw new Error(`Unexpected \`agy usage --json\` bucket: ${bucket?.id}`);
      }
      const [group, period] = bucketMap[bucket.id];
      const fraction = bucket.remaining_fraction;
      const resetValue = bucket.reset_time || null;
      if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1
        || (resetValue !== null && (typeof resetValue !== 'string' || !Number.isFinite(Date.parse(resetValue))))) {
        throw new Error('Unexpected `agy usage --json` output');
      }
      const key = `${group}/${period}`;
      if (seen.has(key)) throw new Error(`Duplicate agy quota row: ${key}`);
      seen.add(key);
      // 依据：实机 6 次同 payload 采样 24/24 与内嵌 response TSV 吻合（floor/ceil 均为 16/24）。
      rows.push({ group, period, remaining: Math.round(fraction * 100), resetAt: resetValue });
    }
  }
  if (rows.length !== 4) throw new Error('Expected four agy quota rows');
  return rows;
}

export function failureOf(error) {
  const message = error?.message || String(error);
  const detail = `${message} ${JSON.stringify(error?.data ?? '')}`;
  if (error?.rpcCode === -32000 && /auth/i.test(detail) || /\bauth(?:entication)?[ _-]required\b|unauthenticated|not (?:logged|signed) in|login required|\b401\b/i.test(detail)) {
    return { code: 'AUTH', message: `${message} — 请在终端运行 agy 或 agy acp --login 登录。` };
  }
  if (/quota|usage[ -]limit|resource_exhausted/i.test(detail)) return { code: 'QUOTA', message };
  if (/rate[ _-]limit|too many requests|\b429\b/i.test(detail)) return { code: 'RATE_LIMIT', message };
  return { code: ['INVALID_CONFIG', 'INVALID_REQUEST', 'UNKNOWN_MODEL', 'UNSUPPORTED_REASONING_EFFORT', 'UNSUPPORTED_CONTENT', 'TIMEOUT', 'TRANSPORT', 'MALFORMED_RESPONSE'].includes(error?.code) ? error.code : 'UNKNOWN', message };
}

// agy already reports input and cached tokens disjointly (total = input + output + cachedRead),
// and its totals add up every model step of a turn. `contextUsed` is the live context size from
// agy's usage_update; when the summed prompt side exceeds it (tool turns), input and cache are
// scaled down together so DSH's context ring matches the CLI. Output and thought tokens stay exact.
export function tokenUsage(usage, contextUsed) {
  if (!usage || !Number.isFinite(usage.inputTokens) || !Number.isFinite(usage.outputTokens)) return undefined;
  const { outputTokens, totalTokens, thoughtTokens: reasoningTokens } = usage;
  let [inputTokens, cacheReadTokens, cacheWriteTokens] = [usage.inputTokens, usage.cachedReadTokens, usage.cachedWriteTokens];
  const prompt = inputTokens + (cacheReadTokens ?? 0) + (cacheWriteTokens ?? 0);
  const room = Number.isFinite(contextUsed) ? Math.max(0, contextUsed - outputTokens) : prompt;
  const scaled = prompt > room && prompt > 0;
  if (scaled) {
    const ratio = room / prompt;
    inputTokens = Math.round(inputTokens * ratio);
    if (Number.isFinite(cacheReadTokens)) cacheReadTokens = Math.round(cacheReadTokens * ratio);
    if (Number.isFinite(cacheWriteTokens)) cacheWriteTokens = Math.round(cacheWriteTokens * ratio);
  }
  return { inputTokens, outputTokens,
    ...Object.fromEntries(Object.entries({ totalTokens: scaled ? undefined : totalTokens, cacheReadTokens, cacheWriteTokens, reasoningTokens }).filter(([, n]) => Number.isFinite(n))) };
}

const squash = text => String(text ?? '').replace(/\s+/g, '');
export const messageText = message => message?.content.filter(b => b.type === 'text').map(b => b.text).join('\n') ?? '';

// What DSH itself injects into the conversation for its own models: runtime snapshots, tool and skill catalogs, workspace
// instructions, mode notices. None of it may ever reach agy, which gets no DSH tools and no DSH prompt.
const DSH_INTERNAL_KINDS = new Set(['runtime-context', 'skill-catalog', 'agent-instructions', 'working-directory', 'plan-mode', 'model-selection',
  'action-cards', 'tool-registry', 'tool-goal', 'tool-jobs', 'subagent-settled', 'ptc-mode', 'session-reference', 'cordis-host-runner',
  'user-approval', 'user-question-reply', 'system-prompt']);
// Anything else that is not the human's own message is another plugin's injection: it goes through unless it carries DSH framing.
const DSH_FRAMING = /<system-reminder>|<available_skills>|<skill_content|available skill catalog|tool catalog|DeepSeek Harness (?:implementation|session)/i;

export const isDshInjection = message => {
  const kind = message?.source?.kind;
  if (kind === 'user') return false;
  if (DSH_INTERNAL_KINDS.has(kind)) return true;
  return DSH_FRAMING.test(messageText(message));
};

export function conversationMessages(messages) {
  return messages.filter(m => (m.role === 'user' || m.role === 'assistant') && !(m.role === 'user' && isDshInjection(m)));
}

export function renderHistory(messages) {
  return messages.map(m => {
    const text = messageText(m);
    return text && `${m.role === 'user' ? 'User' : 'Assistant'}:\n${text}`;
  }).filter(Boolean).join('\n\n');
}

export function planPrompt(messages, previous, { purpose, system, forceNew = false } = {}) {
  const history = conversationMessages(messages);
  const ids = history.map(m => m.id ?? null);
  const last = messageText(history.at(-1));
  const cursor = { ids, last };
  // After a successful ACP prompt, verify the committed DSH assistant text before trusting that history.
  const count = previous?.ids?.length ?? 0;
  const prefix = !!previous?.ids && count <= history.length && previous.ids.every((id, i) => id === ids[i])
    && previous.last === messageText(history[count - 1]);
  const after = history.slice(count);
  // An interrupted turn can leave an empty reply that DSH never commits as an assistant message.
  // A stopped or failed turn leaves agy's session intact (it holds the tool output and thoughts DSH never sees), so the
  // conversation simply continues there. DSH may or may not have committed the partial answer; either way it is skipped.
  const partial = !!previous?.partial;
  const expectsReply = previous?.reply !== undefined && !(previous.reply === '' && after[0]?.role !== 'assistant');
  // Answer blocks are joined by DSH with a newline, so compare ignoring whitespace.
  const replyAgrees = partial || !expectsReply || (after[0]?.role === 'assistant' && squash(messageText(after[0])) === squash(previous.reply));
  const skip = partial ? (after[0]?.role === 'assistant' ? 1 : 0) : expectsReply ? 1 : 0;
  const pending = after.slice(skip);
  // Messages steered into the previous turn were already answered there.
  const steered = new Set(previous?.steered ?? []);
  // Hook context attached to a steered message arrives after the turn it joined; it must not start a prompt of its own.
  // Only hook-sourced messages are dropped, so schedules, goals and other injections still go through.
  let afterSteered = false;
  const delta = pending.filter(m => {
    if (steered.has(m.id)) { afterSteered = true; return false; }
    if (afterSteered && m.role === 'user' && /^hooks?(-|$)/.test(m.source?.kind ?? '')) return false;
    afterSteered = false;
    return true;
  });
  // The same request again after a failure: agy may not have finished it, so send it once more into the same session.
  const retry = partial && !purpose && !forceNew && prefix && !previous.dirty && after.length === 0;
  const reuse = retry || (!purpose && !forceNew && prefix && !previous.dirty && replyAgrees && delta.every(m => m.role === 'user'));
  // Same request after success but before the loop commits the assistant: no resend to that ACP session.
  if (!retry && !purpose && !forceNew && prefix && !previous.dirty && after.length === 0) return { reuse: true, text: '', cursor };
  if (!purpose && !forceNew && prefix && !previous.dirty && replyAgrees && pending.length && !delta.length) return { reuse: true, text: '', cursor, steered: true };
  if (purpose) {
    const text = renderHistory(history);
    return { reuse: false, cursor, text: [system && `[任务指令]\n${system}\n[/任务指令]`, text].filter(Boolean).join('\n\n') };
  }
  const boundary = history.findLastIndex(m => m.role === 'assistant') + 1;
  const active = reuse && !retry ? delta : history.slice(boundary);
  const prior = renderHistory(history.slice(0, boundary));
  const latestUser = active.findLast(m => m.source?.kind === 'user');
  const command = messageText(latestUser).match(/^\/agy\s+(.+)$/s)?.[1];
  if (command) {
    // A native command needs an exact first prompt; extra prose would be parsed as command arguments.
    if (!reuse && prior) return { reuse, cursor, error: 'agy 需要先重建会话历史。请先发送普通消息，然后重新运行 /agy 命令。' };
    return { reuse, cursor, text: `/${command}` };
  }
  const text = active.map(messageText).filter(t => t.trim()).join('\n\n');
  // Images attached to the new user messages travel along; images in replayed history stay text-only.
  const images = active.flatMap(m => m.content.filter(b => b.type === 'image' && !b.offloaded).map(b => b.attachment));
  const extra = images.length ? { images } : {};
  if (!text) return { reuse, cursor, text: !reuse && prior && images.length ? `[DSH conversation history]\n${prior}\n[/DSH conversation history]` : text, ...extra };
  return { reuse, cursor, ...extra, text: !reuse && prior ? `[DSH conversation history]\n${prior}\n[/DSH conversation history]\n\n${text}` : text };
}

export function permissionDescription(toolCall = {}) {
  const title = toolCall.title || toolCall.name || toolCall.kind || toolCall.toolCallId || 'agy tool';
  const input = toolCall.rawInput === undefined ? '' : JSON.stringify(toolCall.rawInput, null, 2);
  const paths = (toolCall.locations ?? []).map(({ path, line }) => line == null ? path : `${path}:${line}`).join('\n');
  const content = (toolCall.content ?? []).map(item => {
    if (item.type === 'content' && item.content?.type === 'text') return item.content.text;
    if (item.type === 'diff') return [item.path, item.oldText, item.newText].filter(v => typeof v === 'string').join('\n');
    return '';
  }).filter(Boolean).join('\n');
  return { title, detail: [input, paths, content].filter(Boolean).join('\n\n') || title };
}

// agy asks questions through ACP elicitation/create (form mode): one property per question, plus an optional
// "<key>_other" free-text companion. Map them to DSH question cards and the answers back to form content.
export function elicitationQuestions(params) {
  const properties = params?.requestedSchema?.properties ?? {};
  const questions = [];
  const fields = new Map();
  for (const [key, field] of Object.entries(properties)) {
    if (key.endsWith('_other') && Object.hasOwn(properties, key.slice(0, -6))) continue;
    const many = field.type === 'array';
    const choices = (many ? field.items : field)?.oneOf ?? (many ? field.items : field)?.anyOf
      ?? ((many ? field.items : field)?.enum ?? []).map(value => ({ const: value, title: String(value) }));
    const options = choices.map(choice => ({ value: choice.const, label: String(choice.title ?? choice.const) }));
    if (new Set(options.map(option => option.label)).size !== options.length) return undefined;
    questions.push({
      id: key, question: field.title ?? key, header: 'Google Antigravity CLI',
      ...options.length ? { options: options.map(({ label }) => ({ label })) } : {},
      ...many ? { multiSelect: true } : {},
    });
    fields.set(key, { options, many, other: Object.hasOwn(properties, `${key}_other`) });
  }
  return questions.length ? { questions, fields } : undefined;
}

export function elicitationResult(answer, { fields }) {
  const content = {};
  for (const [key, { options, many, other }] of fields) {
    const item = answer?.answers?.find(entry => entry.id === key);
    if (!item) continue;
    const values = (item.selected ?? []).map(label => options.find(option => option.label === label)?.value).filter(value => value !== undefined);
    if (values.length) content[key] = many ? values : values[0];
    const custom = item.custom?.trim();
    if (custom) content[other ? `${key}_other` : key] = custom;
  }
  return Object.keys(content).length ? { action: 'accept', content } : { action: 'decline' };
}

// DSH only opens markdown links whose target is a plain absolute path. agy often writes file:// URLs (ignored by DSH)
// or paths with spaces (which break markdown), so answer text is rewritten as it streams.
export function fixLinkTarget(target) {
  const p = target.trim();
  if (!/^file:\/\//i.test(p)) return /^\/(?!\/)/.test(p) && /[\s()]/.test(p) && !/[<>]/.test(p) ? `<${p}>` : target;
  let path = p.replace(/^file:\/\/(localhost)?/i, '');
  try { path = decodeURIComponent(path); } catch { /* keep the raw text */ }
  if (!path.startsWith('/')) return target;
  return /[\s()]/.test(path) && !/[<>]/.test(path) ? `<${path}>` : path;
}

export class LinkFixer {
  pending = '';
  push(text) { this.pending += text; return this.drain(false); }
  flush() { return this.drain(true); }
  drain(final) {
    let rest = this.pending;
    let out = '';
    for (;;) {
      const at = rest.indexOf('](');
      if (at < 0) {
        const keep = !final && rest.endsWith(']') ? 1 : 0;
        out += rest.slice(0, rest.length - keep);
        rest = rest.slice(rest.length - keep);
        break;
      }
      out += rest.slice(0, at);
      rest = rest.slice(at);
      const body = rest.slice(2);
      const angle = body.startsWith('<');
      const end = angle ? body.indexOf('>)') : body.indexOf(')');
      const newline = body.indexOf('\n');
      if (newline >= 0 && (end < 0 || newline < end)) { out += ']('; rest = body; continue; }
      if (end < 0) {
        if (!final && body.length < 800) break;
        out += rest;
        rest = '';
        break;
      }
      const target = angle ? body.slice(1, end) : body.slice(0, end);
      const fixed = fixLinkTarget(target);
      out += `](${angle && fixed === target ? `<${target}>` : fixed})`;
      rest = body.slice(end + (angle ? 2 : 1));
    }
    this.pending = rest;
    return out;
  }
}

// One-line markdown summary of an agy tool call. Files link by absolute path (DSH opens those); commands show the command line.
export const oneLine = value => {
  const line = String(value ?? '').split('\n')[0].trim().replaceAll('`', "'");
  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
};

export function describeTool(call = {}) {
  const input = call.rawInput ?? call.args ?? {};
  const file = call.locations?.[0]?.path;
  if ((call.kind === 'read' || call.kind === 'edit') && typeof file === 'string' && file.startsWith('/')) {
    const verb = call.kind === 'read' ? '读取' : /write|create/i.test(call.name ?? '') ? '写入' : '修改';
    return `${verb} [${file.split('/').pop()}](${fixLinkTarget(file)})`;
  }
  if (call.kind === 'execute' && typeof input.CommandLine === 'string' && input.CommandLine.trim()) return `\`${oneLine(input.CommandLine)}\``;
  return `\`${oneLine(call.title ?? call.name ?? call.toolCallId)}\``;
}

// agy's update_steps tool is its task list. DSH's own list takes {content, status} with unique, non-empty content.
export function stepsToTodos(call = {}) {
  const steps = (call.rawInput ?? call.args)?.steps;
  if (call.name !== 'update_steps' || !Array.isArray(steps) || !steps.length) return undefined;
  const seen = new Set();
  return steps.map((step, index) => {
    const base = String(step?.title ?? '').trim() || `步骤 ${index + 1}`;
    let content = base;
    for (let n = 2; seen.has(content); n += 1) content = `${base} (${n})`;
    seen.add(content);
    // agy reports finished steps as "done".
    const state = String(step?.status ?? '').toLowerCase();
    return { content, status: ['done', 'completed', 'complete'].includes(state) ? 'completed' : state === 'in_progress' ? 'in_progress' : 'pending' };
  });
}

// The same list as a markdown checklist, for when DSH's task list cannot be written.
export function describeSteps(call = {}) {
  const todos = stepsToTodos(call);
  if (!todos) return undefined;
  return ['- 任务清单', ...todos.map(({ content, status }) => `  - [${status === 'completed' ? 'x' : ' '}] ${status === 'in_progress' ? '▶ ' : ''}${oneLine(content)}`)].join('\n');
}

export function todoSummary(todos) {
  const active = todos.find(todo => todo.status === 'in_progress');
  return `任务清单已同步到 DSH 任务栏（${todos.filter(todo => todo.status === 'completed').length}/${todos.length} 已完成${active ? `，进行中：${oneLine(active.content)}` : ''}）`;
}
