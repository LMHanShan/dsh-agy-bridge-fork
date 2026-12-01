// Turning an existing agy conversation (ACP session/load replay) into a stored DSH session, so it can be continued.
// Pure helpers; host.js does the storing. The shapes follow what DSH itself writes for a finished agy turn.
import { LinkFixer, describeSteps, describeTool, messageText, oneLine } from './model.js';

// session/load replays the whole conversation as session/update notifications, then answers.
export async function loadHistory(client, sessionId, cwd, signal) {
  const updates = [];
  let last = Date.now();
  const off = client.subscribe(sessionId, update => { updates.push(update); last = Date.now(); });
  try {
    const result = await client.request('session/load', { sessionId, cwd, mcpServers: [] });
    // Replay notifications can trail the response: wait until they stop.
    const deadline = Date.now() + 15_000;
    while (Date.now() - last < 400 && Date.now() < deadline) {
      signal?.throwIfAborted();
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    return { updates, result };
  } finally { off(); }
}

// One turn per user message; inside it, thoughts, tool lines and answer text keep their order, one block per run,
// exactly as the live bridge shows them.
export function historyToTurns(updates) {
  const turns = [];
  let turn;
  let kind;
  let links;
  const flush = () => {
    const text = links?.flush();
    if (text) turn.blocks.at(-1).text += text;
    links = undefined;
  };
  const block = (next, type, text = '') => {
    if (kind === next) return false;
    if (kind === 'answer') flush();
    kind = next;
    turn.blocks.push({ type, text });
    return true;
  };
  const toolNote = note => {
    block('tool', 'reasoning', '**agy 工具**\n');
    turn.blocks.at(-1).text += `${note}\n`;
  };
  const seen = new Map();
  for (const update of updates) {
    const type = update.sessionUpdate;
    if (type === 'user_message_chunk') {
      const text = update.content?.type === 'text' ? update.content.text : '';
      if (kind === 'user') { turn.user += text; continue; }
      if (kind === 'answer') flush();
      turn = { user: text, blocks: [] };
      turns.push(turn);
      kind = 'user';
      continue;
    }
    if (!turn) continue;
    if (type === 'agent_thought_chunk' && update.content?.type === 'text' && update.content.text) {
      block('thought', 'reasoning');
      turn.blocks.at(-1).text += update.content.text;
    } else if (type === 'agent_message_chunk' && update.content?.type === 'text' && update.content.text) {
      if (block('answer', 'text')) links = new LinkFixer();
      const fixed = links.push(update.content.text);
      if (fixed) turn.blocks.at(-1).text += fixed;
    } else if (type === 'tool_call' || type === 'tool_call_update') {
      const before = seen.get(update.toolCallId) ?? {};
      const call = { ...before, ...update };
      seen.set(update.toolCallId, call);
      if (type === 'tool_call') {
        const steps = describeSteps(call);
        toolNote(steps ?? `- ${describeTool(call)}`);
      } else if (update.status === 'failed' || update.status === 'cancelled') {
        toolNote(`- ✗ ${update.status === 'failed' ? '失败' : '已取消'}：${describeTool(call)}`);
      }
    }
  }
  if (kind === 'answer') flush();
  return turns.map(item => ({ user: item.user, blocks: item.blocks.map(b => ({ ...b, text: b.text.replace(/\s+$/, '') })).filter(b => b.text.trim()) }))
    .filter(item => item.user.trim());
}

// The stored session: header plus events (seq and time filled in), and the cursor the bridge needs to continue it.
export function buildSession({ id, cwd, turns, provider = 'agy', model, title, now = Date.now(), makeId }) {
  const header = { version: 4, id, createdAt: now, cwd, isSeeded: false, delegationDepth: 0, agentPreset: 'agy' };
  const events = [];
  let time = now;
  const add = (type, data, extra = {}) => { events.push({ type, seq: events.length, time, data, ...extra }); };
  add('agent-preset/selected', { agentPreset: 'agy' });
  add('model/selection', { provider, model });
  if (title) add('session/title', { title, messageSeqs: [], source: { kind: 'user' } });
  const ids = [];
  let last = '';
  let reply = '';
  turns.forEach((item, index) => {
    const turn = index + 1;
    time += 1000;
    add('turn/start', { turn });
    add('step/start', { turn, step: 1 });
    // An empty system head holds surface node 0; the real system prompt replaces it when the session resumes.
    if (turn === 1) add('system/message', { turn, step: 1, message: { id: makeId(), role: 'system', content: [], source: { kind: 'system-prompt' } } }, { surfaceOp: 'append' });
    const user = { id: makeId(), role: 'user', content: [{ type: 'text', text: item.user }], source: { kind: 'user' } };
    add('user/message', user, { surfaceOp: 'append' });
    ids.push(user.id);
    last = item.user;
    const content = item.blocks.length ? item.blocks : [{ type: 'text', text: '' }];
    const assistant = { id: makeId(), role: 'assistant', content, source: { kind: 'model', provider, model } };
    add('assistant/message', { turn, step: 1, message: assistant, stream: [] }, { surfaceOp: 'append' });
    reply = messageText(assistant);
    if (index < turns.length - 1) ids.push(assistant.id);
    add('step/end', { turn, step: 1 });
    add('turn/end', { turn, reason: { kind: 'completed' } });
  });
  return { header, events, cursor: { ids, last, reply } };
}

export const sessionListLine = session => {
  const when = session.updatedAt ? new Date(session.updatedAt).toLocaleString() : '';
  return `${session.sessionId.slice(0, 8)} · ${oneLine(session.title ?? '')} · ${when}`;
};
