import assert from 'node:assert/strict';
import test from 'node:test';
import { addUsage, extractTier, frameReader } from '../acp.js';
import { AgyAdapter, UNSUPPORTED_JSON_FLAG, UNSUPPORTED_USAGE_SUBCOMMAND, normalizeSettings } from '../adapter.js';
import { createPermissionBridge } from '../permission.js';
import { LinkFixer, describeSteps, describeTool, elicitationQuestions, elicitationResult, failureOf, modelModalities, modelRoute, parseModels, parseQuota, parseQuotaJson, planPrompt, renderHistory, tokenUsage, validateHiddenModels } from '../model.js';

const message = (id, role, text, kind = role) => ({ id, role, source: { kind }, content: [{ type: 'text', text }] });
const user = (id, text, kind) => message(id, 'user', text, kind);
const assistant = (id, text) => message(id, 'assistant', text);
const sys = message('sys', 'system', 'DSH_SYSTEM');
const builtin = user('rt', 'DSH_RUNTIME', 'runtime-context');

const quotaTsv = [
  'Gemini Models\tFive Hour Limit Remaining\t83%\t2026-11-25T10:54:59Z',
  'Gemini Models\tWeekly Limit Remaining\t71%\t2026-11-30T20:00:00Z',
  'Claude and GPT models\tFive Hour Limit Remaining\t0%\t2026-11-25T00:00:00Z',
  'Claude and GPT models\tWeekly Limit Remaining\t100%\t2026-11-29T21:00:00Z',
].join('\r\n');

test('ACP frames can span bytes, UTF-8 characters and multiple messages', () => {
  const messages = [];
  const read = frameReader(frame => messages.push(frame));
  const bytes = Buffer.from('\r\n{"jsonrpc":"2.0","id":1,"result":"你好"}\r\n{"jsonrpc":"2.0","id":2,"result":{}}\n');
  for (const byte of bytes) read(Buffer.of(byte));
  assert.deepEqual(messages.map(m => m.result), ['你好', {}]);
  assert.throws(() => read(Buffer.from('not JSON\n')), SyntaxError);
});

test('CLI TSV parses four expiry times, rejects schema changes', () => {
  assert.deepEqual(parseQuota(quotaTsv)[0], { group: 'gemini', period: 'fiveHours', remaining: 83, resetAt: '2026-11-25T10:54:59Z' });
  assert.equal(parseQuota(quotaTsv).length, 4);
  assert.throws(() => parseQuota(quotaTsv.replace('100%', '101%')), /TSV/);
  assert.throws(() => parseQuota(quotaTsv + '\n' + quotaTsv), /Duplicate/);
});

test('parseQuota accepts empty resetAt at full quota and normalizes it to null', () => {
  // Real `agy usage` output: exhausted/unused groups at 100% carry an empty 4th column.
  const real = [
    'Gemini Models\tWeekly Limit Remaining\t72%\t2026-12-14T08:06:28Z',
    'Gemini Models\tFive Hour Limit Remaining\t91%\t2026-12-09T06:50:47Z',
    'Claude and GPT models\tWeekly Limit Remaining\t100%\t',
    'Claude and GPT models\tFive Hour Limit Remaining\t100%\t',
  ].join('\n');
  const rows = parseQuota(real);
  assert.equal(rows.length, 4);
  assert.equal(rows[0].resetAt, '2026-12-14T08:06:28Z');
  assert.equal(rows[1].resetAt, '2026-12-09T06:50:47Z');
  assert.equal(rows[2].remaining, 100);
  assert.equal(rows[2].resetAt, null);
  assert.equal(rows[3].remaining, 100);
  assert.equal(rows[3].resetAt, null);
  // A non-empty but invalid date must still be rejected.
  assert.throws(() => parseQuota(real.replace('2026-12-14T08:06:28Z', 'not-a-date')), /TSV/);
});

test('parseQuotaJson parses structured usage JSON with round rounding and missing reset_time', () => {
  const payload = {
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          {
            id: 'gemini',
            buckets: [
              { id: 'gemini-weekly', remaining_fraction: 0.704734206199646, reset_time: '2026-12-14T08:06:28Z' },
              { id: 'gemini-5h', remaining_fraction: 0.8573843836784363, reset_time: '2026-12-09T06:50:47Z' },
            ],
          },
          {
            id: '3p',
            buckets: [
              { id: '3p-weekly', remaining_fraction: 1 },
              { id: '3p-5h', remaining_fraction: 1 },
            ],
          },
        ],
      },
    },
  };
  const rows = parseQuotaJson(JSON.stringify(payload));
  assert.deepEqual(rows, [
    { group: 'gemini', period: 'week', remaining: 70, resetAt: '2026-12-14T08:06:28Z' },
    { group: 'gemini', period: 'fiveHours', remaining: 86, resetAt: '2026-12-09T06:50:47Z' },
    { group: 'claudeGpt', period: 'week', remaining: 100, resetAt: null },
    { group: 'claudeGpt', period: 'fiveHours', remaining: 100, resetAt: null },
  ]);
  // Real sampled fractions that discriminate round from both floor and ceil.
  const roundUpSample = structuredClone(payload);
  roundUpSample.command.data.groups[0].buckets[0].remaining_fraction = 0.689982175827026; // floor=68, round=69
  roundUpSample.command.data.groups[0].buckets[1].remaining_fraction = 0.808376371860504; // floor=80, round=81
  assert.deepEqual(parseQuotaJson(JSON.stringify(roundUpSample)).map(r => r.remaining), [69, 81, 100, 100]);
  const roundDownSample = structuredClone(payload);
  roundDownSample.command.data.groups[0].buckets[0].remaining_fraction = 0.693798005580902; // round=69, ceil=70
  roundDownSample.command.data.groups[0].buckets[1].remaining_fraction = 0.803737223148346; // round=80, ceil=81
  assert.deepEqual(parseQuotaJson(JSON.stringify(roundDownSample)).map(r => r.remaining), [69, 80, 100, 100]);

  assert.throws(() => parseQuotaJson('not json'), err => /agy usage --json/.test(err.message) && err.code === 'INVALID_JSON');
  assert.throws(() => parseQuotaJson(JSON.stringify({ ...payload, status: 'ERROR' })), err => /status: ERROR/.test(err.message) && err.code !== 'INVALID_JSON');
  const outOfRange = structuredClone(payload);
  outOfRange.command.data.groups[0].buckets[0].remaining_fraction = 1.01;
  assert.throws(() => parseQuotaJson(JSON.stringify(outOfRange)), /agy usage --json/);
  const badDate = structuredClone(payload);
  badDate.command.data.groups[0].buckets[0].reset_time = 'not-a-date';
  assert.throws(() => parseQuotaJson(JSON.stringify(badDate)), /agy usage --json/);
  const duplicateKey = structuredClone(payload);
  duplicateKey.command.data.groups[1].buckets[1].id = 'gemini-5h';
  assert.throws(() => parseQuotaJson(JSON.stringify(duplicateKey)), /Duplicate/);
  const threeRows = structuredClone(payload);
  threeRows.command.data.groups[1].buckets.pop();
  assert.throws(() => parseQuotaJson(JSON.stringify(threeRows)), /Expected four/);
  const fiveRowsDuplicate = structuredClone(payload);
  fiveRowsDuplicate.command.data.groups[1].buckets.push({ id: '3p-5h', remaining_fraction: 1 });
  assert.throws(() => parseQuotaJson(JSON.stringify(fiveRowsDuplicate)), /Duplicate/);
  const fiveRowsUnknown = structuredClone(payload);
  fiveRowsUnknown.command.data.groups[1].buckets.push({ id: 'extra-5h', remaining_fraction: 1 });
  assert.throws(() => parseQuotaJson(JSON.stringify(fiveRowsUnknown)), /bucket/);
});

