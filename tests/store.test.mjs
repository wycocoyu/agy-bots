import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createStore, resolveSafeBotId } from '../server/store.mjs';

test('resolveSafeBotId rejects path traversal and invalid IDs', () => {
  assert.equal(resolveSafeBotId('weekly-report'), 'weekly-report');
  assert.equal(resolveSafeBotId('my_bot_01'), 'my_bot_01');
  for (const bad of ['', '../etc', 'a/b', '.hidden', 'UPPER', 'bad id']) {
    assert.throws(() => resolveSafeBotId(bad), /Invalid botId/);
  }
});

test('createStore seeds 3 starter bots with starter memory on first boot', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-bots-store-'));
  try {
    const store = createStore({ dataDir: dir });
    const bots = await store.listBots();
    assert.equal(bots.length, 3);
    assert.deepEqual(
      bots.map((b) => b.id),
      ['weekly-report', 'pr-reviewer', 'researcher'],
    );
    const mem = await store.getMemory('weekly-report');
    assert.match(mem.content, /周报助手/);
    const rawBotsJson = JSON.parse(await readFile(join(dir, 'bots.json'), 'utf8'));
    assert.equal(rawBotsJson.bots.length, 3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('store supports create, update, memory persistence, markSeen, and delete', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agy-bots-crud-'));
  try {
    const store = createStore({ dataDir: dir });
    const created = await store.saveBot({
      id: 'architect-bot',
      name: '架构师',
      avatar: '🏛️',
      role: '边界审核',
      model: 'pro',
      systemPrompt: '保持克制',
      pinned: true,
    });
    assert.equal(created.id, 'architect-bot');
    assert.equal(created.pinned, true);

    const updated = await store.saveBot({ id: 'architect-bot', role: '系统架构' });
    assert.equal(updated.role, '系统架构');
    assert.equal(updated.name, '架构师');

    const memWrite = await store.saveMemory('architect-bot', '# 架构记录\n- 禁止擅自拆库\n');
    assert.ok(memWrite.bytes > 0);
    const memRead = await store.getMemory('architect-bot');
    assert.match(memRead.content, /禁止擅自拆库/);

    const seen1 = await store.markSeen('architect-bot', 5);
    assert.equal(seen1.lastSeenStepIndex, 5);
    const seen2 = await store.markSeen('architect-bot', 2);
    assert.equal(seen2.lastSeenStepIndex, 5);

    const del = await store.deleteBot('architect-bot');
    assert.equal(del.deleted, true);
    assert.equal(await store.getBot('architect-bot'), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
