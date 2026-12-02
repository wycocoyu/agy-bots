import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import type {
  BootstrapPayload,
  BotRecord,
  MemoryPayload,
  ThreadPayload,
  ThreadSummary,
} from './types';

export interface HostBridgeCallbacks {
  onInitialBootstrap?: (payload: BootstrapPayload) => void;
  onError?: (err: Error) => void;
}

class AgyBotsApi {
  private app: App;
  private connectPromise: Promise<void> | null = null;
  private callbacks: HostBridgeCallbacks = {};
  private inFlightCount = 0;

  constructor() {
    this.app = new App({ name: 'AGY Bots', version: '0.1.0' }, {}, { autoResize: false });
  }

  private applyThemeFromContext(ctx?: McpUiHostContext) {
    if (!ctx) return;
    if (ctx.theme) applyDocumentTheme(ctx.theme);
    if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  }

  async connect(callbacks: HostBridgeCallbacks = {}): Promise<void> {
    this.callbacks = callbacks;
    if (this.connectPromise) return this.connectPromise;

    // Register handlers before connect() so initial toolresult and context changes are not missed.
    this.app.ontoolinput = () => {};
    this.app.ontoolresult = (result) => {
      const sc = result?.structuredContent as unknown as BootstrapPayload | undefined;
      if (sc && Array.isArray(sc.bots)) {
        this.callbacks.onInitialBootstrap?.(sc);
      }
    };
    this.app.onhostcontextchanged = (ctx) => {
      this.applyThemeFromContext(ctx);
    };

    this.connectPromise = (async () => {
      await this.app.connect();
      this.applyThemeFromContext(this.app.getHostContext());
    })().catch((err) => {
      this.connectPromise = null;
      const error = err instanceof Error ? err : new Error(String(err));
      this.callbacks.onError?.(error);
      throw error;
    });

    return this.connectPromise;
  }

  get activeInFlight(): number {
    return this.inFlightCount;
  }

  async call<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    await this.connect(this.callbacks);
    this.inFlightCount += 1;
    try {
      const result = await this.app.callServerTool({ name, arguments: args });
      if (result?.isError) {
        const msg =
          result.content?.map((c) => ('text' in c ? c.text : '')).filter(Boolean).join('\n') ||
          `Tool ${name} failed`;
        throw new Error(msg);
      }
      return (result?.structuredContent ?? {}) as T;
    } finally {
      this.inFlightCount = Math.max(0, this.inFlightCount - 1);
    }
  }

  bootstrap(): Promise<BootstrapPayload> {
    return this.call<BootstrapPayload>('bots_bootstrap');
  }

  saveBot(bot: Partial<BotRecord>): Promise<{ bot: BotRecord }> {
    return this.call<{ bot: BotRecord }>('bots_save', bot as Record<string, unknown>);
  }

  deleteBot(botId: string): Promise<{ deleted: boolean; botId: string }> {
    return this.call<{ deleted: boolean; botId: string }>('bots_delete', { botId });
  }

  getMemory(botId: string): Promise<MemoryPayload> {
    return this.call<MemoryPayload>('bots_get_memory', { botId });
  }

  saveMemory(botId: string, content: string): Promise<MemoryPayload> {
    return this.call<MemoryPayload>('bots_save_memory', { botId, content });
  }

  getThread(botId: string, conversationId?: string, markRead = false): Promise<ThreadPayload> {
    return this.call<ThreadPayload>('bots_get_thread', {
      botId,
      ...(conversationId ? { conversationId } : {}),
      markRead,
    });
  }

  listThreads(
    botId: string,
    includeArchived = false,
  ): Promise<{ botId: string; activeConversationId: string; threads: ThreadSummary[] }> {
    return this.call('bots_list_threads', { botId, includeArchived });
  }

  manageThread(
    botId: string,
    conversationId: string,
    action: 'activate' | 'rename' | 'archive' | 'unarchive',
    title?: string,
  ): Promise<ThreadPayload> {
    return this.call<ThreadPayload>('bots_manage_thread', {
      botId,
      conversationId,
      action,
      ...(title ? { title } : {}),
    });
  }

  sendMessage(botId: string, text: string, newThread = false): Promise<ThreadPayload> {
    return this.call<ThreadPayload>('bots_send_message', { botId, text, newThread });
  }
}

export const api = new AgyBotsApi();