test('quota fallback patterns match unsupported flags/subcommands without swallowing auth or timeout errors', () => {
  for (const msg of [
    'Error: unexpected argument "--json"',
    "error: unexpected argument '--json' found",
    'unknown flag: --json',
    "unrecognized option '--json'",
    'flag provided but not defined: -json',
  ]) {
    assert.equal(UNSUPPORTED_JSON_FLAG.test(msg), true, `expected JSON flag fallback for: ${msg}`);
  }
  for (const msg of [
    'unknown command "usage"',
    "unknown subcommand 'usage'",
    "unrecognized subcommand 'usage'",
    'Error: unexpected argument "usage"',
  ]) {
    assert.equal(UNSUPPORTED_JSON_FLAG.test(msg), false, `should not match JSON flag for: ${msg}`);
    assert.equal(UNSUPPORTED_USAGE_SUBCOMMAND.test(msg), true, `expected subcommand fallback for: ${msg}`);
  }
  for (const msg of [
    'Authentication required',
    'Error: not logged in (401)',
    'Command timed out after 30000ms',
    'ECONNREFUSED 127.0.0.1:443',
    'Unexpected `agy usage --json` output (status: ERROR)',
  ]) {
    assert.equal(UNSUPPORTED_JSON_FLAG.test(msg), false, `must not fallback JSON flag for: ${msg}`);
    assert.equal(UNSUPPORTED_USAGE_SUBCOMMAND.test(msg), false, `must not fallback subcommand for: ${msg}`);
  }
});

const models = parseModels([
  'gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)', 'gemini-4-neon-medium\tGemini 4 Neon (Medium)',
  'gemini-4-neon-high\tGemini 4 Neon (High)', 'gemini-4-neon-low\tGemini 4 Neon (Low)',
  'gemini-pro-orchestrator-neon\tOrchestrator (Neon)', 'gpt-oss-120b-medium\tGPT-OSS 120B (Medium)',
  'other-low\tOther (Low)', 'other-medium\tOther (Medium)', 'other-xhigh\tOther (XHigh)',
].join('\r\n'));

test('catalog groups variants, preserves meaningful parentheses, and declares only selectable efforts', () => {
  assert.deepEqual(models.map(m => [m.id, m.name]), [
    ['gemini-4-neon', 'Gemini 4 Neon'], ['gemini-pro-orchestrator-neon', 'Orchestrator (Neon)'],
    ['gpt-oss-120b', 'GPT-OSS 120B'], ['other', 'Other'],
  ]);
  const neon = modelRoute(models, 'gemini-4-neon');
  assert.deepEqual(neon.info('agy').reasoning, {
    efforts: ['low', 'medium', 'high', 'xhigh'].map((id, i) => ({ id, name: ['Low', 'Medium', 'High', 'XHigh'][i] })),
    defaultEffort: 'medium',
  });
  assert.equal(neon.slug(), 'gemini-4-neon-medium');
  assert.equal(neon.slug('xhigh'), 'gemini-4-neon-xhigh');
  assert.equal(modelRoute(models, 'other').slug(), 'other-medium');
  assert.throws(() => modelRoute(models, 'other').slug('high'), { code: 'UNSUPPORTED_REASONING_EFFORT' });
  assert.throws(() => modelRoute(models, 'missing'), { code: 'UNKNOWN_MODEL' });
  const fixed = modelRoute(models, 'gpt-oss-120b');
  assert.equal(fixed.info('agy').reasoning, undefined);
  assert.equal(fixed.slug(), 'gpt-oss-120b-medium');
  assert.equal(modelRoute(models, 'gemini-pro-orchestrator-neon').slug(), 'gemini-pro-orchestrator-neon');
});

test('old slug keeps its exact stored ID and default; hidden routes still resolve', async () => {
  const legacy = modelRoute(models, 'gemini-4-neon-low');
  assert.equal(legacy.info('agy').id, 'gemini-4-neon-low');
  assert.equal(legacy.info('agy').reasoning.defaultEffort, 'low');
  assert.equal(legacy.slug(), 'gemini-4-neon-low');
  const adapter = new AgyAdapter({ directory: '.', settings: { hiddenModels: ['gemini-4-neon'] }, records: {} });
  adapter.modelCache = models;
  assert.ok(!(await adapter.listModels('agy')).some(model => model.id === 'gemini-4-neon'));
  assert.equal((await adapter.resolveModel('agy', 'gemini-4-neon')).reasoning.defaultEffort, 'medium');
  assert.equal((await adapter.resolveModel('agy', 'gemini-4-neon-low')).reasoning.defaultEffort, 'low');
});

test('settings migrate the old format and reject hiding the last model', () => {
  const executable = '/path/to/agy';
  const defaultPermissions = {
    subagentBubble: false,
    subagentAllowWorkspaceRead: true,
    subagentAllowWorkspaceWrite: true,
    subagentAllowAttachmentsRead: true,
    subagentHardDeny: true,
    timeoutSec: 120,
  };
  assert.deepEqual(normalizeSettings({ executable }), { executable, showToolActivity: true, hiddenModels: [], permissions: defaultPermissions });
  assert.deepEqual(normalizeSettings({ showToolActivity: false, hiddenModels: ['other', 'other'], permissions: { subagentBubble: true, timeoutSec: 60 } }), {
    executable: '', showToolActivity: false, hiddenModels: ['other'],
    permissions: { ...defaultPermissions, subagentBubble: true, timeoutSec: 60 },
  });
  assert.throws(() => normalizeSettings({ showToolActivity: 'false' }), /布尔/);
  assert.throws(() => normalizeSettings({ permissions: { subagentBubble: 'yes' } }), /布尔/);
  assert.throws(() => normalizeSettings({ permissions: { timeoutSec: 5 } }), /15 到 600/);
  assert.throws(() => normalizeSettings({ permissions: { timeoutSec: 601 } }), /15 到 600/);
  assert.throws(() => normalizeSettings({ permissions: 'bad' }), /对象/);
  assert.doesNotThrow(() => validateHiddenModels(models, ['other']));
  assert.throws(() => validateHiddenModels(models, models.map(model => model.id)), /至少/);
  assert.throws(() => validateHiddenModels(models, ['removed-family']), /刷新/);
});

