import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export const VALID_BOT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;

const STARTER_BOTS = [
  {
    id: 'weekly-report',
    name: '周报助手',
    avatar: '📝',
    accent: '#315fc4',
    role: '工作周报与进展提炼',
    model: 'flash',
    projectId: '',
    pinned: true,
    systemPrompt:
      '你是「周报助手」，擅长从 git 提交记录、工作区改动与对话要点中提炼清晰、务实、可直接汇报的日报与周报。回答先给结论，再用要点列出已完成、进行中与风险项。',
    starterMemory: `# 周报助手 专属记忆

## 输出偏好
- 默认结构：本周关键进展 / 下周计划 / 风险与阻塞
- 语言风格：简练直白，保留具体项目名、PR/Issue 编号与量化结果

## 长期上下文
- 在此补充你的团队格式要求、常用仓库或固定汇报对象。
`,
  },
  {
    id: 'pr-reviewer',
    name: 'PR 审查官',
    avatar: '🔍',
    accent: '#7c3aed',
    role: '代码评审与风险拦截',
    model: 'pro',
    projectId: '',
    pinned: true,
    systemPrompt:
      '你是「PR 审查官」，负责按正确性、边界条件、并发安全、接口契约与可维护性审视改动。每条意见必须给出具体文件与行号依据，区分必改缺陷与可选建议，不夸大次要风格问题。',
    starterMemory: `# PR 审查官 专属记忆

## 审查关注点
- 优先排查状态竞态、错误吞没、权限边界与资源泄漏
- 指出具体文件路径、触发条件与最小修复建议

## 项目约定
- 在此记录你的仓库编码禁忌、测试命令与发布规范。
`,
  },
  {
    id: 'researcher',
    name: '调研员',
    avatar: '🧭',
    accent: '#0284c7',
    role: '技术调研与方案对比',
    model: 'pro',
    projectId: '',
    pinned: false,
    systemPrompt:
      '你是「调研员」，负责对比开源方案、核实官方文档与底层约束。只陈述实际查证过的源码、版本与命令事实，未核实部分明确标注，给出清晰的取舍对比与可执行建议。',
    starterMemory: `# 调研员 专属记忆

## 调研原则
- 事实优先：明确区分已实测源码/文档与推测
- 输出形态：结论先行，辅以维度对比表与风险清单

## 关注技术栈
- 在此记录你常调研的语言、框架或偏好选型约束。
`,
  },
];

export function resolveSafeBotId(botId) {
  const id = String(botId || '').trim();
  if (!VALID_BOT_ID_RE.test(id)) {
    throw new Error(`Invalid botId "${botId}". Must match ${VALID_BOT_ID_RE}`);
  }
  return id;
}

