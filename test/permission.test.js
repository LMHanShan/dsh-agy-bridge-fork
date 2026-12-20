import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { approvalDecision, createPermissionBridge, dshAttachmentsDir, resolveRootParentAgent } from '../permission.js';

// Keep the suite hermetic: the host shell may export DSH_AGY_SUBAGENT_BUBBLE=1.
delete process.env.DSH_AGY_SUBAGENT_BUBBLE;

const allow = { optionId: 'allow', name: 'Allow', kind: 'allow_once' };
const deny = { optionId: 'deny', name: 'Deny', kind: 'reject_once' };
const always = { optionId: 'always', name: 'Always allow this', kind: 'allow_always' };
const never = { optionId: 'never', name: 'Always deny this', kind: 'reject_always' };
const session = { header: {} };
const agent = { session };
const normal = { title: 'Read file', detail: 'notes.txt', options: [allow, deny] };
const signal = () => new AbortController().signal;
const selected = optionId => ({ outcome: 'selected', optionId });

function fixture({ preset = 'workspace-write', policy = 'ask', native = () => 'rejected', questions, agents, timeout, getSettings } = {}) {
  let listener;
  const requests = [];
  const approval = { request(req) { requests.push(req); return listener(req, () => native(req)); } };
  const services = { approval, userQuestions: questions && { ask: questions }, agents: agents && { get: agents }, permissionPresets: {
    current: () => preset, resolve: () => ({ approval: policy }),
  } };
  const opts = getSettings ? { timeoutMs: timeout, getSettings } : timeout;
  const bridge = createPermissionBridge({ on: (_event, handler) => { listener = handler; }, get: key => services[key] }, opts);
  return { bridge, requests, listener };
}

test('explicit Full access selects allow_once and announces it, never allow_always', async () => {
  const { bridge, requests } = fixture({ preset: 'danger-full-access', policy: 'never' });
  const result = await bridge(agent, { ...normal, options: [always, deny, allow] }, signal());
  assert.deepEqual(result.response, selected('allow'));
  assert.match(result.notice, /全权限预设：已自动允许 Read file/);
  assert.equal(requests.length, 0);
  assert.deepEqual((await bridge(agent, { ...normal, options: [always, deny] }, signal())).response, selected('deny'));
});

test('other never policy is not Full access; ordinary Ask and Auto use native approval', async () => {
  for (const preset of ['workspace-write', 'auto', 'custom']) {
    const { bridge, requests } = fixture({ preset, native: () => preset === 'custom' ? 'rejected' : 'allowed-once' });
    assert.deepEqual((await bridge(agent, normal, signal())).response, selected(preset === 'custom' ? 'deny' : 'allow'));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].agent, agent);
    assert.equal(requests[0].callId, undefined);
    assert.match(requests[0].reason, /Read file.*notes\.txt/);
  }
});

test('rejection, cancellation, unavailable, timeout and missing options fail closed', async () => {
  for (const outcome of ['rejected', 'cancelled', 'unavailable', 'anything-else']) {
    assert.deepEqual(approvalDecision(outcome, [allow, deny]), selected('deny'));
  }
  assert.deepEqual(approvalDecision('allowed-once', [always, deny]), selected('deny'));
  assert.deepEqual(approvalDecision('rejected', [allow, never]), { outcome: 'cancelled' });
  const { bridge } = fixture({ timeout: 1, native: async () => { await new Promise(resolve => setTimeout(resolve, 10)); return 'allowed-once'; } });
  assert.deepEqual((await bridge(agent, normal, signal())).response, selected('deny'));
  assert.deepEqual((await bridge(agent, normal, AbortSignal.abort())).response, { outcome: 'cancelled' });
  assert.deepEqual((await bridge(undefined, normal, signal())).response, selected('deny'));
  // A subagent request without workspace facts, and with the bubble switch off, still fails closed.
  assert.deepEqual((await bridge({ session: { header: { origin: 'subagent' } } }, normal, signal())).response, selected('deny'));
});