for (const [showToolActivity, fullAccess] of [[true, false], [false, false], [false, true], [true, true]]) test(`ACP dispatch preserves permission notices (tool activity=${showToolActivity}, full access=${fullAccess})`, async () => {
  const ask = createPermissionBridge({ on() {}, get: key => key === 'permissionPresets' && fullAccess ? {
    current: () => 'danger-full-access', resolve: () => ({ approval: 'never' }),
  } : undefined });
  const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity }, records: {}, ask,
    getAgent: () => ({ session: { header: {} } }), cwdOf: () => '.',
  });
  adapter.save = async () => {}; // In-memory test; no session JSON writes.
  adapter.modelCache = models;
  const calls = [];
  let update;
  const client = {
    onPermission: new Map(), onElicit: new Map(), subscribe(_id, listener) { update = listener; return () => {}; },
    async request(method, params) {
      calls.push([method, params]);
      if (method === 'session/prompt') {
        const toolCall = { sessionUpdate: 'tool_call', toolCallId: 'tool', title: 'Test tool', status: 'pending' };
        update(toolCall);
        const selection = await this.onPermission.get(params.sessionId)({ toolCall, options: [{ kind: 'reject_once', optionId: 'deny' }, { kind: 'allow_once', optionId: 'allow' }] });
        assert.equal(selection.optionId, fullAccess ? 'allow' : 'deny');
        update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'done' } });
        return { stopReason: 'end_turn' };
      }
      return {};
    },
  };
  adapter.acquire = async () => client;
  adapter.open = async () => ({ id: 'temp' });
  adapter.close = async () => {};
  const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
  const chunks = await Array.fromAsync(prepared.stream({
    model: 'gemini-4-neon', reasoningEffort: 'medium', sessionId: 'test', messages: [user('u', 'short test')],
  }));
  assert.deepEqual(calls[0], ['session/set_model', { sessionId: 'temp', modelId: 'gemini-4-neon-medium' }]);
  assert.equal(chunks.some(chunk => chunk.text?.includes('- `Test tool`')), showToolActivity);
  // With tool lines shown, the auto-allow notice would only repeat the line above it.
  const noticed = chunks.some(chunk => chunk.text?.includes(fullAccess ? '全权限预设：已自动允许 Test tool' : 'agy 请求权限'));
  assert.equal(noticed, !(fullAccess && showToolActivity));
  assert.equal(chunks.at(-1).reason.kind, 'stop');
});

test('stable prefix sends only new user content, preserving hook context', () => {
  const first = user('u1', 'first');
  const old = { ...planPrompt([sys, first, builtin]).cursor, reply: 'answer' };
  const next = planPrompt([sys, first, assistant('a1', 'answer'), builtin, user('u2', 'second'), user('h2', 'hook reminder', 'hooks-codex')], old);
  assert.equal(next.reuse, true);
  assert.equal(next.text, 'second\n\nhook reminder');
});

test('branch or compaction replays visible history without DSH system or reasoning', () => {
  const first = user('u1', 'original');
  const old = { ...planPrompt([first]).cursor, reply: 'old reply' };
  const history = [sys, user('c1', 'summary', 'compaction'), assistant('a1', 'new reply'), user('u2', 'next')];
  const next = planPrompt(history, old);
  assert.equal(next.reuse, false);
  assert.match(next.text, /User:\nsummary\n\nAssistant:\nnew reply/);
  assert.match(next.text, /\n\nnext$/);
  assert.doesNotMatch(next.text, /DSH_SYSTEM|old reply/);
  assert.equal(renderHistory([assistant('test', 'final answer')]), 'Assistant:\nfinal answer');
});

test('failed prompt replaces the upstream conversation but a successful duplicate sends nothing', () => {
  const first = user('u1', 'do it');
  const cursor = planPrompt([first]).cursor;
  assert.equal(planPrompt([first], { ...cursor, dirty: true }).reuse, false);
  assert.equal(planPrompt([first], { ...cursor, dirty: true }).text, 'do it');
  assert.deepEqual(planPrompt([first], { ...cursor, reply: 'done' }), { reuse: true, text: '', cursor });
});

test('native slash command remains exact; a dirty history cannot silently turn it into an ordinary prompt', () => {
  const first = user('u1', 'hello');
  const old = { ...planPrompt([first]).cursor, reply: 'ok' };
  const next = [first, assistant('a1', 'ok'), user('u2', '/agy goal test'), user('h2', 'hook', 'hooks-codex')];
  assert.equal(planPrompt(next, old).text, '/goal test');
  assert.match(planPrompt(next, { ...old, dirty: true }).error, /重建会话/);
});

test('auxiliary calls carry caller instructions as text, not DSH system-role content', () => {
  const result = planPrompt([sys, user('u1', 'please rewrite')], undefined, { purpose: 'persona-voice', system: 'persona rules' });
  assert.equal(result.reuse, false);
  assert.match(result.text, /^\[任务指令\]\npersona rules\n\[\/任务指令\]/);
  assert.doesNotMatch(result.text, /DSH_SYSTEM/);
});

test('usage keeps cache tokens disjoint; supported retry codes are retained', () => {
  // agy reports input and cache disjointly already: 2166 + 9411 + 6 = 11583.
  assert.deepEqual(tokenUsage({ inputTokens: 2166, cachedReadTokens: 9411, cachedWriteTokens: 0, outputTokens: 6, totalTokens: 11583, thoughtTokens: 4 }, 11583),
    { inputTokens: 2166, cacheReadTokens: 9411, cacheWriteTokens: 0, outputTokens: 6, totalTokens: 11583, reasoningTokens: 4 });
  // A multi-step turn sums every step; the prompt side is scaled to the live context size.
  const tool = tokenUsage({ inputTokens: 16700, cachedReadTokens: 19396, cachedWriteTokens: 0, outputTokens: 873, totalTokens: 36969, thoughtTokens: 312 }, 13115);
  assert.equal(tool.inputTokens + tool.cacheReadTokens + tool.outputTokens, 13115);
  assert.equal(tool.outputTokens, 873);
  assert.equal(tool.totalTokens, undefined);
  assert.equal(failureOf(new Error('Authentication required')).code, 'AUTH');
  assert.equal(failureOf(new Error('Quota exceeded')).code, 'QUOTA');
  assert.equal(failureOf(new Error('HTTP 429')).code, 'RATE_LIMIT');
  assert.equal(failureOf(Object.assign(new Error('ACP exited'), { code: 'TRANSPORT' })).code, 'TRANSPORT');
});

test('thoughts, tool lines, and answer text stream as separate ordered blocks', async () => {
  const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {}, ask: async () => undefined,
    getAgent: () => ({ session: { header: {} } }), cwdOf: () => '.' });
  adapter.save = async () => {};
  adapter.modelCache = models;
  let update;
  const client = {
    onPermission: new Map(), onElicit: new Map(), subscribe(_id, listener) { update = listener; return () => {}; },
    async request(method) {
      if (method === 'session/prompt') {
        const say = (sessionUpdate, text) => update({ sessionUpdate, content: { type: 'text', text } });
        say('agent_thought_chunk', 'think 1 ');
        say('agent_thought_chunk', 'more');
        update({ sessionUpdate: 'tool_call', toolCallId: 'a', title: 'ls -la\nsecond line', status: 'pending' });
        update({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' });
        update({ sessionUpdate: 'tool_call', toolCallId: 'b', title: 'cat x', status: 'pending' });
        say('agent_thought_chunk', 'think 2');
        say('agent_message_chunk', 'answer');
        return { stopReason: 'end_turn' };
      }
      return {};
    },
  };
  adapter.acquire = async () => client;
  adapter.open = async () => ({ id: 'temp' });
  adapter.close = async () => {};
  const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
  const chunks = await Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', reasoningEffort: 'medium', sessionId: 't', messages: [user('u', 'x')] }));
  const blocks = new Map();
  for (const chunk of chunks) if (chunk.text !== undefined) blocks.set(chunk.index, (blocks.get(chunk.index) ?? '') + chunk.text);
  assert.deepEqual([...blocks.values()], ['think 1 more', '**agy 工具**\n- `ls -la`\n- `cat x`\n', 'think 2', 'answer']);
});

