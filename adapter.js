// Process and per-session mappings. No DSH packages are needed to drive ACP.
import { accessSync, constants } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { AcpClient, extractTier, prompt, runAgy, textBlock } from './acp.js';
import { LinkFixer, MODES, describeSteps, describeTool, stepsToTodos, todoSummary, PROVIDER_NAME, failureOf, elicitationQuestions, elicitationResult, messageText, modelModalities, modelRoute, parseModels, parseQuota, parseQuotaJson, permissionDescription, planPrompt, tokenUsage, visibleModels } from './model.js';

export const UNSUPPORTED_JSON_FLAG = /(?:unknown|unrecognized|unexpected|invalid)\s+(?:flag|option|argument)\b[^\n]*--json\b|flag provided but not defined\b[^\n]*--?json\b/i;
export const UNSUPPORTED_USAGE_SUBCOMMAND = /unknown (?:sub)?command|unrecognized (?:sub)?command|unexpected argument\s+['"`]?usage['"`]?(?=$|[\s.,;:])/i;

const abortFinish = () => ({ kind: 'aborted', failure: { code: 'ABORTED', message: 'agy request cancelled' } });
const errorFinish = (code, message) => ({ kind: 'error', failure: { code, message } });
// agy sometimes completes the prompt with its own fatal error as the answer text instead of failing the request.
const upstreamFailure = text => /^⚠?\s*failed to construct executor:\s*(.+)$/i.exec(text.trim())?.[1];
const invalid = message => Object.assign(new Error(message), { code: 'INVALID_REQUEST' });
// dsh-advisor's cache-affinity key for its one-shot review of a DSH conversation.
const ADVISOR_SUFFIX = ':advisor';
const defaultBinaries = process.platform === 'win32'
  ? [
      path.join(process.env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local'), 'agy', 'bin', 'agy.exe'),
      path.join(homedir(), '.local', 'bin', 'agy.exe'),
    ]
  : [path.join(homedir(), '.local/bin/agy')];

export function normalizeExecutable(value = '') {
  if (typeof value !== 'string') throw invalid('agy executable path must be a string');
  const file = value.trim().replace(/^~[\\/]/, `${homedir()}${path.sep}`);
  if (file && !path.isAbsolute(file)) throw invalid('请输入 agy 的绝对路径，或留空自动探测。');
  return file;
}

export const DEFAULT_PERMISSION_SETTINGS = {
  subagentBubble: false,
  subagentAllowWorkspaceRead: true,
  subagentAllowWorkspaceWrite: true,
  subagentAllowAttachmentsRead: true,
  subagentHardDeny: true,
  timeoutSec: 120,
};

export function normalizePermissionSettings(input) {
  if (input === undefined || input === null) return { ...DEFAULT_PERMISSION_SETTINGS };
  if (typeof input !== 'object' || Array.isArray(input)) throw invalid('权限设置必须是对象。');
  const merged = { ...DEFAULT_PERMISSION_SETTINGS, ...input };
  for (const key of [
    'subagentBubble',
    'subagentAllowWorkspaceRead',
    'subagentAllowWorkspaceWrite',
    'subagentAllowAttachmentsRead',
    'subagentHardDeny',
  ]) {
    if (typeof merged[key] !== 'boolean') throw invalid('权限开关必须为布尔值。');
  }
  if (!Number.isInteger(merged.timeoutSec) || merged.timeoutSec < 15 || merged.timeoutSec > 600) {
    throw invalid('权限审批超时必须是 15 到 600 之间的整数（秒）。');
  }
  return {
    subagentBubble: merged.subagentBubble,
    subagentAllowWorkspaceRead: merged.subagentAllowWorkspaceRead,
    subagentAllowWorkspaceWrite: merged.subagentAllowWorkspaceWrite,
    subagentAllowAttachmentsRead: merged.subagentAllowAttachmentsRead,
    subagentHardDeny: merged.subagentHardDeny,
    timeoutSec: merged.timeoutSec,
  };
}

export function normalizeSettings({ executable, showToolActivity = true, hiddenModels = [], permissions } = {}) {
  if (typeof showToolActivity !== 'boolean') throw invalid('工具活动开关必须为布尔值。');
  if (!Array.isArray(hiddenModels) || hiddenModels.some(id => typeof id !== 'string' || !id)) throw invalid('隐藏模型清单无效。');
  return {
    executable: normalizeExecutable(executable),
    showToolActivity,
    hiddenModels: [...new Set(hiddenModels)],
    permissions: normalizePermissionSettings(permissions),
  };
}

export async function readJson(file, empty) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return empty; throw error; }
}