test('extended waterfall preserves exact choices; free text and unknown labels never approve', async () => {
  for (const [option, custom, expected] of [[always.name, '', 'always'], [never.name, '', 'never'], [allow.name, 'Authorize me', 'deny'], ['No such option', '', 'deny']]) {
    const { bridge, listener, requests } = fixture({
      native: () => { throw new Error('Extended ACP options should not use the two-button card'); },
      questions: ({ questions }) => {
        assert.deepEqual(questions[0].options.map(row => row.label), [allow.name, deny.name, always.name, never.name]);
        return { answers: [{ id: questions[0].id, selected: [option], custom }] };
      },
    });
    // The extra answerer does not claim unrelated native tool approvals.
    assert.equal(await listener({ agent }, () => 'allowed-once'), 'allowed-once');
    const { response } = await bridge(agent, { ...normal, options: [allow, deny, always, never] }, signal());
    assert.deepEqual(response, selected(expected));
    assert.equal(requests.length, 1);
  }
});

test('auto-approve preset skips extended question-card intercept so 3/4-option requests reach the gate waterfall', async () => {
  const asked = [];
  const { bridge, requests } = fixture({
    preset: 'auto-approve',
    native: () => 'allowed-once',
    questions: request => { asked.push(request); return { answers: [] }; },
  });
  const result = await bridge(agent, { ...normal, options: [allow, deny, always] }, signal());
  assert.deepEqual(result.response, selected('allow'));
  assert.equal(requests.length, 1);
  assert.equal(asked.length, 0);

  const denied = fixture({
    preset: 'auto-approve',
    native: () => 'rejected',
    questions: request => { asked.push(request); return { answers: [] }; },
  });
  assert.deepEqual((await denied.bridge(agent, { ...normal, options: [allow, deny, always, never] }, signal())).response, selected('deny'));
  assert.equal(asked.length, 0);
});

// --- Subagent gateway -------------------------------------------------------
const workspace = process.cwd();
const rootParent = { id: 'parent-1', session: { header: { origin: 'main' } } };
const childAgent = (id = 'child-0001', parentSession = 'parent-1') => ({ id, session: { header: { origin: 'subagent', parentSession } } });
const pushCall = {
  title: 'Push', detail: 'git push origin main', options: [allow, deny, always], cwd: workspace,
  toolCall: { kind: 'execute', rawInput: { CommandLine: 'git push origin main' } },
};

test('subagent workspace-local reads, writes and read-only queries are allowed once (Tier 1)', async () => {
  const asked = [];
  const { bridge, requests } = fixture({ agents: () => rootParent, questions: request => { asked.push(request); return { answers: [] }; } });
  const cases = [
    { title: 'Read notes', detail: 'notes.txt', toolCall: { kind: 'read', name: 'read_file', locations: [{ path: path.join(workspace, 'notes.txt') }] } },
    { title: 'Write notes', detail: 'notes.txt', toolCall: { kind: 'edit', name: 'write_file', locations: [{ path: path.join(workspace, 'sub', 'notes.txt') }], rawInput: { TargetFile: path.join(workspace, 'sub', 'notes.txt') } } },
    { title: 'List', detail: 'ls -la', toolCall: { kind: 'execute', rawInput: { CommandLine: 'ls -la' } } },
    { title: 'Steps', detail: 'update_steps', toolCall: { kind: 'other', name: 'update_steps' } },
  ];
  for (const item of cases) {
    const result = await bridge(childAgent(), { ...item, options: [allow, deny], cwd: workspace }, signal());
    assert.deepEqual(result.response, selected('allow'), item.title);
    assert.equal(result.auto, true);
  }
  assert.equal(asked.length, 0);
  assert.equal(requests.length, 0);
});

test('subagent paths normalizing outside the workspace never reach Tier 1', async () => {
  const { bridge } = fixture();
  const escaping = {
    title: 'Read outside', detail: '../secret.txt', options: [allow, deny], cwd: workspace,
    toolCall: { kind: 'read', name: 'read_file', locations: [{ path: path.join(workspace, '..', 'secret.txt') }] },
  };
  const result = await bridge(childAgent(), escaping, signal());
  assert.deepEqual(result.response, selected('deny'));
  assert.match(result.notice, /冒泡未启用/);
});