test('forced interjection cancels the turn but finishes as a normal stop', async () => {
  const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {}, ask: async () => undefined,
    getAgent: () => ({ session: { header: {} } }), cwdOf: () => '.' });
  const saved = [];
  adapter.save = async (_key, patch) => { saved.push(patch); };
  adapter.modelCache = models;
  let update, finishPrompt;
  const client = {
    onPermission: new Map(), onElicit: new Map(), subscribe(_id, listener) { update = listener; return () => {}; },
    notify(method) { if (method === 'session/cancel') finishPrompt({ stopReason: 'cancelled' }); },
    request(method) {
      if (method === 'session/prompt') return new Promise(resolve => { finishPrompt = resolve; });
      return Promise.resolve({});
    },
  };
  adapter.acquire = async () => client;
  adapter.open = async () => ({ id: 'temp' });
  adapter.close = async () => {};
  const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
  const run = Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', reasoningEffort: 'medium', sessionId: 't', messages: [user('u', 'x')] }));
  while (!adapter.interrupts.has('t')) await new Promise(resolve => setTimeout(resolve, 5));
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'half' } });
  assert.equal(adapter.interrupt('t'), false, 'not enabled for this session');
  adapter.interjecting.set('t', 'cancel');
  assert.equal(adapter.interrupt('t'), true);
  const chunks = await run;
  assert.equal(chunks.at(-1).type, 'finish');
  assert.equal(chunks.at(-1).reason.kind, 'stop');
  assert.deepEqual(saved.at(-1), { dirty: false, reply: 'half', steered: [] });
  assert.equal(adapter.interrupts.has('t'), false);
});

test('an interrupted turn with no committed reply still lets the session be reused', () => {
  const messages = [user('u1', 'first'), user('u2', 'second')];
  const plan = planPrompt(messages, { ids: ['u1'], last: 'first', dirty: false, reply: '' });
  assert.equal(plan.reuse, true);
  assert.equal(plan.text, 'second');
});

test('steer joins the running turn; a refused steer falls back to the queue', async () => {
  for (const refuse of [false, true]) {
    const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {}, ask: async () => undefined,
      getAgent: () => ({ session: { header: {} } }), cwdOf: () => '.' });
    const saved = [];
    adapter.save = async (_key, patch) => { saved.push(patch); };
    adapter.modelCache = models;
    let update, finishFirst, finishSecond, rejectSecond, prompts = 0;
    const client = {
      onPermission: new Map(), onElicit: new Map(), subscribe(_id, listener) { update = listener; return () => {}; },
      request(method) {
        if (method !== 'session/prompt') return Promise.resolve({});
        prompts += 1;
        if (prompts === 1) return new Promise(resolve => { finishFirst = resolve; });
        return new Promise((resolve, reject) => { finishSecond = resolve; rejectSecond = reject; });
      },
    };
    adapter.acquire = async () => client;
    adapter.open = async () => ({ id: 'temp' });
    adapter.close = async () => {};
    const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
    const run = Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', reasoningEffort: 'medium', sessionId: 't', messages: [user('u', 'x')] }));
    while (!adapter.turns.has('t')) await new Promise(resolve => setTimeout(resolve, 5));
    const message = user('u2', 'change course');
    assert.equal(adapter.steer('t', message), false, 'queue mode does not steer');
    adapter.interjecting.set('t', 'steer');
    assert.equal(adapter.steer('t', message), true);
    assert.equal(prompts, 2);
    if (refuse) {
      rejectSecond(new Error("Can't add this prompt"));
      await new Promise(resolve => setTimeout(resolve, 5));
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'first answer' } });
      finishFirst({ stopReason: 'end_turn', usage: { inputTokens: 5, outputTokens: 1 } });
    } else {
      finishFirst({ stopReason: 'end_turn', usage: { inputTokens: 5, outputTokens: 1 } });
      await new Promise(resolve => setTimeout(resolve, 5));
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'steered answer' } });
      finishSecond({ stopReason: 'end_turn', usage: { inputTokens: 9, outputTokens: 4 } });
    }
    const chunks = await run;
    assert.equal(chunks.at(-1).reason.kind, 'stop');
    assert.deepEqual(saved.at(-1).steered, refuse ? [] : ['u2']);
    assert.equal(chunks.find(chunk => chunk.type === 'usage').usage.outputTokens, refuse ? 1 : 5, 'a steered turn adds up the usage of both prompts');
  }
});

test('a message already steered into the previous turn is not sent again', () => {
  const messages = [user('u1', 'first'), assistant('a1', 'answer'), user('u2', 'steered')];
  const plan = planPrompt(messages, { ids: ['u1'], last: 'first', dirty: false, reply: 'answer', steered: ['u2'] });
  assert.equal(plan.steered, true);
  assert.equal(plan.text, '');
  const next = planPrompt(messages, { ids: ['u1'], last: 'first', dirty: false, reply: 'answer' });
  assert.equal(next.text, 'steered');
});

test('usage of the prompts in one steered turn is added field by field', () => {
  assert.deepEqual(addUsage({ inputTokens: 1, outputTokens: 2, thoughtTokens: 1 }, { inputTokens: 10, outputTokens: 20, cachedReadTokens: 5 }),
    { inputTokens: 11, outputTokens: 22, cachedReadTokens: 5, thoughtTokens: 1 });
  assert.equal(addUsage(undefined, undefined), undefined);
});

test('agy questions map to DSH question cards and back to form content', () => {
  const schema = { requestedSchema: { type: 'object', properties: {
    q1: { type: 'array', title: 'Fruits?', items: { anyOf: [{ const: '1', title: 'Apple' }, { const: '2', title: 'Pear' }] } },
    q1_other: { type: 'string', title: 'Other' },
    q2: { type: 'string', title: 'Dessert?', oneOf: [{ const: '1', title: 'Yes' }, { const: '2', title: 'No' }] },
    q2_other: { type: 'string', title: 'Other' },
  } } };
  const form = elicitationQuestions(schema);
  assert.deepEqual(form.questions.map(q => [q.id, q.question, q.multiSelect ?? false, q.options.map(o => o.label)]),
    [['q1', 'Fruits?', true, ['Apple', 'Pear']], ['q2', 'Dessert?', false, ['Yes', 'No']]]);
  assert.deepEqual(elicitationResult({ answers: [{ id: 'q1', selected: ['Apple', 'Pear'] }, { id: 'q2', selected: [], custom: 'later' }] }, form),
    { action: 'accept', content: { q1: ['1', '2'], q2_other: 'later' } });
  assert.deepEqual(elicitationResult({ answers: [{ id: 'q1', selected: [] }] }, form), { action: 'decline' });
  assert.equal(elicitationQuestions({ requestedSchema: { properties: {} } }), undefined);
});

