import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSession, historyToTurns } from '../history.js';
import { planPrompt } from '../model.js';

const text = (sessionUpdate, value) => ({ sessionUpdate, content: { type: 'text', text: value } });
const replay = [
  text('user_message_chunk', 'first question'),
  text('agent_thought_chunk', 'thinking about it'),
  { sessionUpdate: 'tool_call', toolCallId: 't1', name: 'read_file', kind: 'read', title: 'File a.py', locations: [{ path: '/work/a.py' }], status: 'completed' },
  { sessionUpdate: 'tool_call', toolCallId: 't2', name: 'run_command', kind: 'execute', title: 'Run', args: { CommandLine: 'ls -la' }, status: 'completed' },
  text('agent_message_chunk', 'see [a](file:///work/a.py)'),
  text('user_message_chunk', 'second'),
  text('user_message_chunk', ' question'),
  text('agent_message_chunk', 'first part'),
  { sessionUpdate: 'tool_call', toolCallId: 't3', name: 'run_command', kind: 'execute', args: { CommandLine: 'false' }, status: 'completed' },
  text('agent_message_chunk', 'second part'),
];

test('a replayed agy conversation becomes turns of thought, tool lines and answers, like the live display', () => {
  const turns = historyToTurns(replay);
  assert.equal(turns.length, 2);
  assert.equal(turns[1].user, 'second question');
  assert.deepEqual(turns[0].blocks.map(b => b.type), ['reasoning', 'reasoning', 'text']);
  assert.equal(turns[0].blocks[1].text, '**agy 工具**\n- 读取 [a.py](/work/a.py)\n- `ls -la`');
  assert.equal(turns[0].blocks[2].text, 'see [a](/work/a.py)');
  assert.deepEqual(turns[1].blocks.map(b => b.type), ['text', 'reasoning', 'text']);
});

test('the built session carries the cursor that lets the next DSH message continue the same agy conversation', () => {
  const ids = [];
  const built = buildSession({ id: 'session-x', cwd: '/work', turns: historyToTurns(replay), model: 'gemini-4-neon', title: 'T', now: 1000, makeId: () => `m${ids.push(1)}` });
  assert.deepEqual(built.events.map(e => e.seq), built.events.map((_, i) => i));
  assert.equal(built.events.filter(e => e.type === 'assistant/message').length, 2);
  assert.equal(built.events.at(-1).data.reason.kind, 'completed');
  const messages = built.events.filter(e => e.type === 'user/message' || e.type === 'assistant/message').map(e => e.data.message ?? e.data);
  const next = { id: 'new', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'and now?' }] };
  const plan = planPrompt([...messages, next], built.cursor);
  assert.deepEqual([plan.reuse, plan.text], [true, 'and now?']);
});