test('subagent credentials, force push, hard reset and out-of-workspace deletes are hard-denied (Tier 3)', async () => {
  const asked = [];
  const { bridge, requests } = fixture({ agents: () => rootParent, questions: request => { asked.push(request); return { answers: [] }; } });
  process.env.DSH_AGY_SUBAGENT_BUBBLE = '1';
  try {
    const outside = path.join(path.dirname(workspace), 'outside');
    const cases = [
      { title: 'Read key', detail: 'id_ed25519', toolCall: { kind: 'read', locations: [{ path: path.join(os.homedir(), '.ssh', 'id_ed25519') }] } },
      { title: 'Read env', detail: '.env', toolCall: { kind: 'read', locations: [{ path: path.join(workspace, '.env') }] } },
      { title: 'Read pem', detail: 'cert.pem', toolCall: { kind: 'read', locations: [{ path: path.join(workspace, 'certs', 'cert.pem') }] } },
      { title: 'Force push', detail: 'git push --force', toolCall: { kind: 'execute', rawInput: { CommandLine: 'git push --force origin main' } } },
      { title: 'Hard reset', detail: 'git reset --hard', toolCall: { kind: 'execute', rawInput: { CommandLine: 'git reset --hard HEAD~3' } } },
      { title: 'Delete outside', detail: 'rm', toolCall: { kind: 'execute', rawInput: { CommandLine: `rm -rf ${outside}` } } },
      { title: 'Delete outside', detail: 'Remove-Item', toolCall: { kind: 'execute', rawInput: { CommandLine: `Remove-Item -Recurse -Force ${outside}` } } },
    ];
    for (const item of cases) {
      const result = await bridge(childAgent(), { ...item, options: [allow, deny], cwd: workspace }, signal());
      assert.deepEqual(result.response, selected('deny'), item.title);
      assert.match(result.notice, /硬拦截/, item.title);
    }
    // Tier 3 wins even with the bubble switch on: nothing reaches the parent card.
    assert.equal(asked.length, 0);
    assert.equal(requests.length, 0);
  } finally { delete process.env.DSH_AGY_SUBAGENT_BUBBLE; }
});

test('subagent out-of-workspace requests bubble to the root parent when the switch is on (Tier 2)', async () => {
  process.env.DSH_AGY_SUBAGENT_BUBBLE = '1';
  try {
    const asked = [];
    const { bridge, requests } = fixture({
      agents: id => id === 'parent-1' ? rootParent : undefined,
      questions: request => { asked.push(request); return { answers: [{ id: request.questions[0].id, selected: [allow.name] }] }; },
    });
    const approved = await bridge(childAgent('child-abcd1234'), pushCall, signal());
    assert.deepEqual(approved.response, selected('allow'));
    assert.match(approved.notice, /已由父会话批准/);
    assert.equal(asked.length, 1);
    // The card belongs to the root parent session, not to the subagent.
    assert.equal(asked[0].agent, rootParent);
    assert.match(asked[0].questions[0].question, /^\[子代理 child-ab\] agy 请求出沙箱执行：Push$/);
    // allow_always never reaches the parent: a subagent cannot persist a wider grant.
    assert.deepEqual(asked[0].questions[0].options.map(row => row.label), [allow.name, deny.name]);
    assert.equal(requests.length, 0);

    const denied = fixture({
      agents: id => id === 'parent-1' ? rootParent : undefined,
      questions: request => ({ answers: [{ id: request.questions[0].id, selected: [deny.name] }] }),
    });
    assert.deepEqual((await denied.bridge(childAgent(), pushCall, signal())).response, selected('deny'));

    // No reachable root parent -> fail closed, no card at all.
    const orphan = fixture({ questions: request => { asked.push(request); return { answers: [] }; } });
    assert.deepEqual((await orphan.bridge(childAgent(), pushCall, signal())).response, selected('deny'));
    assert.equal(asked.length, 1);
  } finally { delete process.env.DSH_AGY_SUBAGENT_BUBBLE; }
});

test('subagent out-of-workspace requests fail closed while the switch is off, and on card failure', async () => {
  delete process.env.DSH_AGY_SUBAGENT_BUBBLE;
  const asked = [];
  const off = fixture({ agents: () => rootParent, questions: request => { asked.push(request); return { answers: [] }; } });
  const result = await off.bridge(childAgent(), pushCall, signal());
  assert.deepEqual(result.response, selected('deny'));
  assert.match(result.notice, /冒泡未启用/);
  assert.equal(asked.length, 0);

  process.env.DSH_AGY_SUBAGENT_BUBBLE = '1';
  try {
    const throwing = fixture({ agents: () => rootParent, questions: () => { throw new Error('no card'); } });
    assert.deepEqual((await throwing.bridge(childAgent(), pushCall, signal())).response, selected('deny'));
    const timingOut = fixture({
      agents: () => rootParent,
      questions: ({ signal: cardSignal }) => new Promise((_resolve, reject) => cardSignal.addEventListener('abort', () => reject(new Error('timeout')))),
      timeout: 5,
    });
    assert.deepEqual((await timingOut.bridge(childAgent(), pushCall, signal())).response, selected('deny'));
  } finally { delete process.env.DSH_AGY_SUBAGENT_BUBBLE; }
});