export async function writeJson(file, value) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await writeFile(file + '.tmp', JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(file + '.tmp', file);
}

export class AgyAdapter {
  client = null;
  starting = null;
  records = new Map();
  queues = new Map();
  modeWrites = new Map();
  active = new Map();
  interrupts = new Map();
  interjecting = new Map();
  turns = new Map();
  opened = new Map();
  modelCache = null;
  modelUpdatedAt = null;
  modelLookup = null;
  tier = null;
  tierLookup = null;
  tierProbed = false;
  saveQueue = Promise.resolve();
  disposed = false;

  constructor({ directory, settings, records, tier = null, getAgent, cwdOf, ask, askUser, attachments }) {
    this.mappingFile = path.join(directory, 'sessions.json');
    this.tierFile = path.join(directory, 'tier.json');
    this.settings = normalizeSettings(settings);
    this.records = new Map(Object.entries(records));
    if (tier && typeof tier.name === 'string' && tier.name.trim() && (!tier.executable || tier.executable === this.binary())) {
      this.tier = { name: tier.name.trim(), id: typeof tier.id === 'string' ? tier.id : null, executable: tier.executable ?? this.binary(), updatedAt: tier.updatedAt ?? null };
    }
    this.getAgent = getAgent;
    this.cwdOf = cwdOf;
    this.ask = ask;
    this.askUser = askUser;
    this.attachments = attachments;
  }

  recordTier(tier, { forceWrite = false } = {}) {
    if (!tier?.name || typeof tier.name !== 'string' || !tier.name.trim()) return;
    const next = { name: tier.name.trim(), id: typeof tier.id === 'string' && tier.id.trim() ? tier.id.trim() : null, executable: this.binary(), updatedAt: Date.now() };
    if (!forceWrite && this.tier?.name === next.name && this.tier?.id === next.id && this.tier?.executable === next.executable) return;
    this.tier = next;
    const pending = this.saveQueue.then(() => writeJson(this.tierFile, next));
    this.saveQueue = pending.catch(() => {});
  }

  async refreshTier({ force = false } = {}) {
    if (!force && (this.tier?.name || this.tierProbed)) return this.tier;
    if (this.tierLookup) return this.tierLookup;
    const executable = this.binary();
    const task = (async () => {
      const client = await this.acquire();
      if (!client.capabilities?._meta?.antigravity?.tier) {
        this.tierProbed = true;
        return this.tier;
      }
      // Verify cached login state via read-only session/list before authenticate so no interactive login opens.
      try {
        await client.request('session/list', {}, 10_000);
      } catch (error) {
        if (force) throw error;
        this.tierProbed = true;
        return this.tier;
      }
      const methods = (client.authMethods ?? []).map(method => method?.id).filter(Boolean);
      const methodId = ['oauth-personal', 'oauth-business'].find(id => methods.includes(id)) ?? methods[0];
      if (!methodId) {
        this.tierProbed = true;
        return this.tier;
      }
      const result = await client.request('authenticate', { methodId }, 10_000);
      const found = extractTier(result);
      if (found && executable === this.binary()) {
        this.recordTier(found, { forceWrite: force });
      }
      this.tierProbed = true;
      return this.tier;
    })();
    this.tierLookup = task;
    try { return await task; }
    finally { if (this.tierLookup === task) this.tierLookup = null; }
  }

  binary() {
    if (this.settings.executable) return this.settings.executable;
    const mode = process.platform === 'win32' ? constants.F_OK : constants.X_OK;
    for (const candidate of defaultBinaries) {
      try { accessSync(candidate, mode); return candidate; }
      catch {}
    }
    return 'agy';
  }

  async configure(settings, save) {
    const pathChanged = settings.executable !== this.settings.executable;
    if (pathChanged && (this.queues.size || this.modeWrites.size || this.active.size)) {
      throw invalid('agy 正在处理请求，请等当前操作结束后再修改路径。');
    }
    if (pathChanged) await this.resetClient();
    await save();
    this.settings = settings;
    if (pathChanged) {
      this.modelCache = null;
      this.modelUpdatedAt = null;
      this.modelLookup = null;
      this.tier = null;
      this.tierLookup = null;
      this.tierProbed = false;
    }
  }

  get processState() { return this.starting ? 'starting' : !this.client ? 'idle' : this.client.failure ? 'stopped' : 'running'; }

  async resetClient() {
    const old = this.client;
    this.client = null;
    this.starting = null;
    this.opened.clear();
    await old?.dispose();
  }

