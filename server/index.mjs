import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { createLsClient } from './ls-client.mjs';
import { composeBotPrompt } from './prompt.mjs';
import { createStore } from './store.mjs';
import { readConversationTranscript } from './transcript.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, '..');

const APP_RESOURCE_URI = 'ui://agy-bots/app.html';
const APP_MIME_TYPE = 'text/html;profile=mcp-app';

function parseCliArgs(argv) {
  let dataDir = process.env.AGY_BOTS_DATA_DIR || join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-bots');
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--data-dir=')) {
      dataDir = arg.slice('--data-dir='.length);
    }
  }
  return { dataDir };
}

function resolveUiHtmlPath() {
  return process.env.AGY_BOTS_UI_HTML || join(REPO_ROOT, 'dist', 'ui', 'index.html');
}

function jsonToolResult(summaryText, structuredContent) {
  return {
    content: [{ type: 'text', text: summaryText }],
    structuredContent,
  };
}

function errorToolResult(err) {
  return {
    isError: true,
    content: [{ type: 'text', text: err?.message || String(err) }],
  };
}

function extractBotIdFromTags(conv) {
  const tags = [
    ...(Array.isArray(conv?.annotations?.tags) ? conv.annotations.tags : []),
    ...(Array.isArray(conv?.metadata?.tags) ? conv.metadata.tags : []),
  ];
  for (const tag of tags) {
    if (typeof tag === 'string' && tag.startsWith('bot:')) {
      return tag.slice(4);
    }
  }
  return '';
}

function cleanConversationSummary(conv, fallback = '') {
  const raw = String(conv?.state?.summary || '').trim();
  if (!raw || raw.startsWith('<!--')) {
    return fallback;
  }
  return raw;
}