test('file:// and spaced paths become DSH-clickable links, even when split across chunks', () => {
  const whole = 'a [x](file:///Users/logic/a%20b/c.png) b [y](/Users/l/Git Bash/d.md) c [z](https://e.com/f) d [w](file:///u/n.md#L3) [q](./r.md)';
  const want = 'a [x](</Users/logic/a b/c.png>) b [y](</Users/l/Git Bash/d.md>) c [z](https://e.com/f) d [w](/u/n.md#L3) [q](./r.md)';
  for (const size of [1, 3, 7, whole.length]) {
    const fixer = new LinkFixer();
    let out = '';
    for (let i = 0; i < whole.length; i += size) out += fixer.push(whole.slice(i, i + size));
    out += fixer.flush();
    assert.equal(out, want, `chunk size ${size}`);
  }
  const open = new LinkFixer();
  assert.equal(open.push('see [x](file:///a'), 'see [x');
  assert.equal(open.flush(), '](file:///a');
  assert.equal(new LinkFixer().push('arr[0](1\nnext'), 'arr[0](1\nnext');
});

test('agy update_steps is written to DSH as a todo/write snapshot, falling back to a checklist', async () => {
  for (const writable of [true, false]) {
    const written = [];
    const agent = { id: 'test', session: writable ? { header: {}, append: (type, data) => written.push([type, data]) } : { header: {} } };
    const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {}, ask: async () => undefined,
      getAgent: () => agent, cwdOf: () => '.' });
    adapter.save = async () => {};
    adapter.modelCache = models;
    const steps = [{ status: 'done', title: 'a' }, { status: 'in_progress', title: 'a' }, { status: 'weird', title: ' ' }];
    const client = {
      onPermission: new Map(), onElicit: new Map(), subscribe(_id, listener) { this.update = listener; return () => {}; },
      async request(method) {
        if (method === 'session/prompt') {
          this.update({ sessionUpdate: 'tool_call', toolCallId: 't', name: 'update_steps', kind: 'other', title: 'Run update_steps', status: 'in_progress', rawInput: { steps } });
          this.update({ sessionUpdate: 'tool_call_update', toolCallId: 't', name: 'update_steps', kind: 'other', status: 'completed', rawInput: { steps } });
          return { stopReason: 'end_turn' };
        }
        return {};
      },
    };
    adapter.acquire = async () => client;
    adapter.open = async () => ({ id: 'temp' });
    adapter.close = async () => {};
    const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
    const chunks = await Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', reasoningEffort: 'medium', sessionId: 'test', messages: [user('u', 'x')] }));
    const text = chunks.map(chunk => chunk.text ?? '').join('');
    if (writable) {
      assert.deepEqual(written, [['todo/write', { todos: [{ content: 'a', status: 'completed' }, { content: 'a (2)', status: 'in_progress' }, { content: '步骤 3', status: 'pending' }] }]]);
      assert.match(text, /任务清单已同步到 DSH 任务栏（1\/3 已完成，进行中：a \(2\)）/);
    } else {
      assert.match(text, /- 任务清单\n  - \[x\] a\n  - \[ \] ▶ a \(2\)/);
    }
  }
});

test('tool lines link files by absolute path, show commands, and render update_steps as a checklist', () => {
  assert.equal(describeTool({ kind: 'read', title: 'File ../../x/a.py', locations: [{ path: '/Users/l/Git Bash/a.py' }] }), '读取 [a.py](</Users/l/Git Bash/a.py>)');
  assert.equal(describeTool({ kind: 'edit', name: 'write_file', locations: [{ path: '/tmp/b.txt' }] }), '写入 [b.txt](/tmp/b.txt)');
  assert.equal(describeTool({ kind: 'edit', name: 'replace_file_content', locations: [{ path: '/tmp/b.txt' }] }), '修改 [b.txt](/tmp/b.txt)');
  assert.equal(describeTool({ kind: 'execute', title: 'ls', rawInput: { CommandLine: 'ls -la\necho `x`' } }), '`ls -la`');
  assert.equal(describeTool({ kind: 'other', title: 'Run manage_task' }), '`Run manage_task`');
  assert.equal(describeSteps({ name: 'update_steps', rawInput: { steps: [{ status: 'completed', title: 'a' }, { status: 'in_progress', title: 'b' }, { status: 'pending', title: 'c' }] } }),
    '- 任务清单\n  - [x] a\n  - [ ] ▶ b\n  - [ ] c');
  assert.equal(describeSteps({ name: 'read_file' }), undefined);
});

test('image-capable models are advertised and attached images reach agy as ACP image blocks', async () => {
  assert.deepEqual(modelModalities('gemini-4-neon'), ['text', 'image']);
  assert.deepEqual(modelModalities('claude-sonnet-5-5'), ['text', 'image']);
  assert.deepEqual(modelModalities('gpt-oss-120b'), ['text']);
  const ref = { attachmentId: 'sha256:x', mediaType: 'image/png', bytes: 3, width: 1, height: 1 };
  const withImage = { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'what is this' }, { type: 'image', attachment: ref }] };
  assert.deepEqual(planPrompt([withImage]).images, [ref]);
  assert.equal(planPrompt([user('u2', 'plain')]).images, undefined);
  let requestedTarget;
  const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {}, ask: async () => undefined,
    getAgent: () => ({ session: { header: {} } }), cwdOf: () => '.',
    attachments: () => ({ readImageRequest: async (_ref, target) => { requestedTarget = target; return { data: new Uint8Array([1, 2, 3]), mediaType: 'image/png' }; } }) });
  assert.deepEqual(adapter.imageRequestTarget('agy', 'gemini-4-neon', ref), { width: 1, height: 1, maxImageBytes: 3, imageTargetBytes: 3 });
  adapter.save = async () => {};
  adapter.modelCache = models;
  let sent;
  adapter.acquire = async () => ({ onPermission: new Map(), onElicit: new Map(), subscribe: () => () => {},
    async request(method, params) { if (method === 'session/prompt') { sent = params.prompt; return { stopReason: 'end_turn' }; } return {}; } });
  adapter.open = async () => ({ id: 'temp' });
  adapter.close = async () => {};
  const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
  await Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', sessionId: 'img', messages: [withImage] }));
  assert.deepEqual(requestedTarget, { width: 1, height: 1, maxImageBytes: 3, imageTargetBytes: 3 });
  assert.deepEqual(sent, [{ type: 'text', text: 'what is this' }, { type: 'image', data: 'AQID', mimeType: 'image/png' }]);
});

test('a stopped or failed turn keeps the same agy session; a multi-block answer is not mistaken for a changed history', () => {
  const first = user('u1', 'do it');
  const cursor = planPrompt([first]).cursor;
  const stopped = { ...cursor, partial: true, dirty: false, reply: undefined };
  // Stopped, DSH kept the partial answer, user sent a follow-up: only the follow-up goes to the same session.
  const withPartial = planPrompt([first, assistant('a1', 'half done'), user('u2', 'continue')], stopped);
  assert.deepEqual([withPartial.reuse, withPartial.text], [true, 'continue']);
  // Stopped with nothing committed.
  const bare = planPrompt([first, user('u2', 'continue')], stopped);
  assert.deepEqual([bare.reuse, bare.text], [true, 'continue']);
  // The same request again after a failure goes into the same session once more.
  const retry = planPrompt([first], stopped);
  assert.deepEqual([retry.reuse, retry.text], [true, 'do it']);
  // A crash mid-turn (still dirty) still rebuilds, and an edited history still rebuilds.
  assert.equal(planPrompt([first, user('u2', 'continue')], { ...cursor, dirty: true }).reuse, false);
  assert.equal(planPrompt([user('x1', 'other'), user('u2', 'continue')], stopped).reuse, false);
  // DSH joins answer blocks with a newline; agy's text streamed without one.
  const multi = planPrompt([first, { id: 'a1', role: 'assistant', source: { kind: 'assistant' }, content: [{ type: 'text', text: 'part one' }, { type: 'reasoning', text: 'x' }, { type: 'text', text: 'part two' }] }, user('u2', 'next')], { ...cursor, reply: 'part onepart two' });
  assert.deepEqual([multi.reuse, multi.text], [true, 'next']);
});