  async dispose() {
    this.disposed = true;
    await this.resetClient();
    await this.saveQueue;
  }

  async acquire() {
    if (this.disposed) throw invalid('agy 插件已卸载。');
    if (this.starting) return this.starting;
    if (this.client && !this.client.failure) return this.client;
    this.opened.clear();
    const client = new AcpClient(this.binary(), { onTier: tier => this.recordTier(tier) });
    this.client = client;
    const start = client.initialize().then(() => client, async error => { await client.dispose(error); throw error; });
    this.starting = start;
    try { return await start; }
    finally { if (this.starting === start) this.starting = null; }
  }

  save(key, patch) {
    const next = { ...this.records.get(key), ...patch };
    this.records.set(key, next);
    const pending = this.saveQueue.then(() => writeJson(this.mappingFile, Object.fromEntries(this.records)));
    this.saveQueue = pending.catch(() => {});
    return pending;
  }

  // A bound agy session that can no longer be continued is never replaced silently: a new one costs fixed quota and
  // loses agy's own tool output. The user is told, and rebuilds explicitly (approveRebuild) before anything is created.
  unmatchedReason(old, cwd) {
    return old.cwd !== cwd ? `工作目录从 ${old.cwd} 变成了 ${cwd}` : 'agy 可执行文件路径变了';
  }
  async markBroken(key, why) {
    await this.save(key, { broken: why, rebuildOk: undefined });
    return why;
  }
  brokenFinish(why) {
    return errorFinish('INVALID_REQUEST', `agy 会话链接已损坏：${why}。为避免悄悄多耗额度，不会自动新建 agy 会话。请点输入框上方的「重建对话」按钮（或运行 /agy-rebuild）确认，再重试或重新发送。`);
  }
  linkState(key) {
    const record = this.records.get(key);
    return { bound: !!record?.sessionId, broken: record?.broken ?? null, approved: !!record?.rebuildOk };
  }
  async approveRebuild(key) {
    const record = this.records.get(key);
    if (!record?.sessionId) throw invalid('这个 DSH 会话还没有绑定 agy 会话，不需要重建。');
    await this.save(key, { rebuildOk: true });
    return this.linkState(key);
  }

  lock(key, run) {
    const pending = (this.queues.get(key) ?? Promise.resolve()).then(run);
    const settled = pending.catch(() => {}).finally(() => { if (this.queues.get(key) === settled) this.queues.delete(key); });
    this.queues.set(key, settled);
    return pending;
  }

  providerInfo(provider) { return { id: provider, name: PROVIDER_NAME }; }
  // DSH would otherwise resend a failed request up to 5 times, and agy may already have run tools or spent quota on it.
  providerRetryPolicy() {
    return Object.freeze({ mode: 'normal', maxRetries: 0, retryableCodes: Object.freeze(['RATE_LIMIT']), initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1 });
  }
  imageRequestPricing() { return undefined; }
  imageRequestTarget(_provider, _model, { width, height, bytes }) {
    return { width, height, maxImageBytes: bytes, imageTargetBytes: bytes };
  }

  // Interjection while agy is answering: 'cancel' cancels the turn so the queued DSH message goes out at once.
  interrupt(id) {
    const controller = this.interjecting.get(id) === 'cancel' && this.interrupts.get(id);
    if (!controller || controller.signal.aborted) return false;
    controller.abort();
    return true;
  }

  // 'steer' sends the message into the running turn as a second prompt (agy >= 1.5.0). The running tool keeps going;
  // agy handles the message once it is done. Returns false when the message must simply queue instead.
  steer(id, message) {
    const turn = this.interjecting.get(id) === 'steer' && this.turns.get(id);
    const text = messageText(message).trim();
    if (!turn || !text || message.content.some(b => b.type === 'image') || !message.id || turn.asking || turn.steers.closed || turn.steered.has(message.id)) return false;
    turn.steered.add(message.id);
    turn.note('- ↪ 新消息已并入当前回合，agy 完成手头的步骤后处理');
    turn.steers.push(turn.client.request('session/prompt', { sessionId: turn.sessionId, prompt: [textBlock(text)] }, 0).catch(() => {
      // agy turned it down (for example while waiting for an approval): leave it to DSH's normal queue.
      turn.steered.delete(message.id);
      turn.note('- 新消息未能并入当前回合，已改为排队');
    }));
    return true;
  }

