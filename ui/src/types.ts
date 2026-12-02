export interface BotRecord {
  id: string;
  name: string;
  avatar: string;
  accent: string;
  role: string;
  model: string;
  projectId: string;
  systemPrompt: string;
  pinned: boolean;
  activeConversationId: string;
  lastSeenStepIndex: number;
  createdAt: string;
  updatedAt: string;
  runState?: string;
  unreadCount?: number;
  lastPreview?: string;
  lastUpdatedAt?: string;
}

export interface InboxItem {
  conversationId: string;
  botId: string;
  botName: string;
  botAvatar: string;
  title: string;
  summary: string;
  runState: string;
  updateTime: string;
  isActiveForBot: boolean;
}

export interface DiscoveredProject {
  id: string;
  label: string;
}

export interface BootstrapPayload {
  lsConnected: boolean;
  lsAddressLabel: string;
  bots: BotRecord[];
  inbox: InboxItem[];
  projects: DiscoveredProject[];
}

export interface TranscriptMessage {
  role: 'user' | 'assistant';
  text: string;
  model?: string;
  stepIndex: number;
  createdAt: string;
  thinkingPreview?: string;
}

export interface ThreadPayload {
  botId: string;
  conversationId: string;
  title: string;
  runState: string;
  updateTime: string;
  messages: TranscriptMessage[];
  toolStepsCount: number;
  activeTools: string[];
  lastSeenStepIndex: number;
  createdNew?: boolean;
}

export interface ThreadSummary {
  conversationId: string;
  title: string;
  summary: string;
  runState: string;
  archived: boolean;
  updateTime: string;
  projectId: string;
  isActive: boolean;
}

export interface MemoryPayload {
  botId: string;
  path: string;
  content: string;
  bytes?: number;
}