for (const how of ['abort', 'error']) test(`after a ${how}, the record keeps the agy session for the next message`, async () => {
  const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {}, ask: async () => undefined,
    getAgent: () => ({ session: { header: {} } }), cwdOf: () => '.' });
  adapter.save = async function (key, patch) { this.records.set(key, { ...this.records.get(key), ...patch }); };
  adapter.modelCache = models;
  const controller = new AbortController();
  adapter.acquire = async () => ({ onPermission: new Map(), onElicit: new Map(), subscribe: () => () => {}, async dispose() {},
    async request(method) {
      if (method !== 'session/prompt') return {};
      if (how === 'abort') { controller.abort(); return { stopReason: 'cancelled' }; }
      throw new Error('network down');
    } });
  adapter.open = async () => ({ id: 'agy-session' });
  adapter.close = async () => {};
  const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
  const chunks = await Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', sessionId: 'k', signal: controller.signal, messages: [user('u1', 'work')] }));
  assert.notEqual(chunks.at(-1).reason.kind, 'stop');
  const record = adapter.records.get('k');
  assert.deepEqual([record.dirty, record.partial, record.sessionId], [false, true, 'agy-session']);
  assert.equal(planPrompt([user('u1', 'work'), assistant('a1', 'part'), user('u2', 'go on')], record).reuse, true);
});

test('DSH is told never to retry agy requests automatically', () => {
  const policy = new AgyAdapter({ directory: '.', settings: {}, records: {} }).providerRetryPolicy('agy');
  assert.equal(policy.mode, 'normal');
  assert.equal(policy.maxRetries, 0);
});

test('after a turn that ended with nothing to send (all steered), DSH commits an empty assistant and the session is still reused', () => {
  const messages = [user('u1', 'first'), assistant('a1', 'answer'), user('u2', 'steered one')];
  const old = { ...planPrompt([user('u1', 'first')]).cursor, reply: 'answer', steered: ['u2'] };
  const fast = planPrompt(messages, old);
  assert.equal(fast.steered, true);
  // The adapter then stores reply '' with the new cursor; DSH commits an empty assistant message.
  const stored = { ...fast.cursor, reply: '', dirty: false };
  const empty = { id: 'a2', role: 'assistant', source: { kind: 'assistant' }, content: [] };
  for (const history of [[...messages, empty, user('u3', 'next')], [...messages, user('u3', 'next')]]) {
    const next = planPrompt(history, stored);
    assert.deepEqual([next.reuse, next.text], [true, 'next']);
  }
});

test('hook context attached to an already steered message does not become a prompt of its own', () => {
  const messages = [user('u1', 'first'), assistant('a1', 'answer'), user('u2', 'steered one'), user('h2', 'hook for u2', 'hooks-codex')];
  const old = { ...planPrompt([user('u1', 'first')]).cursor, reply: 'answer', steered: ['u2'] };
  assert.equal(planPrompt(messages, old).steered, true);
  const later = planPrompt([...messages, user('u3', 'next'), user('h3', 'hook for u3', 'hooks-codex')], old);
  assert.deepEqual([later.reuse, later.text], [true, 'next\n\nhook for u3']);
});

test('a message that never reached agy leaves the cursor as it was, so the same session sends it next time', async () => {
  const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {}, ask: async () => undefined,
    getAgent: () => ({ session: { header: {} } }), cwdOf: () => '.', attachments: () => ({ readImageRequest: async () => { throw new Error('disk gone'); } }) });
  adapter.save = async function (key, patch) { this.records.set(key, { ...this.records.get(key), ...patch }); };
  adapter.modelCache = models;
  const first = user('u1', 'hello');
  const cursor = planPrompt([first]).cursor;
  adapter.records.set('k', { ...cursor, sessionId: 'agy-session', cwd: '.', executable: adapter.binary(), dirty: false, reply: 'hi' });
  let prompted = false;
  adapter.acquire = async () => ({ onPermission: new Map(), onElicit: new Map(), subscribe: () => () => {}, async dispose() {},
    async request(method) { if (method === 'session/prompt') prompted = true; return {}; } });
  adapter.open = async () => ({ id: 'agy-session' });
  adapter.close = async () => {};
  const ref = { attachmentId: 'sha256:x', mediaType: 'image/png', bytes: 3, width: 1, height: 1 };
  const withImage = { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'look' }, { type: 'image', attachment: ref }] };
  const messages = [first, assistant('a1', 'hi'), withImage];
  const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
  const chunks = await Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', sessionId: 'k', messages }));
  assert.equal(prompted, false);
  assert.equal(chunks.at(-1).reason.kind, 'error');
  const record = adapter.records.get('k');
  assert.deepEqual([record.dirty, record.partial, record.reply], [false, undefined, 'hi']);
  const next = planPrompt(messages, record);
  assert.deepEqual([next.reuse, next.text], [true, 'look']);
});

test('only hook context is dropped after a steered message; other injected messages still go through', () => {
  const old = { ...planPrompt([user('u1', 'first')]).cursor, reply: 'answer', steered: ['u2'] };
  const messages = [user('u1', 'first'), assistant('a1', 'answer'), user('u2', 'steered'), user('s1', 'scheduled reminder', 'schedule')];
  assert.deepEqual([planPrompt(messages, old).reuse, planPrompt(messages, old).text], [true, 'scheduled reminder']);
});

test('an image-only message after a rebuild still carries the replayed history', () => {
  const ref = { attachmentId: 'sha256:y', mediaType: 'image/png', bytes: 1, width: 1, height: 1 };
  const onlyImage = { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'image', attachment: ref }] };
  const plan = planPrompt([user('u1', 'context'), assistant('a1', 'ok'), onlyImage], undefined);
  assert.match(plan.text, /context/);
  assert.deepEqual(plan.images, [ref]);
});

test('DSH-internal injections never reach agy; the human and other plugins\' injections still do', () => {
  const messages = [
    user('u1', 'real question'),
    user('r1', '<system-reminder>\nCurrent working directory: /x\n</system-reminder>', 'runtime-context'),
    user('s1', 'The available skill catalog changed.\n<available_skills>- a</available_skills>', 'skill-catalog'),
    user('i1', 'Instructions from AGENTS.md', 'agent-instructions'),
    user('w1', '<system-reminder>The following workspace instructions...</system-reminder>', 'some-new-dsh-kind'),
    user('h1', '[ShiyuMemory] recall card', 'hooks-codex'),
  ];
  const plan = planPrompt(messages);
  assert.equal(plan.text, 'real question\n\n[ShiyuMemory] recall card');
  const replay = planPrompt([...messages.slice(0, 5), assistant('a1', 'answer'), user('u9', 'follow-up')]);
  assert.match(replay.text, /real question[\s\S]*answer[\s\S]*follow-up/);
  assert.doesNotMatch(replay.text, /system-reminder|available_skills|AGENTS\.md|skill catalog/);
  // The human's own text is never filtered, even when it mentions these things.
  assert.equal(planPrompt([user('u2', 'what is a <system-reminder> tag?')]).text, 'what is a <system-reminder> tag?');
});