  async getModelFamilies(refresh = false) {
    if (this.modelLookup) return this.modelLookup;
    if (!refresh && this.modelCache) return this.modelCache;
    const executable = this.binary();
    const pending = runAgy(executable, ['models']).then(parseModels).then(list => {
      if (this.binary() === executable) {
        this.modelCache = list;
        this.modelUpdatedAt = Date.now();
      }
      return list;
    });
    this.modelLookup = pending;
    try { return await pending; }
    finally { if (this.modelLookup === pending) this.modelLookup = null; }
  }

  async listModels(provider) {
    const families = await this.getModelFamilies();
    return visibleModels(families, this.settings.hiddenModels).map(({ id, name }) => ({ provider, id, name, inputModalities: modelModalities(id) }));
  }

  async resolveModel(provider, model, signal) {
    signal?.throwIfAborted();
    const families = await this.getModelFamilies();
    signal?.throwIfAborted();
    return modelRoute(families, model).info(provider);
  }

  async prepareCall(provider, model, signal) {
    signal?.throwIfAborted();
    const families = await this.getModelFamilies();
    signal?.throwIfAborted();
    const route = modelRoute(families, model);
    return { model: route.info(provider), stream: options => this.stream(options, route) };
  }

  // A durable DSH image becomes an ACP image block (base64), the same bytes DSH shows in the chat.
  async imageBlock(ref, signal) {
    const store = this.attachments?.();
    if (!store) throw invalid('当前 DSH 没有可用的附件服务，无法把图片发给 agy。');
    const image = await store.readImageRequest(ref, this.imageRequestTarget('agy', undefined, ref), signal);
    return { type: 'image', data: Buffer.from(image.data).toString('base64'), mimeType: image.mediaType };
  }

  async quota(cwd) {
    const bin = this.binary();
    const opts = cwd ? { cwd } : undefined;
    try {
      const raw = await runAgy(bin, ['usage', '--json'], opts);
      try {
        const parsed = JSON.parse(raw);
        const rawTier = parsed?.command?.data?.tier ?? parsed?._meta?.antigravity?.tier;
        if (typeof rawTier === 'string' && rawTier.trim()) this.recordTier({ name: rawTier.trim(), id: null });
        else if (rawTier && typeof rawTier === 'object' && typeof rawTier.name === 'string' && rawTier.name.trim()) this.recordTier(rawTier);
      } catch {}
      return parseQuotaJson(raw);
    } catch (error) {
      const message = error?.message || '';
      if (UNSUPPORTED_JSON_FLAG.test(message) || error?.code === 'INVALID_JSON') {
        try {
          return parseQuota(await runAgy(bin, ['usage'], opts));
        } catch (fallbackError) {
          if (!UNSUPPORTED_USAGE_SUBCOMMAND.test(fallbackError?.message || '')) throw fallbackError;
          return parseQuota(await runAgy(bin, ['-p', '/usage'], opts));
        }
      }
      if (UNSUPPORTED_USAGE_SUBCOMMAND.test(message)) {
        return parseQuota(await runAgy(bin, ['-p', '/usage'], opts));
      }
      throw error;
    }
  }
  version() { return runAgy(this.binary(), ['--version']); }

  async open(client, cwd, record, reuse, signal) {
    signal?.throwIfAborted();
    const existing = record?.sessionId && this.opened.get(record.sessionId);
    if (reuse && existing) return existing;
    const params = { cwd, mcpServers: [] };
    let result;
    if (reuse && record?.sessionId) {
      if (!client.capabilities.sessionCapabilities?.resume) throw invalid('此 agy 版本不支持 ACP session/resume。');
      try { result = await client.request('session/resume', { sessionId: record.sessionId, ...params }); }
      catch (error) {
        if (error.rpcCode !== -32002) throw error;
        // ACP explicitly reported that the old session no longer exists. The caller must replay.
        return null;
      }
    } else {
      if (existing) await this.close(client, existing.id);
      result = await client.request('session/new', params);
    }
    const id = reuse && record?.sessionId ? record.sessionId : result.sessionId;
    const meta = client.sessionInfo.get(id) ?? {};
    client.sessionInfo.set(id, meta);
    meta.mode ??= result.modes?.currentModeId ?? result.configOptions?.find(o => o.id === 'mode')?.currentValue;
    const session = { id, model: result.models?.currentModelId, modes: result.modes?.availableModes?.map(mode => mode.id) ?? MODES };
    this.opened.set(id, session);
    if (record?.mode && record.mode !== meta.mode) await this.setAcpMode(client, session, record.mode);
    return session;
  }

