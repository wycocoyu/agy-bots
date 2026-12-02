import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import { MarkdownView } from './markdown';
import type {
  BootstrapPayload,
  BotRecord,
  DiscoveredProject,
  InboxItem,
  ThreadPayload,
  ThreadSummary,
} from './types';

type RailMode = 'roster' | 'inbox';
type WorkspaceTab = 'chat' | 'memory' | 'threads' | 'settings';

const ACCENT_SWATCHES = ['#315fc4', '#0284c7', '#7c3aed', '#16a34a', '#d97706', '#d97757'];
const MODEL_PRESETS = [
  { value: 'flash', label: 'Flash（快速默认）' },
  { value: 'pro', label: 'Pro（深度推理）' },
  { value: 'flash_lite', label: 'Flash Lite（极速轻量）' },
  { value: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
  { value: 'gemini-4-neon-high', label: 'Gemini 4 Neon (High)' },
  { value: 'gemini-4-neon-xhigh', label: 'Gemini 4 Neon (XHigh)' },
];

const DEFAULT_QUICK_PROMPTS: Record<string, string[]> = {
  'weekly-report': [
    '帮我整理本周 git 提交和工作进展，输出一版简洁周报',
    '列出当前仓库最近 7 天的核心改动与风险点',
  ],
  'pr-reviewer': [
    '审查当前仓库最近一次改动，重点看边界条件和并发风险',
    '帮我检查当前分支是否有未收口的错误处理或测试缺口',
  ],
  researcher: [
    '对比两个主流技术方案的架构差异、限制与落地代价',
    '查阅相关资料并给出带依据的选型建议',
  ],
};

function formatTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diff = Date.now() - ts;
  if (diff < 60_000) return '刚刚';
  if (diff < 3600_000) return `${Math.floor(diff / 60_000)}m`;
  if (diff < 86400_000) return `${Math.floor(diff / 3600_000)}h`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

export function App() {
  const [connected, setConnected] = useState(false);
  const [lsConnected, setLsConnected] = useState(false);
  const [bots, setBots] = useState<BotRecord[]>([]);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [projects, setProjects] = useState<DiscoveredProject[]>([]);
  const [selectedBotId, setSelectedBotId] = useState<string>('');
  const [railMode, setRailMode] = useState<RailMode>('roster');
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');

  const [thread, setThread] = useState<ThreadPayload | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [composerText, setComposerText] = useState('');
  const [sending, setSending] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const [memoryContent, setMemoryContent] = useState('');
  const [memoryPath, setMemoryPath] = useState('');
  const [memorySavedContent, setMemorySavedContent] = useState('');
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memorySaving, setMemorySaving] = useState(false);

  const [threadsList, setThreadsList] = useState<ThreadSummary[]>([]);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [threadsLoading, setThreadsLoading] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [settingsDraft, setSettingsDraft] = useState<Partial<BotRecord>>({});
  const [customModelMode, setCustomModelMode] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newBotDraft, setNewBotDraft] = useState<Partial<BotRecord>>({
    name: '',
    avatar: '🤖',
    accent: '#315fc4',
    role: '',
    model: 'flash',
    projectId: '',
    systemPrompt: '',
    pinned: false,
  });

  const [bannerError, setBannerError] = useState<string | null>(null);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const pollBusyRef = useRef(false);
  const selectedBotIdRef = useRef(selectedBotId);
  const activeTabRef = useRef(activeTab);
  const threadConvIdRef = useRef('');

  selectedBotIdRef.current = selectedBotId;
  activeTabRef.current = activeTab;
  threadConvIdRef.current = thread?.conversationId || '';

  const selectedBot = useMemo(
    () => bots.find((b) => b.id === selectedBotId) || bots[0] || null,
    [bots, selectedBotId],
  );

  const applyBootstrap = useCallback((payload: BootstrapPayload) => {
    setLsConnected(Boolean(payload.lsConnected));
    setBots(Array.isArray(payload.bots) ? payload.bots : []);
    setInbox(Array.isArray(payload.inbox) ? payload.inbox : []);
    setProjects(Array.isArray(payload.projects) ? payload.projects : []);
    setSelectedBotId((prev) => {
      if (prev && payload.bots.some((b) => b.id === prev)) return prev;
      return payload.bots[0]?.id || '';
    });
  }, []);

  const refreshBootstrap = useCallback(async () => {
    const payload = await api.bootstrap();
    applyBootstrap(payload);
    return payload;
  }, [applyBootstrap]);

  const loadThread = useCallback(
    async (botId: string, conversationId?: string, markRead = false) => {
      if (!botId) return;
      setThreadLoading(true);
      try {
        const res = await api.getThread(botId, conversationId, markRead);
        setThread(res);
        if (markRead) {
          setBots((prev) =>
            prev.map((b) => (b.id === botId ? { ...b, unreadCount: 0, lastSeenStepIndex: res.lastSeenStepIndex } : b)),
          );
        }
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : String(err));
      } finally {
        setThreadLoading(false);
      }
    },
    [],
  );

  const loadMemory = useCallback(async (botId: string) => {
    if (!botId) return;
    setMemoryLoading(true);
    try {
      const res = await api.getMemory(botId);
      setMemoryContent(res.content);
      setMemorySavedContent(res.content);
      setMemoryPath(res.path);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setMemoryLoading(false);
    }
  }, []);

  const loadThreadsList = useCallback(async (botId: string, archived = includeArchived) => {
    if (!botId) return;
    setThreadsLoading(true);
    try {
      const res = await api.listThreads(botId, archived);
      setThreadsList(res.threads || []);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setThreadsLoading(false);
    }
  }, [includeArchived]);

  // Initial MCP App handshake & bootstrap.
  useEffect(() => {
    let cancelled = false;
    let receivedToolResult = false;

    api
      .connect({
        onInitialBootstrap: (payload) => {
          if (cancelled) return;
          receivedToolResult = true;
          setConnected(true);
          applyBootstrap(payload);
        },
        onError: (err) => {
          if (!cancelled) setBannerError(err.message);
        },
      })
      .then(async () => {
        if (cancelled) return;
        setConnected(true);
        if (!receivedToolResult) {
          await refreshBootstrap();
        }
      })
      .catch((err) => {
        if (!cancelled) setBannerError(err instanceof Error ? err.message : String(err));
      });

    return () => {
      cancelled = true;
    };
  }, [applyBootstrap, refreshBootstrap]);

  // Sync settings draft & load tab data when selected bot changes.
  useEffect(() => {
    if (!selectedBot) {
      setThread(null);
      return;
    }
    setConfirmDelete(false);
    setSettingsDraft({
      id: selectedBot.id,
      name: selectedBot.name,
      avatar: selectedBot.avatar,
      accent: selectedBot.accent,
      role: selectedBot.role,
      model: selectedBot.model,
      projectId: selectedBot.projectId,
      systemPrompt: selectedBot.systemPrompt,
      pinned: selectedBot.pinned,
    });
    const isPreset = MODEL_PRESETS.some((m) => m.value === selectedBot.model);
    setCustomModelMode(!isPreset);
    void loadThread(selectedBot.id, selectedBot.activeConversationId || undefined, true);
    if (activeTab === 'memory') void loadMemory(selectedBot.id);
    if (activeTab === 'threads') void loadThreadsList(selectedBot.id, includeArchived);
  }, [selectedBot?.id]);

  // Load tab-specific data when switching tabs.
  useEffect(() => {
    if (!selectedBot) return;
    if (activeTab === 'memory') void loadMemory(selectedBot.id);
    if (activeTab === 'threads') void loadThreadsList(selectedBot.id, includeArchived);
  }, [activeTab, includeArchived, selectedBot?.id, loadMemory, loadThreadsList]);

  // Scroll chat to bottom when messages grow.
  useEffect(() => {
    if (activeTab === 'chat' && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [thread?.messages.length, thread?.runState, activeTab]);

  // Serialized background polling: 2.5s when any visible/active thread is running, 10s when idle.
  const anyRunning = useMemo(() => {
    if (thread?.runState === 'RUN_STATE_RUNNING') return true;
    return bots.some((b) => b.runState === 'RUN_STATE_RUNNING');
  }, [bots, thread?.runState]);

  useEffect(() => {
    if (!connected) return;
    let timerId: number | null = null;
    let disposed = false;

    const scheduleNext = (delayMs: number) => {
      if (disposed) return;
      timerId = window.setTimeout(runTick, delayMs);
    };

    const runTick = async () => {
      if (disposed) return;
      if (pollBusyRef.current || api.activeInFlight >= 2) {
        scheduleNext(anyRunning ? 2500 : 10000);
        return;
      }
      pollBusyRef.current = true;
      try {
        await refreshBootstrap();
        const bid = selectedBotIdRef.current;
        if (bid && activeTabRef.current === 'chat') {
          const updated = await api.getThread(bid, threadConvIdRef.current || undefined, true);
          if (!disposed && selectedBotIdRef.current === bid) {
            setThread(updated);
          }
        }
      } catch {
        // Keep silent on background poll hiccups; manual actions show banners.
      } finally {
        pollBusyRef.current = false;
        scheduleNext(anyRunning ? 2500 : 10000);
      }
    };

    scheduleNext(anyRunning ? 2500 : 10000);
    return () => {
      disposed = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [connected, anyRunning, refreshBootstrap]);

  const filteredBots = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return bots;
    return bots.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.role.toLowerCase().includes(q) ||
        b.id.toLowerCase().includes(q),
    );
  }, [bots, searchQuery]);

  const filteredInbox = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return inbox;
    return inbox.filter(
      (item) =>
        item.botName.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q),
    );
  }, [inbox, searchQuery]);

  const handleSend = async (overrideText?: string, forceNewThread = false) => {
    if (!selectedBot) return;
    const text = (overrideText ?? composerText).trim();
    if (!text || sending) return;
    setSending(true);
    setBannerError(null);
    if (!overrideText) setComposerText('');
    try {
      const updatedThread = await api.sendMessage(selectedBot.id, text, forceNewThread);
      setThread(updatedThread);
      setActiveTab('chat');
      await refreshBootstrap();
    } catch (err) {
      if (!overrideText) setComposerText(text);
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const handleStartNewThread = async () => {
    if (!selectedBot) return;
    setBannerError(null);
    try {
      await api.saveBot({ id: selectedBot.id, activeConversationId: '' });
      setThread({
        botId: selectedBot.id,
        conversationId: '',
        title: '',
        runState: 'RUN_STATE_IDLE',
        updateTime: '',
        messages: [],
        toolStepsCount: 0,
        activeTools: [],
        lastSeenStepIndex: selectedBot.lastSeenStepIndex,
      });
      setActiveTab('chat');
      await refreshBootstrap();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopyConvId = async () => {
    if (!thread?.conversationId) return;
    try {
      await navigator.clipboard.writeText(thread.conversationId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1600);
    } catch {
      setBannerError(`会话 ID：${thread.conversationId}`);
    }
  };

  const handleSaveMemory = async () => {
    if (!selectedBot || memorySaving) return;
    setMemorySaving(true);
    setBannerError(null);
    try {
      const saved = await api.saveMemory(selectedBot.id, memoryContent);
      setMemorySavedContent(saved.content);
      setMemoryPath(saved.path);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setMemorySaving(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBot || savingSettings) return;
    setSavingSettings(true);
    setBannerError(null);
    try {
      await api.saveBot({ ...settingsDraft, id: selectedBot.id });
      await refreshBootstrap();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const handleDeleteBot = async () => {
    if (!selectedBot) return;
    setBannerError(null);
    try {
      await api.deleteBot(selectedBot.id);
      setConfirmDelete(false);
      await refreshBootstrap();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBotDraft.name?.trim()) return;
    setBannerError(null);
    try {
      const res = await api.saveBot(newBotDraft);
      setShowCreateModal(false);
      setNewBotDraft({
        name: '',
        avatar: '🤖',
        accent: '#315fc4',
        role: '',
        model: 'flash',
        projectId: '',
        systemPrompt: '',
        pinned: false,
      });
      await refreshBootstrap();
      setSelectedBotId(res.bot.id);
      setActiveTab('chat');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSelectInboxItem = async (item: InboxItem) => {
    if (!item.botId) return;
    setSelectedBotId(item.botId);
    setActiveTab('chat');
    try {
      const updated = await api.manageThread(item.botId, item.conversationId, 'activate');
      setThread(updated);
      await refreshBootstrap();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleThreadAction = async (
    conversationId: string,
    action: 'activate' | 'rename' | 'archive' | 'unarchive',
    title?: string,
  ) => {
    if (!selectedBot) return;
    setBannerError(null);
    try {
      const updated = await api.manageThread(selectedBot.id, conversationId, action, title);
      if (action === 'activate') {
        setThread(updated);
        setActiveTab('chat');
      } else {
        await loadThreadsList(selectedBot.id, includeArchived);
        if (thread?.conversationId === conversationId && action === 'archive') {
          setThread(updated);
        }
      }
      setRenamingId(null);
      await refreshBootstrap();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const memoryDirty = memoryContent !== memorySavedContent;
  const quickPrompts =
    (selectedBot && DEFAULT_QUICK_PROMPTS[selectedBot.id]) || [
      '请先介绍你的职责，并确认你已读取当前记忆文件',
      '帮我总结接下来应该推进的重点任务',
    ];

  return (
    <div className="app-shell">
      {!railCollapsed ? (
        <aside className="left-rail">
          <div className="rail-header">
            <div className="rail-title-row">
              <span className="rail-title">AGY Bots</span>
              <span className={`conn-pill ${lsConnected ? 'is-online' : 'is-offline'}`}>
                <span className="conn-dot" />
                {lsConnected ? '已连接 AGY' : '未发现宿主'}
              </span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setShowCreateModal(true)}
            >
              + 新建
            </button>
          </div>

          <div className="rail-controls">
            <input
              type="search"
              className="search-input"
              placeholder={railMode === 'roster' ? '搜索 Bot…' : '搜索收件箱…'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            <div className="segmented">
              <button
                type="button"
                className={railMode === 'roster' ? 'is-active' : ''}
                onClick={() => setRailMode('roster')}
              >
                花名册 ({bots.length})
              </button>
              <button
                type="button"
                className={railMode === 'inbox' ? 'is-active' : ''}
                onClick={() => setRailMode('inbox')}
              >
                收件箱 ({inbox.length})
              </button>
            </div>
          </div>

          <div className="rail-list">
            {railMode === 'roster' ? (
              filteredBots.length === 0 ? (
                <div className="empty-hint">暂无匹配的 Bot</div>
              ) : (
                filteredBots.map((bot) => {
                  const isSelected = selectedBot?.id === bot.id;
                  const isRunning = bot.runState === 'RUN_STATE_RUNNING';
                  return (
                    <button
                      key={bot.id}
                      type="button"
                      className={`roster-card ${isSelected ? 'is-selected' : ''}`}
                      onClick={() => setSelectedBotId(bot.id)}
                    >
                      <span
                        className="bot-avatar"
                        style={{ borderColor: bot.accent || '#315fc4' }}
                      >
                        {bot.avatar}
                      </span>
                      <div className="roster-card-body">
                        <div className="roster-card-top">
                          <span className="roster-name">
                            {bot.pinned ? '📌 ' : ''}
                            {bot.name}
                          </span>
                          <span className="roster-time">{formatTime(bot.lastUpdatedAt)}</span>
                        </div>
                        <div className="roster-sub">
                          <span className="roster-preview">
                            {bot.lastPreview || bot.role || '点击开始对话'}
                          </span>
                          {isRunning ? (
                            <span className="badge badge-running" title="运行中">
                              运行中
                            </span>
                          ) : (bot.unreadCount ?? 0) > 0 ? (
                            <span className="badge badge-unread">{bot.unreadCount}</span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  );
                })
              )
            ) : filteredInbox.length === 0 ? (
              <div className="empty-hint">暂无 AGY Bot 会话记录</div>
            ) : (
              filteredInbox.map((item) => (
                <button
                  key={item.conversationId}
                  type="button"
                  className={`inbox-card ${
                    thread?.conversationId === item.conversationId ? 'is-selected' : ''
                  }`}
                  onClick={() => void handleSelectInboxItem(item)}
                >
                  <div className="inbox-card-top">
                    <span className="inbox-bot-badge">
                      {item.botAvatar} {item.botName}
                    </span>
                    <span
                      className={`status-pill ${
                        item.runState === 'RUN_STATE_RUNNING' ? 'is-running' : 'is-idle'
                      }`}
                    >
                      {item.runState === 'RUN_STATE_RUNNING' ? '运行中' : '空闲'}
                    </span>
                  </div>
                  <div className="inbox-title">{item.title}</div>
                  <div className="inbox-meta">
                    <span>{item.isActiveForBot ? '当前活跃会话' : '历史会话'}</span>
                    <span>{formatTime(item.updateTime)}</span>
                  </div>
                </button>
              ))
            )}
          </div>
        </aside>
      ) : null}

      <main className="workspace">
        {bannerError ? (
          <div className="error-banner">
            <span>{bannerError}</span>
            <button type="button" className="btn-link" onClick={() => setBannerError(null)}>
              关闭
            </button>
          </div>
        ) : null}

        {!selectedBot ? (
          <div className="workspace-empty">
            <p>还没有 Bot，点击左上角「+ 新建」创建一个专属角色。</p>
            <button type="button" className="btn btn-primary" onClick={() => setShowCreateModal(true)}>
              + 新建第一个 Bot
            </button>
          </div>
        ) : (
          <>
            <header className="ws-header">
              <div className="ws-identity">
                <button
                  type="button"
                  className="btn-icon"
                  title={railCollapsed ? '展开左侧列表' : '收起左侧列表'}
                  onClick={() => setRailCollapsed((v) => !v)}
                >
                  {railCollapsed ? '☰' : '◧'}
                </button>
                <span
                  className="bot-avatar bot-avatar-lg"
                  style={{ borderColor: selectedBot.accent || '#315fc4' }}
                >
                  {selectedBot.avatar}
                </span>
                <div className="ws-title-group">
                  <div className="ws-name-row">
                    <h2 className="ws-name">{selectedBot.name}</h2>
                    <span className="model-pill">{selectedBot.model}</span>
                    <span
                      className={`status-pill ${
                        thread?.runState === 'RUN_STATE_RUNNING' ? 'is-running' : 'is-idle'
                      }`}
                    >
                      {thread?.runState === 'RUN_STATE_RUNNING' ? '运行中' : '空闲'}
                    </span>
                  </div>
                  <div className="ws-role">{selectedBot.role || '专属角色助手'}</div>
                </div>
              </div>

              <div className="ws-actions">
                {thread?.conversationId ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void handleCopyConvId()}
                    title={`复制会话 ID: ${thread.conversationId}`}
                  >
                    {copiedId ? '已复制 ID' : `#${thread.conversationId.slice(0, 8)}`}
                  </button>
                ) : null}
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void handleStartNewThread()}
                >
                  + 新会话
                </button>
              </div>
            </header>

            <nav className="ws-tabs">
              {(
                [
                  ['chat', '对话'],
                  ['memory', `记忆${memoryDirty ? ' •' : ''}`],
                  ['threads', '会话'],
                  ['settings', '设置'],
                ] as [WorkspaceTab, string][]
              ).map(([tabId, label]) => (
                <button
                  key={tabId}
                  type="button"
                  className={`ws-tab ${activeTab === tabId ? 'is-active' : ''}`}
                  onClick={() => setActiveTab(tabId)}
                >
                  {label}
                </button>
              ))}
            </nav>

            {activeTab === 'chat' ? (
              <section className="chat-pane">
                <div className="chat-scroll" ref={chatScrollRef}>
                  {threadLoading && !thread ? (
                    <div className="empty-hint">正在读取会话记录…</div>
                  ) : !thread || thread.messages.length === 0 ? (
                    <div className="chat-empty">
                      <div className="chat-empty-avatar">{selectedBot.avatar}</div>
                      <h3>开始与「{selectedBot.name}」对话</h3>
                      <p>
                        首次发送消息会自动创建一条绑定人设与专属记忆的原生 Antigravity 会话，后续消息会持续在同一条线程中追加。
                      </p>
                      <div className="quick-chips">
                        {quickPrompts.map((qp) => (
                          <button
                            key={qp}
                            type="button"
                            className="chip-btn"
                            disabled={sending || !lsConnected}
                            onClick={() => void handleSend(qp)}
                          >
                            {qp}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="bubble-list">
                      {thread.messages.map((msg, idx) => (
                        <div
                          key={`${msg.stepIndex}-${idx}`}
                          className={`bubble-row ${msg.role === 'user' ? 'is-user' : 'is-assistant'}`}
                        >
                          <div className="bubble">
                            <div className="bubble-meta">
                              <span>{msg.role === 'user' ? '你' : selectedBot.name}</span>
                              {msg.model ? <span className="bubble-model">{msg.model}</span> : null}
                            </div>
                            <div className="bubble-body">
                              {msg.role === 'user' ? (
                                <div className="user-text">{msg.text}</div>
                              ) : (
                                <MarkdownView text={msg.text} />
                              )}
                            </div>
                          </div>
                        </div>
                      ))}

                      {thread.runState === 'RUN_STATE_RUNNING' ? (
                        <div className="running-indicator">
                          <span className="pulse-dot" />
                          <span>
                            思考 / 执行工具中…
                            {thread.toolStepsCount > 0 ? `（已调用 ${thread.toolStepsCount} 次工具` : ''}
                            {thread.activeTools.length > 0
                              ? ` · 最近：${thread.activeTools.join(', ')}`
                              : ''}
                            {thread.toolStepsCount > 0 ? '）' : ''}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  )}
                </div>

                <div className="composer-bar">
                  <textarea
                    className="composer-input"
                    rows={2}
                    placeholder={
                      lsConnected
                        ? `给 ${selectedBot.name} 发消息（Enter 发送，Shift+Enter 换行）`
                        : '未检测到运行中的 Antigravity Language Server'
                    }
                    value={composerText}
                    disabled={!lsConnected || sending}
                    onChange={(e) => setComposerText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary composer-send"
                    disabled={!lsConnected || sending || !composerText.trim()}
                    onClick={() => void handleSend()}
                  >
                    {sending ? '发送中…' : '发送'}
                  </button>
                </div>
              </section>
            ) : null}

            {activeTab === 'memory' ? (
              <section className="memory-pane">
                <div className="pane-toolbar">
                  <div className="path-label" title={memoryPath}>
                    文件：{memoryPath || `memory/${selectedBot.id}.md`}
                  </div>
                  <div className="toolbar-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={memoryLoading}
                      onClick={() => void loadMemory(selectedBot.id)}
                    >
                      重新读取
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={!memoryDirty || memorySaving}
                      onClick={() => void handleSaveMemory()}
                    >
                      {memorySaving ? '保存中…' : memoryDirty ? '保存记忆' : '已保存'}
                    </button>
                  </div>
                </div>
                <textarea
                  className="memory-editor"
                  value={memoryContent}
                  disabled={memoryLoading}
                  onChange={(e) => setMemoryContent(e.target.value)}
                  placeholder="在这里编辑该 Bot 的长期 Markdown 记忆…"
                />
              </section>
            ) : null}

            {activeTab === 'threads' ? (
              <section className="threads-pane">
                <div className="pane-toolbar">
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={includeArchived}
                      onChange={(e) => setIncludeArchived(e.target.checked)}
                    />
                    显示已归档会话
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={threadsLoading}
                    onClick={() => void loadThreadsList(selectedBot.id, includeArchived)}
                  >
                    刷新列表
                  </button>
                </div>

                {threadsLoading ? (
                  <div className="empty-hint">正在加载会话列表…</div>
                ) : threadsList.length === 0 ? (
                  <div className="empty-hint">该 Bot 还没有关联任何原生会话，回「对话」发第一条消息即可创建。</div>
                ) : (
                  <div className="threads-list">
                    {threadsList.map((item) => (
                      <div
                        key={item.conversationId}
                        className={`thread-row ${item.isActive ? 'is-active' : ''}`}
                      >
                        <div className="thread-main">
                          {renamingId === item.conversationId ? (
                            <div className="rename-row">
                              <input
                                type="text"
                                className="text-input"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                              />
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() =>
                                  void handleThreadAction(item.conversationId, 'rename', renameDraft)
                                }
                              >
                                保存
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => setRenamingId(null)}
                              >
                                取消
                              </button>
                            </div>
                          ) : (
                            <div className="thread-title-row">
                              <span className="thread-title">{item.title}</span>
                              {item.isActive ? <span className="badge badge-active">当前</span> : null}
                              {item.archived ? <span className="badge">已归档</span> : null}
                              <span
                                className={`status-pill ${
                                  item.runState === 'RUN_STATE_RUNNING' ? 'is-running' : 'is-idle'
                                }`}
                              >
                                {item.runState === 'RUN_STATE_RUNNING' ? '运行中' : '空闲'}
                              </span>
                            </div>
                          )}
                          <div className="thread-sub">
                            <span>#{item.conversationId.slice(0, 8)}</span>
                            <span>{formatTime(item.updateTime)}</span>
                          </div>
                        </div>
                        <div className="thread-actions">
                          {!item.isActive && !item.archived ? (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => void handleThreadAction(item.conversationId, 'activate')}
                            >
                              切到此会话
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => {
                              setRenamingId(item.conversationId);
                              setRenameDraft(item.title);
                            }}
                          >
                            改名
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() =>
                              void handleThreadAction(
                                item.conversationId,
                                item.archived ? 'unarchive' : 'archive',
                              )
                            }
                          >
                            {item.archived ? '恢复' : '归档'}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ) : null}

            {activeTab === 'settings' ? (
              <section className="settings-pane">
                <form className="settings-form" onSubmit={handleSaveSettings}>
                  <div className="form-row-2">
                    <label className="field">
                      <span>Bot 名称</span>
                      <input
                        type="text"
                        className="text-input"
                        required
                        value={settingsDraft.name || ''}
                        onChange={(e) => setSettingsDraft((d) => ({ ...d, name: e.target.value }))}
                      />
                    </label>
                    <label className="field">
                      <span>头像 Emoji</span>
                      <input
                        type="text"
                        className="text-input"
                        maxLength={8}
                        value={settingsDraft.avatar || ''}
                        onChange={(e) => setSettingsDraft((d) => ({ ...d, avatar: e.target.value }))}
                      />
                    </label>
                  </div>

                  <label className="field">
                    <span>一句话定位</span>
                    <input
                      type="text"
                      className="text-input"
                      value={settingsDraft.role || ''}
                      onChange={(e) => setSettingsDraft((d) => ({ ...d, role: e.target.value }))}
                    />
                  </label>

                  <div className="field">
                    <span>强调色</span>
                    <div className="swatch-row">
                      {ACCENT_SWATCHES.map((color) => (
                        <button
                          key={color}
                          type="button"
                          className={`swatch ${settingsDraft.accent === color ? 'is-selected' : ''}`}
                          style={{ background: color }}
                          onClick={() => setSettingsDraft((d) => ({ ...d, accent: color }))}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="form-row-2">
                    <label className="field">
                      <span>模型选择</span>
                      <select
                        className="text-input"
                        value={customModelMode ? '__custom__' : settingsDraft.model || 'flash'}
                        onChange={(e) => {
                          if (e.target.value === '__custom__') {
                            setCustomModelMode(true);
                          } else {
                            setCustomModelMode(false);
                            setSettingsDraft((d) => ({ ...d, model: e.target.value }));
                          }
                        }}
                      >
                        {MODEL_PRESETS.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                        <option value="__custom__">自定义模型 ID…</option>
                      </select>
                    </label>

                    {customModelMode ? (
                      <label className="field">
                        <span>自定义模型 ID</span>
                        <input
                          type="text"
                          className="text-input"
                          value={settingsDraft.model || ''}
                          onChange={(e) => setSettingsDraft((d) => ({ ...d, model: e.target.value }))}
                          placeholder="例如 gemini-4-neon-xhigh"
                        />
                      </label>
                    ) : (
                      <label className="field">
                        <span>默认关联项目（可选）</span>
                        <select
                          className="text-input"
                          value={settingsDraft.projectId || ''}
                          onChange={(e) =>
                            setSettingsDraft((d) => ({ ...d, projectId: e.target.value }))
                          }
                        >
                          <option value="">不绑定特定项目</option>
                          {projects.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.label} ({p.id.slice(0, 8)})
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </div>

                  {customModelMode ? (
                    <label className="field">
                      <span>默认关联项目 ID（可选）</span>
                      <input
                        type="text"
                        className="text-input"
                        value={settingsDraft.projectId || ''}
                        onChange={(e) =>
                          setSettingsDraft((d) => ({ ...d, projectId: e.target.value }))
                        }
                        placeholder="留空则不绑定"
                      />
                    </label>
                  ) : null}

                  <label className="field">
                    <span>人设与工作指令（System Prompt）</span>
                    <textarea
                      className="text-input textarea-tall"
                      rows={5}
                      value={settingsDraft.systemPrompt || ''}
                      onChange={(e) =>
                        setSettingsDraft((d) => ({ ...d, systemPrompt: e.target.value }))
                      }
                    />
                  </label>

                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={Boolean(settingsDraft.pinned)}
                      onChange={(e) => setSettingsDraft((d) => ({ ...d, pinned: e.target.checked }))}
                    />
                    置顶到花名册顶部
                  </label>

                  <div className="settings-footer">
                    <button type="submit" className="btn btn-primary" disabled={savingSettings}>
                      {savingSettings ? '保存中…' : '保存设置'}
                    </button>

                    {!confirmDelete ? (
                      <button
                        type="button"
                        className="btn btn-danger-ghost"
                        onClick={() => setConfirmDelete(true)}
                      >
                        删除 Bot
                      </button>
                    ) : (
                      <div className="confirm-delete-row">
                        <span>确认删除（同时清理本地记忆文件）？</span>
                        <button
                          type="button"
                          className="btn btn-danger btn-sm"
                          onClick={() => void handleDeleteBot()}
                        >
                          确认删除
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setConfirmDelete(false)}
                        >
                          取消
                        </button>
                      </div>
                    )}
                  </div>
                </form>
              </section>
            ) : null}
          </>
        )}
      </main>

      {showCreateModal ? (
        <div className="modal-backdrop" onClick={() => setShowCreateModal(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>新建 Bot</h3>
              <button
                type="button"
                className="btn-icon"
                onClick={() => setShowCreateModal(false)}
              >
                ✕
              </button>
            </div>
            <form className="settings-form" onSubmit={handleCreateBot}>
              <div className="form-row-2">
                <label className="field">
                  <span>名称</span>
                  <input
                    type="text"
                    className="text-input"
                    required
                    autoFocus
                    placeholder="例如：架构顾问"
                    value={newBotDraft.name || ''}
                    onChange={(e) => setNewBotDraft((d) => ({ ...d, name: e.target.value }))}
                  />
                </label>
                <label className="field">
                  <span>头像 Emoji</span>
                  <input
                    type="text"
                    className="text-input"
                    maxLength={8}
                    value={newBotDraft.avatar || '🤖'}
                    onChange={(e) => setNewBotDraft((d) => ({ ...d, avatar: e.target.value }))}
                  />
                </label>
              </div>
              <label className="field">
                <span>定位</span>
                <input
                  type="text"
                  className="text-input"
                  placeholder="例如：系统边界设计与性能评估"
                  value={newBotDraft.role || ''}
                  onChange={(e) => setNewBotDraft((d) => ({ ...d, role: e.target.value }))}
                />
              </label>
              <label className="field">
                <span>默认模型</span>
                <select
                  className="text-input"
                  value={newBotDraft.model || 'flash'}
                  onChange={(e) => setNewBotDraft((d) => ({ ...d, model: e.target.value }))}
                >
                  {MODEL_PRESETS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>人设指令</span>
                <textarea
                  className="text-input"
                  rows={4}
                  placeholder="描述这个 Bot 的专长、输出风格和行为约束…"
                  value={newBotDraft.systemPrompt || ''}
                  onChange={(e) =>
                    setNewBotDraft((d) => ({ ...d, systemPrompt: e.target.value }))
                  }
                />
              </label>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setShowCreateModal(false)}
                >
                  取消
                </button>
                <button type="submit" className="btn btn-primary">
                  创建 Bot
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