function rebuildHarness(record) {
  const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {}, ask: async () => undefined,
    getAgent: () => ({ session: { header: {} } }), cwdOf: () => '.' });
  adapter.save = async function (key, patch) { this.records.set(key, { ...this.records.get(key), ...patch }); };
  adapter.modelCache = models;
  const opens = [];
  let update;
  adapter.acquire = async () => ({ onPermission: new Map(), onElicit: new Map(), subscribe: (_id, listener) => { update = listener; return () => {}; }, async dispose() {},
    async request(method) {
      if (method === 'session/prompt') { update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } }); return { stopReason: 'end_turn' }; }
      return {};
    } });
  adapter.open = async (_client, _cwd, _record, reuse) => { opens.push(reuse); return opens.reduce((n, r) => n + (r ? 0 : 1), 0) && opens.at(-1) === false ? { id: 'new-session' } : { id: 'agy-session' }; };
  adapter.close = async () => {};
  const first = user('u1', 'hello');
  adapter.records.set('k', { ...planPrompt([first]).cursor, sessionId: 'agy-session', cwd: '.', executable: adapter.binary(), dirty: false, reply: 'hi', ...record });
  const run = async messages => {
    const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
    return Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', sessionId: 'k', messages }));
  };
  return { adapter, opens, run, messages: [first, assistant('a1', 'hi'), user('u2', 'next')] };
}

test('a broken link never creates an agy session by itself; the user confirms the rebuild first', async () => {
  for (const [record, messages] of [
    [{ dirty: true }, undefined],
    [{ cwd: '/elsewhere' }, undefined],
    [{}, ['rewritten']],
  ]) {
    const h = rebuildHarness(record);
    const sent = messages ? [user('u1', 'hello'), assistant('a1', 'a different answer'), user('u2', 'next')] : h.messages;
    const chunks = await h.run(sent);
    assert.equal(chunks.at(-1).reason.kind, 'error');
    assert.match(chunks.at(-1).reason.failure.message, /链接已损坏.*重建对话/);
    assert.equal(h.opens.length, 0);
    assert.ok(h.adapter.linkState('k').broken);
    assert.equal(h.adapter.linkState('k').approved, false);
    // Confirming rebuilds once, in a new session with the history replayed, and clears the flags.
    await h.adapter.approveRebuild('k');
    const again = await h.run(sent);
    assert.equal(again.at(-1).reason.kind, 'stop');
    assert.deepEqual(h.opens, [false]);
    assert.deepEqual([h.adapter.linkState('k').broken, h.adapter.linkState('k').approved, h.adapter.records.get('k').sessionId], [null, false, 'new-session']);
  }
});

test('an agy session that has disappeared is reported, not replaced; DSH background requests never open one', async () => {
  const h = rebuildHarness({});
  h.adapter.open = async () => null;
  const chunks = await h.run(h.messages);
  assert.equal(chunks.at(-1).reason.kind, 'error');
  assert.match(h.adapter.linkState('k').broken, /找不到/);
  const prepared = await h.adapter.prepareCall('agy', 'gemini-4-neon');
  let acquired = false;
  h.adapter.acquire = async () => { acquired = true; };
  const titled = await Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', purpose: 'title', messages: [user('u1', 'hello')] }));
  assert.equal(titled.at(-1).reason.kind, 'error');
  assert.equal(acquired, false);
});

test('dsh-advisor alias runs in a fresh plan-mode session without main-session side effects', async () => {
  const appended = [];
  const agent = { id: 'main', session: { header: {}, append: (...args) => appended.push(args) } };
  const askAgents = [];
  const opens = [];
  const closed = [];
  const calls = [];
  let update;
  const adapter = new AgyAdapter({
    directory: '.', settings: { showToolActivity: true }, records: {},
    getAgent: id => { assert.equal(id, 'main'); return agent; },
    cwdOf: who => { assert.equal(who, agent); return 'E:/work'; },
    ask: async who => { askAgents.push(who); return undefined; },
    askUser: async () => { throw new Error('advisor must not ask the user'); },
  });
  adapter.modelCache = models;
  adapter.records.set('main', { sentinel: true });
  adapter.save = async (key) => { throw new Error('advisor must not save ' + key); };
  const permissions = [];
  const client = {
    sessionInfo: new Map(), onPermission: new Map(), onElicit: new Map(),
    subscribe(_id, listener) { update = listener; return () => {}; },
    async request(method, params) {
      calls.push([method, params]);
      if (method !== 'session/prompt') return {};
      update({ sessionUpdate: 'tool_call', toolCallId: 'steps', name: 'update_steps', title: 'Run update_steps', status: 'in_progress', rawInput: { steps: [{ status: 'in_progress', title: 'review' }] } });
      const permission = client.onPermission.get(params.sessionId);
      assert.equal(typeof permission, 'function');
      permissions.push(await permission({
        toolCall: { toolCallId: 'edit', title: 'Write file', name: 'write_file', rawInput: { Path: 'a.txt' } },
        options: [{ kind: 'reject_once', optionId: 'deny' }, { kind: 'allow_once', optionId: 'allow' }],
      }));
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '建议：先补回归测试。' } });
      return { stopReason: 'end_turn' };
    },
  };
  // The real open() returns the ACP modes; plan is offered for an advisory session.
  adapter.open = async (_client, cwd, record, reuse) => { opens.push({ cwd, record, reuse }); return { id: 'review-session', model: 'gemini-4-neon-medium', modes: ['default', 'plan'] }; };
  adapter.close = async (_client, id) => { closed.push(id); };
  adapter.acquire = async () => client;
  // Real dsh-advisor payload: one synthetic user message with no source. It embeds DSH system text
  // that the bridge's main-conversation filter would normally reject as DSH framing.
  const payloadText = '<transcript>\n<system-reminder>Current working directory: E:/work</system-reminder>\nUser: 请复核这份结论。\n</transcript>';
  const reviewPayload = { role: 'user', content: [{ type: 'text', text: payloadText }] };
  const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
  const chunks = await Array.fromAsync(prepared.stream({
    model: 'gemini-4-neon', reasoningEffort: 'medium', sessionId: 'main:advisor', signal: new AbortController().signal,
    system: '你是独立顾问。只给建议，不改文件。',
    messages: [reviewPayload],
  }));
  const prompt = calls.find(([method]) => method === 'session/prompt');
  assert.ok(prompt, 'the review reaches agy via session/prompt');
  const promptText = prompt[1].prompt.map(block => block.text ?? '').join('');
  assert.match(promptText, /^\[任务指令\]\n你是独立顾问。只给建议，不改文件。\n\[\/任务指令\]\n\nUser:\n<transcript>\n<system-reminder>Current working directory: E:\/work<\/system-reminder>[\s\S]*请复核这份结论。[\s\S]*<\/transcript>$/);
  assert.deepEqual(reviewPayload, { role: 'user', content: [{ type: 'text', text: payloadText }] }, 'caller payload is not mutated');
  assert.deepEqual(calls.map(([method]) => method), ['session/set_mode', 'session/prompt']);
  assert.deepEqual(calls[0][1], { sessionId: 'review-session', modeId: 'plan' });
  assert.deepEqual(opens, [{ cwd: 'E:/work', record: undefined, reuse: false }]);
  assert.deepEqual(closed, ['review-session']);
  assert.deepEqual(permissions, [{ outcome: 'selected', optionId: 'deny' }]);
  assert.deepEqual(askAgents, [undefined]);
  assert.deepEqual(appended, [], 'advisor todos never touch the main session');
  assert.deepEqual(adapter.records.get('main'), { sentinel: true });
  assert.equal(adapter.records.has('main:advisor'), false);
  assert.equal(adapter.active.size, 0);
  assert.equal(chunks.filter(chunk => chunk.type === 'text-delta').map(chunk => chunk.text).join(''), '建议：先补回归测试。');
  assert.equal(chunks.at(-1).reason.kind, 'stop');
});

