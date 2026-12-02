import assert from 'node:assert/strict';
import test from 'node:test';
import { composeBotPrompt, stripBotPreamble } from '../server/prompt.mjs';
import { parseTranscriptContent } from '../server/transcript.mjs';

test('composeBotPrompt wraps persona and memory and stripBotPreamble removes it cleanly', () => {
  const composed = composeBotPrompt({
    bot: { id: 'weekly', name: '周报助手', systemPrompt: '只讲重点' },
    memoryPath: '/tmp/memory/weekly.md',
    memoryContent: '- 周五下午发周报',
    userMessage: '帮我总结今天进度',
  });
  assert.match(composed, /AGY_BOT_PREAMBLE_START/);
  assert.match(composed, /周五下午发周报/);
  assert.equal(stripBotPreamble(composed), '帮我总结今天进度');
});

test('parseTranscriptContent parses user turns, tool steps, assistant replies, and follow-up system messages', () => {
  const preamblePrompt = composeBotPrompt({
    bot: { id: 'pr', name: 'PR 审查官', systemPrompt: '严查边界' },
    memoryPath: '/tmp/pr.md',
    memoryContent: '- 注意空指针',
    userMessage: '请检查最新提交',
  });

  const lines = [
    JSON.stringify({
      step_index: 0,
      type: 'USER_INPUT',
      content: `<USER_REQUEST>\n${preamblePrompt}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nTime: now\n</ADDITIONAL_METADATA>`,
      created_at: '2026-12-01T10:00:00Z',
    }),
    JSON.stringify({
      step_index: 1,
      type: 'SYSTEM_MESSAGE',
      content: 'The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n<SESSION-NAMING>',
      created_at: '2026-12-01T10:00:01Z',
    }),
    JSON.stringify({
      step_index: 2,
      type: 'PLANNER_RESPONSE',
      model: 'gemini-4-neon-high',
      tool_calls: [{ name: 'run_command' }, { name: 'read_file' }],
      created_at: '2026-12-01T10:00:02Z',
    }),
    JSON.stringify({
      step_index: 3,
      type: 'PLANNER_RESPONSE',
      model: 'gemini-4-neon-high',
      content: '已检查完毕，未发现问题。',
      thinking: 'checked git diff cleanly',
      created_at: '2026-12-01T10:00:05Z',
    }),
    JSON.stringify({
      step_index: 4,
      type: 'SYSTEM_MESSAGE',
      content:
        'The following is a <SYSTEM_MESSAGE> not actually sent by the user. It is provided by the system as important information to pay attention to.\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-02T06:28:11Z sender=system priority=MESSAGE_PRIORITY_HIGH content=补充看一下测试文件\n</SYSTEM_MESSAGE>',
      created_at: '2026-12-01T10:01:00Z',
    }),
    '{"step_index":5,"type":"PLANNER_RESPONSE","content":"partial',
  ].join('\n');

  const parsed = parseTranscriptContent(lines);
  assert.equal(parsed.messages.length, 3);
  assert.deepEqual(
    parsed.messages.map((m) => ({ role: m.role, text: m.text })),
    [
      { role: 'user', text: '请检查最新提交' },
      { role: 'assistant', text: '已检查完毕，未发现问题。' },
      { role: 'user', text: '补充看一下测试文件' },
    ],
  );
  assert.equal(parsed.toolStepsCount, 2);
  assert.equal(parsed.latestStepIndex, 4);
  assert.equal(parsed.latestAssistantStepIndex, 3);
  assert.equal(parsed.latestAssistantPreview, '已检查完毕，未发现问题。');
});