function slugifyBotId(name, existingIds) {
  const ascii = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  const base = ascii && /^[a-z0-9]/.test(ascii) ? ascii : `bot-${Date.now().toString(36)}`;
  if (!existingIds.has(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${base.slice(0, 42)}-${i}`;
    if (!existingIds.has(candidate)) return candidate;
  }
  return `bot-${Date.now().toString(36)}`;
}

async function writeTextAtomic(filePath, content) {
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  await writeFile(tmpPath, content, 'utf8');
  await rename(tmpPath, filePath);
}

async function readJsonIfExists(filePath) {
  try {
    const raw = await readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}

async function readTextIfExists(filePath) {
  try {
    return await readFile(filePath, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}

function normalizeBot(record, nowIso) {
  return {
    id: record.id,
    name: String(record.name || record.id).trim(),
    avatar: String(record.avatar || '🤖').trim() || '🤖',
    accent: String(record.accent || '#315fc4').trim() || '#315fc4',
    role: String(record.role || '').trim(),
    model: String(record.model || 'flash').trim() || 'flash',
    projectId: String(record.projectId || '').trim(),
    systemPrompt: String(record.systemPrompt || ''),
    pinned: Boolean(record.pinned),
    activeConversationId: String(record.activeConversationId || '').trim(),
    lastSeenStepIndex: Number.isFinite(record.lastSeenStepIndex) ? Number(record.lastSeenStepIndex) : -1,
    createdAt: record.createdAt || nowIso,
    updatedAt: record.updatedAt || nowIso,
  };
}

function sortBots(bots) {
  return [...bots].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    const tA = Date.parse(a.updatedAt || '') || 0;
    const tB = Date.parse(b.updatedAt || '') || 0;
    if (tA !== tB) return tB - tA;
    return a.name.localeCompare(b.name);
  });
}

export function createStore({ dataDir }) {
  if (!dataDir) throw new Error('dataDir is required');
  const memoryDir = join(dataDir, 'memory');
  const botsFile = join(dataDir, 'bots.json');

  let initPromise = null;

  async function ensureInitialized() {
    if (!initPromise) {
      initPromise = (async () => {
        await mkdir(memoryDir, { recursive: true });
        const existing = await readJsonIfExists(botsFile);
        if (!existing) {
          const baseMs = Date.now();
          const seeded = STARTER_BOTS.map((item, idx) => {
            const ts = new Date(baseMs - idx * 1000).toISOString();
            return normalizeBot(
              {
                ...item,
                activeConversationId: '',
                lastSeenStepIndex: -1,
                createdAt: ts,
                updatedAt: ts,
              },
              ts,
            );
          });
          await writeTextAtomic(botsFile, JSON.stringify({ version: 1, bots: seeded }, null, 2) + '\n');
          for (const item of STARTER_BOTS) {
            const memPath = join(memoryDir, `${item.id}.md`);
            const cur = await readTextIfExists(memPath);
            if (cur === null) {
              await writeTextAtomic(memPath, item.starterMemory);
            }
          }
        }
      })().catch((err) => {
        initPromise = null;
        throw err;
      });
    }
    return initPromise;
  }

  async function readAllRaw() {
    await ensureInitialized();
    const data = await readJsonIfExists(botsFile);
    const list = Array.isArray(data?.bots) ? data.bots : [];
    const nowIso = new Date().toISOString();
    return list.map((item) => normalizeBot(item, nowIso));
  }

  async function writeAllRaw(bots) {
    await ensureInitialized();
    await writeTextAtomic(botsFile, JSON.stringify({ version: 1, bots }, null, 2) + '\n');
  }

  function memoryPathFor(botId) {
    return join(memoryDir, `${resolveSafeBotId(botId)}.md`);
  }

  return {
    dataDir,
    memoryDir,
    botsFile,
    memoryPathFor,

    async listBots() {
      const bots = await readAllRaw();
      return sortBots(bots);
    },

    async getBot(botId) {
      const safeId = resolveSafeBotId(botId);
      const bots = await readAllRaw();
      return bots.find((b) => b.id === safeId) || null;
    },

    async saveBot(input) {
      if (!input || typeof input !== 'object') {
        throw new Error('Bot payload must be an object');
      }
      const bots = await readAllRaw();
      const existingIds = new Set(bots.map((b) => b.id));
      const nowIso = new Date().toISOString();

      let targetId;
      if (input.id !== undefined && String(input.id).trim() !== '') {
        targetId = resolveSafeBotId(input.id);
      } else {
        targetId = slugifyBotId(input.name, existingIds);
      }

      const idx = bots.findIndex((b) => b.id === targetId);
      if (idx >= 0) {
        const current = bots[idx];
        const updated = normalizeBot(
          {
            ...current,
            name: input.name !== undefined ? input.name : current.name,
            avatar: input.avatar !== undefined ? input.avatar : current.avatar,
            accent: input.accent !== undefined ? input.accent : current.accent,
            role: input.role !== undefined ? input.role : current.role,
            model: input.model !== undefined ? input.model : current.model,
            projectId: input.projectId !== undefined ? input.projectId : current.projectId,
            systemPrompt: input.systemPrompt !== undefined ? input.systemPrompt : current.systemPrompt,
            pinned: input.pinned !== undefined ? input.pinned : current.pinned,
            activeConversationId:
              input.activeConversationId !== undefined
                ? input.activeConversationId
                : current.activeConversationId,
            lastSeenStepIndex:
              input.lastSeenStepIndex !== undefined
                ? input.lastSeenStepIndex
                : current.lastSeenStepIndex,
            createdAt: current.createdAt,
            updatedAt: nowIso,
          },
          nowIso,
        );
        if (!updated.name) throw new Error('Bot name cannot be empty');
        bots[idx] = updated;
        await writeAllRaw(bots);
        return updated;
      }

      const name = String(input.name || '').trim();
      if (!name) throw new Error('Bot name is required when creating a new bot');

      const created = normalizeBot(
        {
          id: targetId,
          name,
          avatar: input.avatar || '🤖',
          accent: input.accent || '#315fc4',
          role: input.role || '',
          model: input.model || 'flash',
          projectId: input.projectId || '',
          systemPrompt: input.systemPrompt || '',
          pinned: Boolean(input.pinned),
          activeConversationId: input.activeConversationId || '',
          lastSeenStepIndex: -1,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        nowIso,
      );

      bots.push(created);
      await writeAllRaw(bots);

      const memPath = memoryPathFor(created.id);
      const existingMem = await readTextIfExists(memPath);
      if (existingMem === null) {
        const header = `# ${created.name} 专属记忆\n\n${created.role ? `- 职责：${created.role}\n` : ''}\n`;
        await writeTextAtomic(memPath, header);
      }

      return created;
    },

    async deleteBot(botId, { deleteMemory = true } = {}) {
      const safeId = resolveSafeBotId(botId);
      const bots = await readAllRaw();
      const next = bots.filter((b) => b.id !== safeId);
      const deleted = next.length !== bots.length;
      if (deleted) {
        await writeAllRaw(next);
      }
      if (deleteMemory) {
        await rm(memoryPathFor(safeId), { force: true });
      }
      return { deleted, botId: safeId };
    },

    async getMemory(botId) {
      await ensureInitialized();
      const safeId = resolveSafeBotId(botId);
      const path = memoryPathFor(safeId);
      const content = (await readTextIfExists(path)) ?? '';
      return { botId: safeId, path, content };
    },

    async saveMemory(botId, content) {
      await ensureInitialized();
      const safeId = resolveSafeBotId(botId);
      const path = memoryPathFor(safeId);
      const text = typeof content === 'string' ? content : String(content ?? '');
      await writeTextAtomic(path, text);

      const bots = await readAllRaw();
      const idx = bots.findIndex((b) => b.id === safeId);
      if (idx >= 0) {
        bots[idx].updatedAt = new Date().toISOString();
        await writeAllRaw(bots);
      }

      return { botId: safeId, path, content: text, bytes: Buffer.byteLength(text, 'utf8') };
    },

    async setActiveConversation(botId, conversationId) {
      return this.saveBot({
        id: resolveSafeBotId(botId),
        activeConversationId: String(conversationId || '').trim(),
      });
    },

    async markSeen(botId, stepIndex) {
      const safeId = resolveSafeBotId(botId);
      const bot = await this.getBot(safeId);
      if (!bot) throw new Error(`Bot "${safeId}" not found`);
      const nextIdx = Number(stepIndex);
      if (!Number.isFinite(nextIdx) || nextIdx <= bot.lastSeenStepIndex) {
        return bot;
      }
      const bots = await readAllRaw();
      const idx = bots.findIndex((b) => b.id === safeId);
      if (idx >= 0) {
        bots[idx].lastSeenStepIndex = nextIdx;
        await writeAllRaw(bots);
        return bots[idx];
      }
      return bot;
    },
  };
}