test('an advisor alias without its owning conversation still fails closed before creating a session', async () => {
  for (const sessionId of ['ghost:advisor', 'ghost']) {
    const adapter = new AgyAdapter({ directory: '.', settings: {}, records: {}, getAgent: () => undefined, cwdOf: () => { throw new Error('must not read cwd'); } });
    adapter.modelCache = models;
    let acquired = false;
    adapter.acquire = async () => { acquired = true; throw new Error('must not acquire'); };
    const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
    const chunks = await Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', reasoningEffort: 'medium', sessionId, messages: [user('u', 'hello')] }));
    assert.equal(chunks.at(-1).reason.kind, 'error');
    assert.equal(chunks.at(-1).reason.failure.message, '无法找到对应的 DSH 会话工作目录。');
    assert.equal(acquired, false);
  }
});

test('a healthy session is continued without any rebuild prompt', async () => {
  const h = rebuildHarness({});
  const chunks = await h.run(h.messages);
  assert.equal(chunks.at(-1).reason.kind, 'stop');
  assert.deepEqual(h.opens, [true]);
  assert.equal(h.adapter.linkState('k').broken, null);
});

test('agy finishing with its own executor error is a failed turn, not an answer, and is retried in place', async () => {
  const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {}, ask: async () => undefined,
    getAgent: () => ({ session: { header: {} } }), cwdOf: () => '.' });
  adapter.save = async function (key, patch) { this.records.set(key, { ...this.records.get(key), ...patch }); };
  adapter.modelCache = models;
  let update;
  adapter.acquire = async () => ({ onPermission: new Map(), onElicit: new Map(), subscribe: (_id, listener) => { update = listener; return () => {}; }, async dispose() {},
    async request(method) {
      if (method === 'session/prompt') {
        update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '\n⚠ failed to construct executor: unknown model key MODEL_PLACEHOLDER_M532: model not found\n' } });
        return { stopReason: 'end_turn' };
      }
      return {};
    } });
  adapter.open = async () => ({ id: 'agy-session' });
  adapter.close = async () => {};
  const first = user('u1', 'hello');
  adapter.records.set('k', { ...planPrompt([first]).cursor, sessionId: 'agy-session', cwd: '.', executable: adapter.binary(), dirty: false, reply: 'hi' });
  const prepared = await adapter.prepareCall('agy', 'gemini-4-neon');
  const messages = [first, assistant('a1', 'hi'), user('u2', 'go on')];
  const chunks = await Array.fromAsync(prepared.stream({ model: 'gemini-4-neon', sessionId: 'k', messages }));
  const reason = chunks.at(-1).reason;
  assert.equal(reason.kind, 'error');
  assert.match(reason.failure.message, /agy 自己报错.*MODEL_PLACEHOLDER_M532.*模型.*服务端/s);
  // The same session is kept and the unanswered message is resendable.
  const record = adapter.records.get('k');
  assert.deepEqual([record.sessionId, record.dirty, record.partial, record.reply], ['agy-session', false, true, undefined]);
  assert.deepEqual([planPrompt(messages, record).reuse, planPrompt(messages, record).text], [true, 'go on']);
});

test('extractTier reads subscription plan metadata from ACP _meta and adapter persists it', async () => {
  assert.deepEqual(extractTier({ _meta: { antigravity: { tier: { name: 'Google AI Pro', id: 'g1-pro-tier' } } } }), { name: 'Google AI Pro', id: 'g1-pro-tier' });
  assert.deepEqual(extractTier({ _meta: { antigravity: { tier: 'Google AI Ultra' } } }), { name: 'Google AI Ultra', id: null });
  assert.equal(extractTier({ _meta: { antigravity: { tier: true } } }), null);
  assert.equal(extractTier({}), null);
  const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {}, tier: { name: 'Google AI Pro', id: 'g1-pro-tier' } });
  assert.equal(adapter.tier?.name, 'Google AI Pro');
  let acquired = 0;
  adapter.acquire = async () => { acquired++; throw new Error('should not acquire while cached'); };
  assert.equal((await adapter.refreshTier({ force: false }))?.name, 'Google AI Pro');
  assert.equal(acquired, 0);
  await adapter.configure({ executable: '/custom/agy', showToolActivity: true, hiddenModels: [] }, async () => {});
  assert.equal(adapter.tier, null);
});

test('refreshTier verifies cached auth before authenticate and updates on force refresh', async () => {
  const calls = [];
  let authed = false;
  let remoteTier = { name: 'Google AI Pro', id: 'g1-pro-tier' };
  const fakeClient = {
    capabilities: { _meta: { antigravity: { tier: true } } },
    authMethods: [{ id: 'oauth-personal' }, { id: 'gemini-api-key' }],
    async request(method, params) {
      calls.push([method, params]);
      if (method === 'session/list') {
        if (!authed) throw Object.assign(new Error('Authentication required'), { rpcCode: -32000 });
        return { sessions: [] };
      }
      if (method === 'authenticate') {
        return { _meta: { antigravity: { tier: remoteTier } } };
      }
      return {};
    },
  };
  const adapter = new AgyAdapter({ directory: '.', settings: { showToolActivity: true }, records: {} });
  adapter.acquire = async () => fakeClient;
  adapter.recordTier = function (tier) { this.tier = { ...tier, executable: this.binary(), updatedAt: 123 }; };

  // Unauthenticated auto-probe stops at session/list and never invokes authenticate.
  assert.equal(await adapter.refreshTier({ force: false }), null);
  assert.deepEqual(calls, [['session/list', {}]]);

  // Force refresh once logged in fetches Google AI Pro and caches it.
  authed = true;
  assert.equal((await adapter.refreshTier({ force: true }))?.name, 'Google AI Pro');
  assert.deepEqual(calls.slice(1), [['session/list', {}], ['authenticate', { methodId: 'oauth-personal' }]]);

  // Subsequent non-force calls skip ACP completely.
  assert.equal((await adapter.refreshTier({ force: false }))?.name, 'Google AI Pro');
  assert.equal(calls.length, 3);

  // Force refresh picks up an upgraded subscription plan.
  remoteTier = { name: 'Google AI Ultra', id: 'g1-ultra-tier' };
  assert.equal((await adapter.refreshTier({ force: true }))?.name, 'Google AI Ultra');
  assert.equal(calls.length, 5);
});