test('main-session behaviour is unchanged by the subagent gateway', async () => {
  process.env.DSH_AGY_SUBAGENT_BUBBLE = '1';
  try {
    const { bridge, requests } = fixture({ native: () => 'allowed-once' });
    const result = await bridge(agent, { ...normal, cwd: workspace, toolCall: { kind: 'read', name: 'read_file', locations: [{ path: path.join(workspace, 'notes.txt') }] } }, signal());
    assert.deepEqual(result.response, selected('allow'));
    assert.equal(requests.length, 1);
    assert.equal(requests[0].agent, agent);
  } finally { delete process.env.DSH_AGY_SUBAGENT_BUBBLE; }
});

// --- Command-line scanning and argument validation ---------------------------
const execCall = (CommandLine, cwd = workspace) => ({
  title: 'Exec', detail: CommandLine, options: [allow, deny], cwd,
  toolCall: { kind: 'execute', rawInput: { CommandLine } },
});

test('subagent sensitive targets inside command lines are hard-denied without a card (Tier 3)', async () => {
  process.env.DSH_AGY_SUBAGENT_BUBBLE = '1';
  try {
    const asked = [];
    const { bridge, requests } = fixture({ agents: () => rootParent, questions: request => { asked.push(request); return { answers: [] }; } });
    const commands = [
      'cat .env', 'cat cert.pem', 'cat app.key', 'type .env.production', 'cat .npmrc',
      'cat D:/backup/id_rsa', 'type C:/Users/x/db.kdbx', 'cat ~/.ssh/id_rsa',
      'find / -name id_rsa', 'git push -fu origin main',
    ];
    for (const command of commands) {
      const result = await bridge(childAgent(), execCall(command), signal());
      assert.deepEqual(result.response, selected('deny'), command);
      assert.match(result.notice, /硬拦截/, command);
    }
    assert.equal(asked.length, 0);
    assert.equal(requests.length, 0);
  } finally { delete process.env.DSH_AGY_SUBAGENT_BUBBLE; }
});

test('subagent command arguments outside the workspace never auto-allow and bubble instead (Tier 1 -> Tier 2)', async () => {
  process.env.DSH_AGY_SUBAGENT_BUBBLE = '1';
  try {
    const commands = ['cat /etc/passwd', 'cat ../../secret.txt', 'cat E:/work2/sibling.txt', 'git branch -D main'];
    for (const command of commands) {
      const asked = [];
      const { bridge, requests } = fixture({
        agents: id => id === 'parent-1' ? rootParent : undefined,
        questions: request => { asked.push(request); return { answers: [] }; },
      });
      const result = await bridge(childAgent(), execCall(command, 'E:/work'), signal());
      assert.deepEqual(result.response, selected('deny'), command);
      assert.doesNotMatch(result.notice, /硬拦截/, command);
      assert.equal(asked.length, 1, command);
      assert.equal(requests.length, 0, command);
    }
  } finally { delete process.env.DSH_AGY_SUBAGENT_BUBBLE; }
});

test('subagent sibling-directory prefix collisions are not auto-allowed (Tier 1)', async () => {
  delete process.env.DSH_AGY_SUBAGENT_BUBBLE;
  const { bridge } = fixture();
  const result = await bridge(childAgent(), {
    title: 'Read sibling', detail: 'E:/work2/file.txt', options: [allow, deny], cwd: 'E:/work',
    toolCall: { kind: 'read', name: 'read_file', locations: [{ path: 'E:/work2/file.txt' }] },
  }, signal());
  assert.deepEqual(result.response, selected('deny'));
  assert.match(result.notice, /冒泡未启用/);
});