function formatBotConversationTitle(bot, text) {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const rawName = String(bot?.name || bot?.id || 'Bot').replace(/#/g, '').trim();
  const rawSnippet = String(text || '').replace(/#/g, '').replace(/\s+/g, ' ').trim();
  const topic = `${rawName} ${rawSnippet}`.trim().slice(0, 31) || 'Bot 对话';
  return `${mm}${dd} | 杂项 | ${topic}`;
}

const TOOL_DEFINITIONS = [
  {
    name: 'open_agy_bots',
    title: 'AGY Bots',
    description: 'Open the AGY Bots contact roster, per-bot Markdown memory, and conversation inbox.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: APP_RESOURCE_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'AGY Bots' },
          { type: 'aux_pane', title: 'AGY Bots' },
        ],
      },
    },
  },
  {
    name: 'bots_bootstrap',
    title: 'Bootstrap AGY Bots state',
    description: 'Load bot roster, LS connection status, inbox items, and discovered projects.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'bots_save',
    title: 'Create or update a bot',
    description: 'Save a bot configuration in the roster.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        avatar: { type: 'string' },
        accent: { type: 'string' },
        role: { type: 'string' },
        model: { type: 'string' },
        projectId: { type: 'string' },
        systemPrompt: { type: 'string' },
        pinned: { type: 'boolean' },
        activeConversationId: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'bots_delete',
    title: 'Delete a bot',
    description: 'Delete a bot from the roster.',
    inputSchema: {
      type: 'object',
      required: ['botId'],
      properties: {
        botId: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'bots_get_memory',
    title: 'Get bot memory',
    description: 'Read a bot Markdown memory file.',
    inputSchema: {
      type: 'object',
      required: ['botId'],
      properties: {
        botId: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'bots_save_memory',
    title: 'Save bot memory',
    description: 'Write a bot Markdown memory file.',
    inputSchema: {
      type: 'object',
      required: ['botId', 'content'],
      properties: {
        botId: { type: 'string' },
        content: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'bots_get_thread',
    title: 'Get bot active thread',
    description: 'Fetch active conversation metadata and transcript for a bot.',
    inputSchema: {
      type: 'object',
      required: ['botId'],
      properties: {
        botId: { type: 'string' },
        conversationId: { type: 'string' },
        markRead: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'bots_list_threads',
    title: 'List threads for a bot',
    description: 'List Antigravity conversations tagged for a specific bot.',
    inputSchema: {
      type: 'object',
      required: ['botId'],
      properties: {
        botId: { type: 'string' },
        includeArchived: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'bots_manage_thread',
    title: 'Manage bot conversation thread',
    description: 'Switch active thread, rename, or archive a conversation.',
    inputSchema: {
      type: 'object',
      required: ['botId', 'conversationId', 'action'],
      properties: {
        botId: { type: 'string' },
        conversationId: { type: 'string' },
        action: { type: 'string', enum: ['activate', 'rename', 'archive', 'unarchive'] },
        title: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'bots_send_message',
    title: 'Send message to bot',
    description: 'Send a prompt to a bot (creating a conversation or continuing the active one).',
    inputSchema: {
      type: 'object',
      required: ['botId', 'text'],
      properties: {
        botId: { type: 'string' },
        text: { type: 'string' },
        newThread: { type: 'boolean' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
];

export function createAgyBotsServer({ dataDir, lsClient } = {}) {
  const store = createStore({
    dataDir: dataDir || parseCliArgs([]).dataDir,
  });
  const ls = lsClient || createLsClient();

  const server = new Server(
    { name: 'agy-bots', version: '0.1.0' },
    { capabilities: { tools: {}, resources: {} } },
  );

  async function buildBootstrapPayload() {
    const [bots, lsStatus] = await Promise.all([store.listBots(), ls.getStatus()]);
    let allBotConvs = [];
    let projects = [];

    if (lsStatus.connected) {
      const [convRes, projectList] = await Promise.all([
        ls.listConversations({ pageSize: 100, tags: ['agy-bot'], includeArchived: false }).catch(() => ({
          conversations: [],
        })),
        ls.listDiscoveredProjects().catch(() => []),
      ]);
      allBotConvs = convRes.conversations || [];
      projects = projectList;
    }

    const convById = new Map(allBotConvs.map((c) => [c.id, c]));
    const latestConvByBot = new Map();
    for (const conv of allBotConvs) {
      const bid = extractBotIdFromTags(conv);
      if (bid && !latestConvByBot.has(bid)) {
        latestConvByBot.set(bid, conv);
      }
    }

    const enrichedBots = await Promise.all(
      bots.map(async (bot) => {
        const activeId = bot.activeConversationId || latestConvByBot.get(bot.id)?.id || '';
        const conv = activeId
          ? convById.get(activeId) ||
            (lsStatus.connected ? await ls.getConversation(activeId).catch(() => null) : null)
          : null;
        const runState = conv?.state?.runState || 'RUN_STATE_IDLE';
        const lastUpdatedAt = conv?.state?.updateTime || bot.updatedAt;
        let lastPreview = cleanConversationSummary(conv, bot.role || '');
        let unreadCount = 0;

        if (activeId) {
          const transcript = await readConversationTranscript(activeId).catch(() => null);
          if (transcript) {
            if (transcript.latestAssistantPreview) {
              lastPreview = transcript.latestAssistantPreview;
            }
            if (
              transcript.latestAssistantStepIndex > bot.lastSeenStepIndex &&
              transcript.latestAssistantStepIndex >= 0
            ) {
              unreadCount = 1;
            }
          }
        }

        return {
          ...bot,
          activeConversationId: activeId,
          runState,
          unreadCount,
          lastPreview,
          lastUpdatedAt,
        };
      }),
    );

    const botMap = new Map(enrichedBots.map((b) => [b.id, b]));
    const inbox = allBotConvs.map((conv) => {
      const bid = extractBotIdFromTags(conv);
      const bot = botMap.get(bid);
      const title = conv?.annotations?.title || cleanConversationSummary(conv) || conv.id.slice(0, 8);
      return {
        conversationId: conv.id,
        botId: bid,
        botName: bot?.name || bid || '未绑定 Bot',
        botAvatar: bot?.avatar || '🤖',
        title,
        summary: cleanConversationSummary(conv, title),
        runState: conv?.state?.runState || 'RUN_STATE_IDLE',
        updateTime: conv?.state?.updateTime || conv?.metadata?.createTime || '',
        isActiveForBot: Boolean(bot && bot.activeConversationId === conv.id),
      };
    });

    return {
      lsConnected: lsStatus.connected,
      lsAddressLabel: lsStatus.address || '',
      bots: enrichedBots,
      inbox,
      projects,
    };
  }

  async function buildThreadPayload(botId, explicitConversationId = '', { markRead = false } = {}) {
    const bot = await store.getBot(botId);
    if (!bot) throw new Error(`Bot "${botId}" not found`);

    const conversationId = String(explicitConversationId || bot.activeConversationId || '').trim();
    if (!conversationId) {
      return {
        botId: bot.id,
        conversationId: '',
        title: '',
        runState: 'RUN_STATE_IDLE',
        updateTime: '',
        messages: [],
        toolStepsCount: 0,
        activeTools: [],
        lastSeenStepIndex: bot.lastSeenStepIndex,
      };
    }

    const [conv, transcript] = await Promise.all([
      ls.getConversation(conversationId).catch(() => null),
      readConversationTranscript(conversationId),
    ]);

    let updatedBot = bot;
    if (markRead && transcript.latestStepIndex > bot.lastSeenStepIndex) {
      updatedBot = await store.markSeen(bot.id, transcript.latestStepIndex);
    }

    return {
      botId: bot.id,
      conversationId,
      title:
        conv?.annotations?.title ||
        cleanConversationSummary(conv) ||
        `${bot.avatar} ${bot.name}`,
      runState: conv?.state?.runState || 'RUN_STATE_IDLE',
      updateTime: conv?.state?.updateTime || '',
      messages: transcript.messages,
      toolStepsCount: transcript.toolStepsCount,
      activeTools: transcript.activeTools,
      lastSeenStepIndex: updatedBot.lastSeenStepIndex,
    };
  }

  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: APP_RESOURCE_URI,
        name: 'AGY Bots App',
        description: 'Contact-roster UI for AGY Bots',
        mimeType: APP_MIME_TYPE,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    if (request.params.uri !== APP_RESOURCE_URI) {
      throw new Error(`Unknown resource URI: ${request.params.uri}`);
    }
    const htmlPath = resolveUiHtmlPath();
    const html = await readFile(htmlPath, 'utf8');
    return {
      contents: [
        {
          uri: APP_RESOURCE_URI,
          mimeType: APP_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOL_DEFINITIONS,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const name = request.params.name;
    const args = request.params.arguments || {};

    try {
      switch (name) {
        case 'open_agy_bots': {
          const payload = await buildBootstrapPayload();
          return jsonToolResult(
            `AGY Bots ready (${payload.bots.length} bots, host ${payload.lsConnected ? 'connected' : 'offline'}).`,
            payload,
          );
        }

        case 'bots_bootstrap': {
          const payload = await buildBootstrapPayload();
          return jsonToolResult(`Loaded ${payload.bots.length} bots.`, payload);
        }

        case 'bots_save': {
          const bot = await store.saveBot(args);
          return jsonToolResult(`Saved bot ${bot.name} (${bot.id}).`, { bot });
        }

        case 'bots_delete': {
          const result = await store.deleteBot(args.botId);
          return jsonToolResult(`Deleted bot ${result.botId}.`, result);
        }

        case 'bots_get_memory': {
          const memory = await store.getMemory(args.botId);
          return jsonToolResult(`Loaded memory for ${memory.botId}.`, memory);
        }

        case 'bots_save_memory': {
          const saved = await store.saveMemory(args.botId, args.content);
          return jsonToolResult(`Saved ${saved.bytes} bytes to ${saved.path}.`, saved);
        }

        case 'bots_get_thread': {
          const thread = await buildThreadPayload(args.botId, args.conversationId, {
            markRead: Boolean(args.markRead),
          });
          return jsonToolResult(`Loaded thread (${thread.messages.length} messages).`, thread);
        }

        case 'bots_list_threads': {
          const bot = await store.getBot(args.botId);
          if (!bot) throw new Error(`Bot "${args.botId}" not found`);
          const { conversations } = await ls.listConversations({
            pageSize: 50,
            tags: [`bot:${bot.id}`],
            includeArchived: Boolean(args.includeArchived),
          });
          const threads = conversations.map((c) => {
            const title = c?.annotations?.title || cleanConversationSummary(c) || c.id.slice(0, 8);
            return {
              conversationId: c.id,
              title,
              summary: cleanConversationSummary(c, title),
              runState: c?.state?.runState || 'RUN_STATE_IDLE',
              archived: Boolean(c?.annotations?.archived),
              updateTime: c?.state?.updateTime || c?.metadata?.createTime || '',
              projectId: c?.metadata?.projectId || '',
              isActive: bot.activeConversationId === c.id,
            };
          });
          return jsonToolResult(`Found ${threads.length} threads for ${bot.name}.`, {
            botId: bot.id,
            activeConversationId: bot.activeConversationId,
            threads,
          });
        }

        case 'bots_manage_thread': {
          const bot = await store.getBot(args.botId);
          if (!bot) throw new Error(`Bot "${args.botId}" not found`);
          const cid = String(args.conversationId || '').trim();
          if (!cid) throw new Error('conversationId is required');

          if (args.action === 'activate') {
            await store.setActiveConversation(bot.id, cid);
          } else if (args.action === 'rename') {
            const title = String(args.title || '').trim();
            if (!title) throw new Error('title is required for rename');
            await ls.updateConversation(cid, { title });
          } else if (args.action === 'archive') {
            await ls.updateConversation(cid, { archived: true });
            if (bot.activeConversationId === cid) {
              await store.setActiveConversation(bot.id, '');
            }
          } else if (args.action === 'unarchive') {
            await ls.updateConversation(cid, { archived: false });
          } else {
            throw new Error(`Unsupported action: ${args.action}`);
          }

          const thread = await buildThreadPayload(bot.id, args.action === 'archive' ? '' : cid);
          return jsonToolResult(`Updated thread ${cid} (${args.action}).`, thread);
        }

        case 'bots_send_message': {
          const bot = await store.getBot(args.botId);
          if (!bot) throw new Error(`Bot "${args.botId}" not found`);
          const text = String(args.text || '').trim();
          if (!text) throw new Error('Message text cannot be empty');

          let conversationId = args.newThread ? '' : bot.activeConversationId;
          let createdNew = false;
          let existingConv = null;

          if (conversationId) {
            existingConv = await ls.getConversation(conversationId).catch(() => null);
            if (!existingConv || existingConv?.annotations?.archived) {
              conversationId = '';
              existingConv = null;
            }
          }

          if (!conversationId) {
            const memory = await store.getMemory(bot.id);
            const composedPrompt = composeBotPrompt({
              bot,
              memoryPath: memory.path,
              memoryContent: memory.content,
              userMessage: text,
            });
            const conv = await ls.createConversation({
              title: formatBotConversationTitle(bot, text),
              model: bot.model || 'flash',
              tags: ['agy-bot', `bot:${bot.id}`],
              projectId: bot.projectId || undefined,
              prompt: composedPrompt,
            });
            conversationId = conv.id;
            createdNew = true;
            await store.setActiveConversation(bot.id, conversationId);
          } else {
            await ls.sendFollowUpMessage(
              conversationId,
              text,
              `${bot.avatar} ${bot.name}`,
              existingConv?.metadata?.projectId || '',
            );
          }

          const thread = await buildThreadPayload(bot.id, conversationId);
          return jsonToolResult(
            `${createdNew ? 'Started' : 'Sent message to'} ${bot.name} (${conversationId}).`,
            {
              ...thread,
              createdNew,
            },
          );
        }

        default:
          throw new Error(`Unknown tool: ${name}`);
      }
    } catch (err) {
      return errorToolResult(err);
    }
  });

  return server;
}

function isMainEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return fileURLToPath(import.meta.url) === process.argv[1];
  }
}

if (isMainEntrypoint()) {
  const { dataDir } = parseCliArgs(process.argv.slice(2));
  const server = createAgyBotsServer({ dataDir });
  const transport = new StdioServerTransport();
  server.connect(transport).catch((err) => {
    console.error('[agy-bots] fatal server error:', err);
    process.exit(1);
  });
}