  async close(client, sessionId) {
    if (!client.failure) {
      if (!client.capabilities.sessionCapabilities?.close) throw invalid('此 agy 版本不支持 ACP session/close。');
      try { await client.request('session/close', { sessionId }, 5000); }
      catch (error) { if (error.rpcCode !== -32002) throw error; }
    }
    this.opened.delete(sessionId);
    client.sessionInfo.delete(sessionId);
  }

  async setAcpMode(client, session, mode) {
    if (!session.modes.includes(mode)) throw invalid(`agy 当前会话不支持模式：${mode}`);
    await client.request('session/set_mode', { sessionId: session.id, modeId: mode });
    const meta = client.sessionInfo.get(session.id) ?? {};
    client.sessionInfo.set(session.id, meta);
    meta.mode = mode;
  }

  modeInfo(agent, currentAgy = agent?.model.current()?.provider === 'agy', sessionKey = agent?.id) {
    if (!currentAgy) return { available: false };
    const record = this.records.get(sessionKey);
    const id = this.active.get(sessionKey)?.session?.id ?? record?.sessionId;
    const mode = this.client?.sessionInfo.get(id)?.mode ?? record?.mode ?? null;
    return { available: true, mode, modes: this.opened.get(id)?.modes ?? MODES, process: this.processState };
  }

  setMode(agent, mode, signal) {
    if (!MODES.includes(mode)) throw invalid(`用法：/agy-mode <${MODES.join('|')}>`);
    const change = (this.modeWrites.get(agent.id) ?? Promise.resolve()).then(async () => {
      signal?.throwIfAborted();
      if (agent.model.current()?.provider !== 'agy') throw invalid('请先将当前对话模型切换为 Google Antigravity CLI。');
      const active = this.active.get(agent.id);
      if (active?.session && !active.client.failure) {
        await this.setAcpMode(active.client, active.session, mode);
        await this.save(agent.id, { mode });
        return this.modeInfo(agent);
      }
      return this.lock(agent.id, async () => {
        const cwd = this.cwdOf(agent);
        const old = this.records.get(agent.id);
        const matching = old?.sessionId && old.cwd === cwd && old.executable === this.binary();
        // Bound but unusable: remember the mode for the rebuild instead of creating a session.
        if (old?.sessionId && !matching) { await this.save(agent.id, { mode, broken: this.unmatchedReason(old, cwd) }); return this.modeInfo(agent); }
        const client = await this.acquire();
        let session = await this.open(client, cwd, matching ? old : undefined, !!matching, signal);
        if (old?.sessionId && !session) { await this.save(agent.id, { mode, broken: 'agy 里已找不到这个会话（可能已被删除）' }); return this.modeInfo(agent); }
        const resumed = !!matching && !!session;
        if (!session) session = await this.open(client, cwd, undefined, false, signal);
        await this.setAcpMode(client, session, mode);
        await this.save(agent.id, { sessionId: session.id, cwd, executable: this.binary(), mode, ...resumed ? {} : { ids: [], last: '', dirty: false, partial: false, reply: undefined } });
        return this.modeInfo(agent);
      });
    });
    const settled = change.catch(() => {}).finally(() => { if (this.modeWrites.get(agent.id) === settled) this.modeWrites.delete(agent.id); });
    this.modeWrites.set(agent.id, settled);
    return change;
  }

  async commands(agent, signal) {
    if (agent.model.current()?.provider !== 'agy') throw invalid('请先将当前对话模型切换为 Google Antigravity CLI。');
    return this.lock(agent.id, async () => {
      const cwd = this.cwdOf(agent);
      const old = this.records.get(agent.id);
      const matching = old?.sessionId && old.cwd === cwd && old.executable === this.binary();
      if (old?.sessionId && !matching) throw invalid(`agy 会话链接已损坏：${await this.markBroken(agent.id, this.unmatchedReason(old, cwd))}。请先点「重建对话」。`);
      const client = await this.acquire();
      let session = await this.open(client, cwd, matching ? old : undefined, !!matching, signal);
      if (!session && old?.sessionId) throw invalid(`agy 会话链接已损坏：${await this.markBroken(agent.id, 'agy 里已找不到这个会话（可能已被删除）')}。请先点「重建对话」。`);
      if (!session) session = await this.open(client, cwd, undefined, false, signal);
      if (old?.sessionId !== session.id) await this.save(agent.id, { sessionId: session.id, cwd, executable: this.binary(), ids: [], last: '', dirty: false, partial: false, reply: undefined });
      const commands = client.sessionInfo.get(session.id)?.commands;
      if (commands !== undefined) return commands;
      return new Promise((resolve, reject) => {
        const clear = () => { off(); clearTimeout(timer); signal?.removeEventListener('abort', abort); };
        const fail = message => { clear(); reject(invalid(message)); };
        const abort = () => fail('已取消读取 agy 命令。');
        const off = client.subscribe(session.id, update => {
          if (update.sessionUpdate === 'available_commands_update') { clear(); resolve(update.availableCommands); }
        });
        const timer = setTimeout(() => fail('agy 未公布会话命令列表，请先发送一条消息后再试。'), 3000);
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
      });
    });
  }