test('a subagent chain deeper than eight levels fails closed without a card (Tier 2)', async () => {
  const chainOf = depth => {
    const chain = new Map();
    for (let level = 1; level <= depth; level += 1) {
      const parentSession = level < depth ? `sub-${level + 1}` : 'parent-1';
      chain.set(`sub-${level}`, { id: `sub-${level}`, session: { header: { origin: 'subagent', parentSession } } });
    }
    chain.set('parent-1', rootParent);
    return chain;
  };
  const ctxFor = chain => ({ get: key => key === 'agents' ? { get: id => chain.get(id) } : undefined });
  const eight = chainOf(8);
  assert.equal(resolveRootParentAgent(ctxFor(eight), eight.get('sub-1')), rootParent);
  const nine = chainOf(9);
  assert.equal(resolveRootParentAgent(ctxFor(nine), nine.get('sub-1')), undefined);

  process.env.DSH_AGY_SUBAGENT_BUBBLE = '1';
  try {
    const asked = [];
    const { bridge, requests } = fixture({
      agents: id => nine.get(id),
      questions: request => { asked.push(request); return { answers: [{ id: request.questions[0].id, selected: [allow.name] }] }; },
    });
    const result = await bridge(nine.get('sub-1'), { ...pushCall, cwd: 'E:/work' }, signal());
    assert.deepEqual(result.response, selected('deny'));
    assert.equal(asked.length, 0);
    assert.equal(requests.length, 0);
  } finally { delete process.env.DSH_AGY_SUBAGENT_BUBBLE; }
});

test('dynamic permission settings control bubble, workspace read/write, attachments read, and hard-deny live', async () => {
  delete process.env.DSH_AGY_SUBAGENT_BUBBLE;
  const live = {
    permissions: {
      subagentBubble: false,
      subagentAllowWorkspaceRead: true,
      subagentAllowWorkspaceWrite: true,
      subagentAllowAttachmentsRead: true,
      subagentHardDeny: true,
      timeoutSec: 120,
    },
  };
  const asked = [];
  const { bridge } = fixture({
    agents: id => id === 'parent-1' ? rootParent : undefined,
    questions: request => {
      asked.push(request);
      return { answers: [{ id: request.questions[0].id, selected: [allow.name] }] };
    },
    getSettings: () => live,
  });

  // 1. DSH attachments read is allowed by default, and denied when toggled off.
  const attachFile = path.join(dshAttachmentsDir(), 'v1', 'objects', '9b', 'shot.png');
  const readAttach = {
    title: 'Read screenshot', detail: attachFile, options: [allow, deny], cwd: workspace,
    toolCall: { kind: 'read', name: 'read_file', locations: [{ path: attachFile }] },
  };
  assert.deepEqual((await bridge(childAgent(), readAttach, signal())).response, selected('allow'));
  assert.equal(asked.length, 0);

  live.permissions.subagentAllowAttachmentsRead = false;
  assert.deepEqual((await bridge(childAgent(), readAttach, signal())).response, selected('deny'));
  assert.equal(asked.length, 0);

  // 2. Enabling subagentBubble live bubbles the same request to the parent card.
  live.permissions.subagentBubble = true;
  assert.deepEqual((await bridge(childAgent(), readAttach, signal())).response, selected('allow'));
  assert.equal(asked.length, 1);

  // 3. Disabling workspace write forces edits to bubble instead of auto-allowing.
  live.permissions.subagentAllowWorkspaceWrite = false;
  const editLocal = {
    title: 'Edit notes', detail: 'notes.txt', options: [allow, deny], cwd: workspace,
    toolCall: { kind: 'edit', name: 'write_file', locations: [{ path: path.join(workspace, 'notes.txt') }] },
  };
  assert.deepEqual((await bridge(childAgent(), editLocal, signal())).response, selected('allow'));
  assert.equal(asked.length, 2);

  // 4. Disabling workspace read forces local reads and read-only commands to bubble.
  live.permissions.subagentAllowWorkspaceRead = false;
  const readLocal = {
    title: 'Read notes', detail: 'notes.txt', options: [allow, deny], cwd: workspace,
    toolCall: { kind: 'read', name: 'read_file', locations: [{ path: path.join(workspace, 'notes.txt') }] },
  };
  assert.deepEqual((await bridge(childAgent(), readLocal, signal())).response, selected('allow'));
  assert.equal(asked.length, 3);

  // 5. Hard deny blocks .env when enabled, and bubbles when disabled.
  const readEnv = {
    title: 'Read env', detail: '.env', options: [allow, deny], cwd: workspace,
    toolCall: { kind: 'read', name: 'read_file', locations: [{ path: path.join(workspace, '.env') }] },
  };
  assert.deepEqual((await bridge(childAgent(), readEnv, signal())).response, selected('deny'));
  assert.equal(asked.length, 3);

  live.permissions.subagentHardDeny = false;
  assert.deepEqual((await bridge(childAgent(), readEnv, signal())).response, selected('allow'));
  assert.equal(asked.length, 4);
});
