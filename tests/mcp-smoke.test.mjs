import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('MCP server exposes global/aux_pane tool metadata, HTML resource, and app CRUD tools', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'agy-bots-mcp-'));
  const transport = new StdioClientTransport({
    command: 'node',
    args: ['server/index.mjs', '--data-dir', dataDir],
    cwd: process.cwd(),
    env: {
      ...process.env,
      ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
      ANTIGRAVITY_CSRF_TOKEN: 'invalid-test-token',
      ANTIGRAVITY_APP_DATA_DIR: dataDir,
    },
  });

  const client = new Client({ name: 'mcp-smoke-test', version: '0.1.0' });
  try {
    await client.connect(transport);

    const toolsRes = await client.listTools();
    const openTool = toolsRes.tools.find((t) => t.name === 'open_agy_bots');
    assert.ok(openTool, 'open_agy_bots tool should be listed');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://agy-bots/app.html');
    assert.deepEqual(openTool._meta?.['com.google.antigravity/ui']?.entrypoints, [
      { type: 'global', title: 'AGY Bots' },
      { type: 'aux_pane', title: 'AGY Bots' },
    ]);

    const appOnlyTools = toolsRes.tools.filter((t) => t.name !== 'open_agy_bots');
    assert.ok(appOnlyTools.length >= 8);
    for (const tool of appOnlyTools) {
      assert.deepEqual(tool._meta?.ui?.visibility, ['app'], `${tool.name} should be app-only`);
    }

    const resourcesRes = await client.listResources();
    assert.equal(resourcesRes.resources[0]?.uri, 'ui://agy-bots/app.html');
    assert.equal(resourcesRes.resources[0]?.mimeType, 'text/html;profile=mcp-app');

    const htmlRes = await client.readResource({ uri: 'ui://agy-bots/app.html' });
    const content = htmlRes.contents[0];
    assert.equal(content?.mimeType, 'text/html;profile=mcp-app');
    assert.ok(typeof content?.text === 'string' && content.text.includes('<div id="root"></div>'));
    assert.ok(Buffer.byteLength(content.text, 'utf8') < 10 * 1024 * 1024);

    const bootstrapRes = await client.callTool({ name: 'bots_bootstrap', arguments: {} });
    assert.equal(bootstrapRes.isError, undefined);
    assert.equal(bootstrapRes.structuredContent?.bots?.length, 3);

    const saveRes = await client.callTool({
      name: 'bots_save',
      arguments: {
        id: 'smoke-bot',
        name: 'Smoke Bot',
        avatar: '🧪',
        role: 'Smoke test',
        model: 'flash_lite',
      },
    });
    assert.equal(saveRes.structuredContent?.bot?.id, 'smoke-bot');

    const saveMemRes = await client.callTool({
      name: 'bots_save_memory',
      arguments: { botId: 'smoke-bot', content: '# Smoke Memory\nhello\n' },
    });
    assert.ok(saveMemRes.structuredContent?.bytes > 0);

    const getMemRes = await client.callTool({
      name: 'bots_get_memory',
      arguments: { botId: 'smoke-bot' },
    });
    assert.match(getMemRes.structuredContent?.content, /Smoke Memory/);

    const delRes = await client.callTool({
      name: 'bots_delete',
      arguments: { botId: 'smoke-bot' },
    });
    assert.equal(delRes.structuredContent?.deleted, true);
  } finally {
    await client.close().catch(() => {});
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('MCP server launches cleanly when invoked via a symlinked plugin directory', async () => {
  const tmpRoot = await mkdtemp(join(tmpdir(), 'agy-bots-sym-'));
  const linkedPlugin = join(tmpRoot, 'agy-bots');
  const dataDir = join(tmpRoot, 'data');
  await symlink(process.cwd(), linkedPlugin);

  const transport = new StdioClientTransport({
    command: 'node',
    args: [join(linkedPlugin, 'server', 'index.mjs'), '--data-dir', dataDir],
    cwd: linkedPlugin,
    env: {
      ...process.env,
      ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:1',
      ANTIGRAVITY_CSRF_TOKEN: 'invalid-test-token',
      ANTIGRAVITY_APP_DATA_DIR: dataDir,
    },
  });

  const client = new Client({ name: 'mcp-symlink-test', version: '0.1.0' });
  try {
    await client.connect(transport);
    const toolsRes = await client.listTools();
    assert.ok(toolsRes.tools.some((t) => t.name === 'open_agy_bots'));
  } finally {
    await client.close().catch(() => {});
    await rm(tmpRoot, { recursive: true, force: true });
  }
});
