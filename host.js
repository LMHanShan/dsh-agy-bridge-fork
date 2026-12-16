// Registers the Host adapter, user-facing commands, and the settings API.
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { BRIDGE_NAME, dataDirectory } from './storage.js';
import { AgyAdapter, normalizeSettings, readJson, writeJson } from './adapter.js';
import { MODES, failureOf, validateHiddenModels, visibleModels } from './model.js';
import { createPermissionBridge, createQuestionBridge, subagentBubbleEnabled } from './permission.js';
import { buildSession, historyToTurns, loadHistory, sessionListLine } from './history.js';

export const inject = ['llm', 'agents', 'workingDirectory', 'tools', 'commands', 'connection'];
const wrongProvider = '请先将当前对话模型切换为 Google Antigravity CLI。';
const success = text => ({ kind: 'success', text });
const errorResult = text => ({ kind: 'error', text });
const usesAgy = agent => agent?.model.current()?.provider === 'agy';

export async function apply(ctx, config = {}) {
  const directory = await dataDirectory();
  const settingsFile = path.join(directory, 'settings.json');
  const settings = await readJson(settingsFile, config);
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    const rawPerms = settings.permissions;
    if (!rawPerms || typeof rawPerms !== 'object' || Array.isArray(rawPerms) || !Object.hasOwn(rawPerms, 'subagentBubble')) {
      settings.permissions = {
        ...(rawPerms && typeof rawPerms === 'object' && !Array.isArray(rawPerms) ? rawPerms : {}),
        subagentBubble: subagentBubbleEnabled(),
      };
    }
  }
  const adapter = new AgyAdapter({
    directory, settings,
    records: await readJson(path.join(directory, 'sessions.json'), {}),
    tier: await readJson(path.join(directory, 'tier.json'), null),
    getAgent: id => ctx.agents.get(id),
    cwdOf: agent => ctx.workingDirectory.get(agent.session),
    ask: createPermissionBridge(ctx, { getSettings: () => adapter.settings }),
    askUser: createQuestionBridge(ctx),
    attachments: () => ctx.get('attachments'),
  });
  ctx.effect(() => () => adapter.dispose(), `${BRIDGE_NAME}: ACP process`);
  ctx.llm.registerAdapter(['agy'], adapter);

  // Restrict inherited tools on the individual Agent only. Agent-local tools
  // are exempt from DSH restrict(); guard them and never serialize a DSH tool
  // schema or yield a DSH tool-call from ACP.
  const masks = new Map();
  function syncTools(agent) {
    const previous = masks.get(agent);
    if (!usesAgy(agent)) {
      masks.delete(agent);
      if (previous) void previous();
      return;
    }
    if (previous) return;
    const off = agent.ctx.effect(() => {
      const restrict = agent.ctx.tools.restrict({ allow: [] });
      const guard = agent.ctx.tools.guard(() => 'DSH tools are unavailable on the agy provider.');
      return () => { restrict(); guard(); };
    }, `${BRIDGE_NAME}: no DSH tools on this Agent`);
    masks.set(agent, off);
  }
  for (const agent of ctx.agents.list()) syncTools(agent);
  ctx.on('agent/created', ({ agent }) => { syncTools(agent); });
  ctx.on('agent/disposed', ({ agent }) => { masks.delete(agent); adapter.interjecting.delete(agent.id); });
  ctx.on('agent/inbox/inserted', ({ agent, message }) => {
    if (message.source?.kind !== 'user') return;
    if (!adapter.steer(agent.id, message)) adapter.interrupt(agent.id);
  });
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'model/selection') return;
    const agent = ctx.agents.get(session.id);
    if (agent) syncTools(agent);
  });
  ctx.effect(() => async () => { await Promise.all([...masks.values()].map(off => off())); masks.clear(); }, `${BRIDGE_NAME}: tool masks`);

  function register(name, description, action, hint) {
    ctx.effect(() => ctx.commands.register({ name, description, ...(hint ? { input: { hint } } : {}),
      handler: async args => {
        if (!usesAgy(args.agent)) return errorResult(wrongProvider);
        try { return await action(args); } catch (error) { return errorResult(failureOf(error).message); }
      },
    }), `${BRIDGE_NAME}: /${name}`);
  }
  const quota = async ({ signal }) => {
    signal.throwIfAborted();
    const rows = (await adapter.quota()).sort((a, b) => (a.group === 'claudeGpt') - (b.group === 'claudeGpt') || (a.period === 'fiveHours') - (b.period === 'fiveHours'));
    const labels = { gemini: 'Gemini', claudeGpt: 'Claude / GPT', fiveHours: '5 小时', week: '每周' };
    return success(rows.map(row => `${labels[row.group]} · ${labels[row.period]}：剩余 ${row.remaining}%（${Date.parse(row.resetAt) > 0 ? `${new Date(row.resetAt).toLocaleString()} 重置，主机时区` : '满额，尚未使用'}）`).join('\n'));
  };
  register('usage', '查看 Antigravity 的 5 小时和每周额度', quota);
  register('quota', '查看 Antigravity 额度（/usage 的别名）', quota);
  register('agy-mode', '查看或切换当前 Antigravity 会话模式', async ({ agent, rawInput, signal }) => {
    const requested = rawInput.trim();
    const value = requested ? await adapter.setMode(agent, requested, signal) : adapter.modeInfo(agent);
    return success(`当前 agy 模式：${value.mode ?? '由 CLI 决定（尚未启动）'}。可选：${value.modes.join(' / ')}`);
  }, MODES.join(' | '));
  register('agy-rebuild', '确认重建已损坏的 agy 会话链接（下一条消息会新建 agy 会话并回放可见历史）', async ({ agent }) => {
    await adapter.approveRebuild(agent.id);
    return success('已允许重建：请重试上一条消息或重新发送，插件会新建一个 agy 会话并回放可见历史。');
  });
  register('agy', '查看或运行当前 Antigravity 会话公开的斜杠命令', async ({ agent, rawInput, signal }) => {
    const commands = await adapter.commands(agent, signal);
    const requested = rawInput.trim().replace(/^\//, '');
    if (!requested) return success(commands.length ? commands.map(command => `/${command.name} — ${command.description}`).join('\n') : 'agy 没有公布可转发的斜杠命令。');
    const name = requested.split(/\s/, 1)[0];
    if (!commands.some(command => command.name === name)) return errorResult(`agy 没有公布 /${name}；可以先输入 /agy 查看清单。`);
    signal.throwIfAborted();
    if (!usesAgy(agent)) return errorResult(wrongProvider);
    // Wake the DSH agent rather than sending an out-of-band ACP prompt: other plugins' injections,
    // conversation history, cancellation and approvals remain in play.
    agent.followup({ id: randomUUID(), role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: `/agy ${requested}` }] });
    return success(`已将 /${name} 加入对话队列。`);
  }, 'command [args]');

  // Bring an existing agy conversation into DSH as a new session in this project, bound to that very agy conversation,
  // so it continues with agy's own context (tool output and all) instead of a replayed summary.
  ctx.effect(() => ctx.commands.register({
    name: 'agy-import', description: '把已有的 Antigravity 对话导入为当前项目里的新会话', input: { hint: '[agy 会话 ID 前缀]' },
    handler: async ({ agent, rawInput, signal }) => {
      try {
        const persistence = ctx.get('sessionPersistence');
        const registry = ctx.get('workspaceRegistry');
        if (!persistence || !registry) return errorResult('当前 DSH 没有会话存储服务，无法导入。');
        const cwd = ctx.workingDirectory.get(agent.session);
        const workspace = await registry.resolveByPath(cwd);
        if (!workspace) return errorResult(`目录 ${cwd} 不是 DSH 项目；请先在项目里的会话中运行 /agy-import。`);
        const client = await adapter.acquire();
        const { sessions = [] } = await client.request('session/list', { cwd });
        const bound = new Set([...adapter.records.values()].map(record => record.sessionId));
        const wanted = rawInput.trim().toLowerCase();
        if (!wanted) {
          const lines = sessions.map(session => `${sessionListLine(session)}${bound.has(session.sessionId) ? ' · 已有 DSH 会话在用' : ''}`);
          return success(lines.length ? `这个项目下的 agy 对话（运行 /agy-import <ID 前缀> 导入）：\n${lines.join('\n')}` : '这个项目下没有 agy 对话。');
        }
        if (wanted.length < 6) return errorResult('ID 前缀至少 6 位。');
        const matches = sessions.filter(session => session.sessionId.startsWith(wanted));
        if (matches.length !== 1) return errorResult(matches.length ? `前缀 ${wanted} 匹配了多个对话，请多写几位。` : `没有以 ${wanted} 开头的 agy 对话（先不带参数运行 /agy-import 查看清单）。`);
        const [target] = matches;
        const { updates, result } = await loadHistory(client, target.sessionId, cwd, signal);
        await adapter.close(client, target.sessionId);
        const turns = historyToTurns(updates);
        if (!turns.length) return errorResult('这个 agy 对话里没有可导入的用户消息。');
        const families = await adapter.getModelFamilies();
        const slug = result.models?.currentModelId;
        const family = families.find(item => Object.values(item.slugs).includes(slug));
        const id = `session-${randomUUID()}`;
        const built = buildSession({ id, cwd, turns, model: family?.id ?? slug, title: target.title, makeId: randomUUID });
        const handle = await persistence.create(built.header, { signal });
        try { await handle.append(built.events); await handle.flush(); } finally { await handle.close(); }
        ctx.get('sessionProjectionCache')?.coldSnapshot(built.header, 0, built.events);
        await workspace.attachSession(id);
        await adapter.save(id, { sessionId: target.sessionId, cwd, executable: adapter.binary(), ...built.cursor, dirty: false, partial: false });
        return success(`已导入「${target.title}」（${turns.length} 轮）为当前项目里的新会话，刷新侧栏后打开即可；继续对话会接着 agy 原来的上下文。`);
      } catch (error) { return errorResult(failureOf(error).message); }
    },
  }), `${BRIDGE_NAME}: /agy-import`);

  let settingsWrite = Promise.resolve();
  // Expose settings and session-control endpoints on a dedicated authenticated
  // RPC channel (`/${BRIDGE_NAME}`), matching DSH 0.3's `connection.rpc.handle`
  // contract (same pattern as `@deepseek-ai/dsh-timeline`).
  const handlers = new Map();
  const mount = (suffix, handle) => {
    handlers.set(suffix, handle);
  };
  ctx.inject(['connection', 'webServer'], scope => {
    scope.connection.rpc.handle(`/${BRIDGE_NAME}`, async (method, payload, signal, peer) => {
      if (peer?.principal?.kind !== 'owner') {
        return { ok: false, error: { code: 'FORBIDDEN', message: 'forbidden', details: {} } };
      }
      const handle = handlers.get(method);
      if (!handle) {
        return { ok: false, error: { code: 'NOT_FOUND', message: `unknown method: ${method}`, details: {} } };
      }
      try {
        return { ok: true, value: await handle(payload ?? {}, signal) };
      } catch (error) {
        return { ok: false, error: { ...failureOf(error), details: {} } };
      }
    });
  });
  const quotaFile = path.join(directory, 'quota.json');
  const savedQuota = await readJson(quotaFile, null);
  let cachedVersion;
  let cachedQuota = savedQuota && Array.isArray(savedQuota.value) && savedQuota.value.length && Number.isFinite(savedQuota.updatedAt) && (!savedQuota.executable || savedQuota.executable === adapter.binary())
    ? { value: savedQuota.value, tier: savedQuota.tier ?? adapter.tier?.name ?? null, updatedAt: savedQuota.updatedAt }
    : undefined;
  let quotaWrite = Promise.resolve();
  function saveQuotaCache(rows, executable = adapter.binary()) {
    const item = { value: rows, tier: adapter.tier?.name ?? null, updatedAt: Date.now() };
    if (executable !== adapter.binary()) return item;
    cachedQuota = item;
    const pending = quotaWrite.then(() => writeJson(quotaFile, { ...item, executable }));
    quotaWrite = pending.catch(() => {});
    return item;
  }
  function panelModels() {
    const families = adapter.modelCache;
    if (!families) return undefined;
    const visible = new Set(visibleModels(families, adapter.settings.hiddenModels).map(model => model.id));
    return { updatedAt: adapter.modelUpdatedAt, value: families.map(({ id, name, levels }) => ({ id, name, levels, visible: visible.has(id) })) };
  }
  function panelTier() {
    if (!adapter.tier?.name) return null;
    return { value: adapter.tier.name, id: adapter.tier.id ?? null, updatedAt: adapter.tier.updatedAt ?? null };
  }
  mount('status', () => ({
    settings: adapter.settings, process: adapter.processState, resolvedExecutable: adapter.binary(),
    tier: panelTier(),
    version: cachedVersion ?? null, quota: cachedQuota ?? null, models: panelModels() ?? null,
  }));
  mount('tier', async input => {
    await adapter.refreshTier({ force: input?.force !== false });
    return panelTier() ?? { value: null, id: null, updatedAt: Date.now() };
  });
  mount('version', async () => {
    const executable = adapter.binary();
    const item = { value: await adapter.version(), updatedAt: Date.now() };
    if (executable === adapter.binary()) cachedVersion = item;
    return item;
  });
  mount('quota', async () => {
    const executable = adapter.binary();
    const tierProbe = !adapter.tier && !adapter.tierProbed ? adapter.refreshTier({ force: false }).catch(() => null) : null;
    const [rows] = await Promise.all([adapter.quota(), tierProbe]);
    return saveQuotaCache(rows, executable);
  });
  mount('models', async () => {
    await adapter.getModelFamilies(true);
    const models = panelModels();
    if (!models) throw new Error('agy 模型目录已切换，请刷新。');
    return models;
  });
  mount('settings', async input => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('设置必须是对象。');
    const change = settingsWrite.then(async () => {
      const mergedInput = { ...adapter.settings, ...input };
      if (input.permissions && typeof input.permissions === 'object' && !Array.isArray(input.permissions)) {
        mergedInput.permissions = { ...adapter.settings.permissions, ...input.permissions };
      }
      const next = normalizeSettings(mergedInput);
      const visibilityChanged = Object.hasOwn(input, 'hiddenModels');
      const pathChanged = next.executable !== adapter.settings.executable;
      if (visibilityChanged) {
        if (pathChanged) throw new Error('请先保存 agy 路径，再调整模型显示。');
        validateHiddenModels(await adapter.getModelFamilies(), next.hiddenModels);
      }
      await adapter.configure(next, () => writeJson(settingsFile, next));
      if (pathChanged) cachedVersion = cachedQuota = undefined;
      if (pathChanged || visibilityChanged) ctx.emit('llm/models-updated', 'agy');
      return { settings: next };
    });
    settingsWrite = change.catch(() => {});
    return change;
  });
  mount('interject', async input => {
    const { sessionId, mode } = input;
    if (typeof sessionId !== 'string' || !sessionId) throw new Error('请指定当前会话。');
    if (mode !== undefined) {
      if (!['queue', 'steer', 'cancel'].includes(mode)) throw new Error('插话方式必须是 queue、steer 或 cancel。');
      if (mode === 'queue') adapter.interjecting.delete(sessionId); else adapter.interjecting.set(sessionId, mode);
    }
    return { mode: adapter.interjecting.get(sessionId) ?? 'queue' };
  });
  mount('link', async input => {
    if (typeof input.sessionId !== 'string' || !input.sessionId) throw new Error('请指定当前会话。');
    return adapter.linkState(input.sessionId);
  });
  mount('rebuild', async input => {
    if (typeof input.sessionId !== 'string' || !input.sessionId) throw new Error('请指定当前会话。');
    return adapter.approveRebuild(input.sessionId);
  });
  mount('mode', async (input, signal) => {
    const controller = ctx.get('sessionController');
    if (input.mode === undefined) {
      const sessionId = input.sessionId;
      const agent = sessionId && ctx.agents.get(sessionId);
      if (agent || !sessionId || !controller) return adapter.modeInfo(agent || undefined);
      const state = await controller.projections({ sessionId }, signal);
      const selection = state?.values?.modelSelection;
      const current = selection?.next ?? selection?.lastUsed ?? ctx.get('agentDefaultModel')?.currentSelection();
      return adapter.modeInfo(undefined, current?.provider === 'agy', sessionId);
    }
    const { sessionId, mode } = input;
    if (typeof sessionId !== 'string' || !sessionId || !MODES.includes(mode)) throw new Error('请指定当前会话和有效的 agy 模式。');
    let agent = ctx.agents.get(sessionId);
    if (!agent && controller) {
      const state = await controller.projections({ sessionId }, signal);
      const selection = state?.values?.modelSelection;
      const current = selection?.next ?? selection?.lastUsed ?? ctx.get('agentDefaultModel')?.currentSelection();
      if (current?.provider === 'agy') {
        const resolved = await controller.resolveAgent(sessionId);
        if (resolved.error) throw resolved.error;
        agent = resolved.agent;
      }
    }
    if (!usesAgy(agent)) throw new Error(wrongProvider);
    return adapter.setMode(agent, mode, signal);
  });
}