  async run(options, signal, emit, route) {
    signal.throwIfAborted();
    const resolved = route ?? modelRoute(await this.getModelFamilies(), options.model);
    const modelId = resolved.slug(options.reasoningEffort);
    const showToolActivity = this.settings.showToolActivity;
    const key = options.sessionId;
    // DSH's background requests (titles, compaction) would each open a throwaway agy session and spend quota.
    if (options.purpose || !key) return errorFinish('INVALID_REQUEST', 'agy 不处理 DSH 的后台辅助请求（如标题、压缩），以免悄悄新建 agy 会话。');
    // dsh-advisor passes `${sessionId}:advisor` as a cache-affinity key, not as a DSH agent id.
    // Resolve only its owning conversation for the working directory. The review gets its own
    // temporary session so it cannot reuse, persist into, or steer the main agy conversation.
    const isolated = key.endsWith(ADVISOR_SUFFIX);
    const agent = this.getAgent(isolated ? key.slice(0, -ADVISOR_SUFFIX.length) : key);
    if (!agent) throw invalid('无法找到对应的 DSH 会话工作目录。');
    const cwd = this.cwdOf(agent);
    const old = isolated ? undefined : this.records.get(key);
    const matching = old?.sessionId && old.cwd === cwd && old.executable === this.binary();
    const rebuild = !!old?.rebuildOk;
    // The advisor's `system` is its review instruction, not DSH's main system prompt. Its one user message
    // is a synthetic transcript wrapper, not a DSH user message: mark it as caller content so the main-chat
    // DSH_INTERNAL_KINDS/DSH_FRAMING filter does not discard the very transcript it asks the advisor to review.
    // `purpose` wraps the instruction and renders the whole transcript into a fresh session.
    const purpose = isolated ? 'advisor' : undefined;
    const messages = isolated ? options.messages.map(message => ({ ...message, source: { ...message.source, kind: 'user' } })) : options.messages;
    const plan = forceNew => planPrompt(messages, old, { purpose, system: options.system, forceNew });
    let request = plan(!matching || rebuild);
    if (old?.sessionId && !rebuild) {
      const why = !matching ? this.unmatchedReason(old, cwd)
        : !request.reuse ? (old.dirty ? '上一轮在中途异常中断（例如 agy 进程崩溃）' : '对话历史被修改过（回滚、分叉、压缩或编辑）') : undefined;
      if (why) return this.brokenFinish(await this.markBroken(key, why));
    }
    if (request.error) return errorFinish('INVALID_REQUEST', request.error);
    if (request.steered && !isolated) {
      // Everything new was already steered into the previous turn; there is nothing left to send.
      await this.save(key, { ...request.cursor, dirty: false, partial: false, reply: '', steered: undefined });
      return { kind: 'stop' };
    }
    if (!request.text && !request.images?.length) return errorFinish('INVALID_REQUEST', '没有可发送给 agy 的新用户消息；未重复执行上一轮。');
    signal.throwIfAborted();
    const client = await this.acquire();
    let session = await this.open(client, cwd, isolated ? undefined : matching ? old : old ? { mode: old.mode } : undefined, request.reuse, signal);
    if (!session) {
      if (old?.sessionId && !rebuild) return this.brokenFinish(await this.markBroken(key, 'agy 里已找不到这个会话（可能已被删除）'));
      request = plan(true);
      if (request.error) return errorFinish('INVALID_REQUEST', request.error);
      session = await this.open(client, cwd, { mode: old?.mode }, false, signal);
    }
    // An advisory review must not edit the workspace or interrupt the user: use agy's read-only
    // plan mode when offered, and the undefined permission agent below denies anything it still asks.
    if (isolated && session.modes?.includes('plan')) await this.setAcpMode(client, session, 'plan');
    if (!isolated) this.active.set(key, { client, session });
    else this.active.set(session.id, { client, session });
    const seen = new Map();
    let reply = '';
    let output = false;
    let delivered = false;
    let current;
    // Where the session stood before this turn touched the record: restored if the message never reached agy.
    const before = !isolated && request.reuse && old ? { ids: old.ids, last: old.last, dirty: old.dirty, partial: old.partial, reply: old.reply, steered: old.steered } : undefined;
    try {
      signal.throwIfAborted();
      // Everything that can fail locally (reading images) happens before the record is marked in-flight.
      const blocks = request.text ? [textBlock(request.text)] : [];
      for (const ref of request.images ?? []) blocks.push(await this.imageBlock(ref, signal));
      signal.throwIfAborted();
      if (session.model !== modelId) {
        await client.request('session/set_model', { sessionId: session.id, modelId });
        session.model = modelId;
      }
      signal.throwIfAborted();
      if (!isolated) await this.save(key, { sessionId: session.id, cwd, executable: this.binary(), ...request.cursor, dirty: true, partial: false, reply: undefined, broken: undefined, rebuildOk: undefined });
      // Each run of thought, tool activity, or answer text becomes its own block, in arrival order.
      let kind;
      let index = -1;
      const links = new LinkFixer();
      const flushAnswer = () => {
        const text = links.flush();
        if (text) { reply += text; emit({ type: 'text-delta', index, text }); }
      };
      const open = next => {
        if (kind === next) return false;
        if (kind === 'answer') flushAnswer();
        kind = next; index += 1; return true;
      };
      const reasoning = text => { output = true; open('thought'); emit({ type: 'reasoning-delta', index, text }); };
      const toolNote = text => {
        output = true;
        const heading = open('tool') ? '**agy 工具**\n' : '';
        emit({ type: 'reasoning-delta', index, text: `${heading}${text}\n` });
      };
      const brief = value => {
        const line = String(value ?? '').split('\n')[0].trim();
        return line.length > 160 ? `${line.slice(0, 160)}…` : line;
      };
      // agy's own task list goes into DSH's: a todo/write snapshot on the owning agent's session.
      const syncTodos = todos => {
        if (isolated || typeof agent?.session?.append !== 'function') return false;
        try { agent.session.append('todo/write', { todos }); return true; } catch { return false; }
      };
      let contextUsed;
      const interrupt = new AbortController();
      const turn = { client, sessionId: session.id, steers: [], steered: new Set(), asking: 0, note: toolNote };
      current = turn;
      if (!isolated) { this.interrupts.set(key, interrupt); this.turns.set(key, turn); }
      // prompt() checks this same signal synchronously first, so once it passes the message is on its way to agy.
      const promptSignal = AbortSignal.any([signal, interrupt.signal]);
      promptSignal.throwIfAborted();
      delivered = true;
      const result = await prompt(client, session.id, blocks, {
        signal: promptSignal,
        steers: turn.steers,
        elicit: async (params, elicitSignal) => {
          const form = params.mode === 'form' || !params.mode ? elicitationQuestions(params) : undefined;
          if (!form || !this.askUser || isolated) return { action: 'decline' };
          turn.asking += 1;
          try {
            const answer = await this.askUser(agent, form.questions, elicitSignal);
            return answer ? elicitationResult(answer, form) : { action: 'decline' };
          } catch {
            return { action: 'cancel' };
          } finally { turn.asking -= 1; }
        },
        update(update) {
          const type = update.sessionUpdate;
          if (type === 'usage_update' && Number.isFinite(update.used)) contextUsed = update.used;
          if (type === 'agent_message_chunk' || type === 'agent_thought_chunk') {
            if (update.content?.type !== 'text' || !update.content.text) return;
            const { text } = update.content;
            output = true;
            if (type === 'agent_message_chunk') {
              open('answer');
              const fixed = links.push(text);
              if (fixed) { reply += fixed; emit({ type: 'text-delta', index, text: fixed }); }
            }
            else reasoning(text);
          }
          if (type === 'tool_call' || type === 'tool_call_update') {
            const { toolCallId, status } = update;
            const before = seen.get(toolCallId) ?? {};
            seen.set(toolCallId, { ...before, ...update });
            if (type === 'tool_call' || status && status !== before.status) {
              // A tool-only response is still a successful response when display is disabled.
              output = true;
              const call = { ...before, ...update };
              const todos = type === 'tool_call' ? stepsToTodos(call) : undefined;
              const synced = todos ? syncTodos(todos) : false;
              if (showToolActivity) {
                const exitCode = call.rawOutput?.exit_code;
                // One line per tool; progress states only matter when something went wrong.
                if (todos) toolNote(synced ? `- ${todoSummary(todos)}` : describeSteps(call));
                else if (type === 'tool_call') toolNote(`- ${describeTool(call)}`);
                else if (status === 'failed' || status === 'cancelled') toolNote(`- ✗ ${status === 'failed' ? '失败' : '已取消'}：${describeTool(call)}`);
                else if (status === 'completed' && Number.isFinite(exitCode) && exitCode !== 0) toolNote(`- ✗ 退出码 ${exitCode}：${describeTool(call)}`);
              }
            }
          }
        },
        permission: async ({ toolCall, options }, permissionSignal) => {
          const upstream = { ...seen.get(toolCall.toolCallId), ...toolCall };
          const { title, detail } = permissionDescription(upstream);
          if (permissionSignal.aborted) return { outcome: 'cancelled' };
          turn.asking += 1;
          try { return await (async () => {
          try {
            const decision = await this.ask(isolated ? undefined : agent, { title, detail, options, toolName: upstream.name, cwd, toolCall: upstream }, permissionSignal);
            if (permissionSignal.aborted) return { outcome: 'cancelled' };
            if (decision) {
              // With tool lines shown, an auto-allow notice only repeats the line above it.
              if (decision.notice && !(decision.auto && showToolActivity)) toolNote(`- ${decision.notice}`);
              return decision.response;
            }
          } catch {
            if (permissionSignal.aborted) return { outcome: 'cancelled' };
          }
          const deny = options.find(o => o.kind === 'reject_once');
          toolNote(`- agy 请求权限：\`${brief(title)}\`。未收到许可，已拒绝；可在聊天中回答审批，或用 /agy-mode 查看其他 agy 模式。`);
          return deny ? { outcome: 'selected', optionId: deny.optionId } : { outcome: 'cancelled' };
          })(); } finally { turn.asking -= 1; }
        },
      });
      flushAnswer();
      const interrupted = interrupt.signal.aborted && !signal.aborted && result.stopReason === 'cancelled';
      if (interrupted) toolNote('- ↯ 已被新消息打断');
      const usage = tokenUsage(result.usage, contextUsed);
      if (usage) emit({ type: 'usage', usage });
      // A normal stop lets DSH claim the queued message as the next step of this turn.
      if (interrupted) {
        if (!isolated) await this.save(key, { dirty: false, reply, steered: [...turn.steered] });
        return { kind: 'stop' };
      }
      if (signal.aborted || result.stopReason === 'cancelled') return abortFinish();
      if (result.stopReason === 'refusal') return errorFinish('CONTENT_REFUSED', 'agy refused the request');
      if (result.stopReason !== 'end_turn') return errorFinish('INVALID_RESPONSE', `agy stopped: ${result.stopReason}`);
      if (!output) return errorFinish('EMPTY_RESPONSE', 'agy 未返回内容。');
      // Reported as a failure, not an answer: the user's request never ran, and the next message retries it in place.
      const broken = upstreamFailure(reply);
      if (broken) return errorFinish('UPSTREAM_ERROR', `agy 自己报错：${broken}。这是 agy 侧的问题（模型目录或服务端），不是对话内容；消息已进入 agy 会话但没有回答。稍后重新发送会在同一会话重试，也可以在 DSH 里换一个 agy 模型再试。`);
      if (!isolated) await this.save(key, { dirty: false, reply, steered: [...turn.steered] });
      return { kind: 'stop' };
    } finally {
      // Stopped or failed after agy got the message: keep the same agy session for the next message.
      if (!isolated && this.records.get(key)?.dirty) {
        if (delivered) await this.save(key, { dirty: false, partial: true, reply: undefined, steered: [...(current?.steered ?? [])] });
        // agy never got this message: put the cursor back so the next message sends it (and what came with it) to the same session.
        else if (before) await this.save(key, before);
      }
      if (!isolated) { this.interrupts.delete(key); this.turns.delete(key); }
      this.active.delete(isolated ? session.id : key);
      if (isolated) await this.close(client, session.id);
    }
  }

  async *stream(options, route) {
    const controller = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
    const chunks = [];
    let wake;
    let finished = false;
    const emit = chunk => { chunks.push(chunk); wake?.(); };
    const run = () => this.run(options, signal, emit, route);
    const operation = options.sessionId && !options.purpose ? this.lock(options.sessionId, run) : run();
    const settled = operation.catch(error => signal.aborted ? abortFinish() : { kind: 'error', failure: failureOf(error) }).then(reason => {
      finished = true;
      emit({ type: 'finish', reason });
    });
    try {
      while (!finished || chunks.length) {
        if (!chunks.length) await new Promise(resolve => { wake = resolve; });
        wake = undefined;
        while (chunks.length) yield chunks.shift();
      }
    } finally {
      if (!finished) controller.abort();
      await settled;
    }
  }
}
