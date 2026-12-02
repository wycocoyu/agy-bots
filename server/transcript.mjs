import { access, readFile } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { stripBotPreamble } from './prompt.mjs';

const VALID_CONVERSATION_ID_RE = /^[a-f0-9-]{8,64}$/i;

async function fileExists(path) {
  try {
    await access(path, fsConstants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveDefaultBrainRoot() {
  const appDataDir = process.env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
  return join(appDataDir, 'brain');
}

export async function resolveTranscriptPath(conversationId, { brainRoot } = {}) {
  const id = String(conversationId || '').trim();
  if (!VALID_CONVERSATION_ID_RE.test(id)) return null;
  const root = brainRoot || resolveDefaultBrainRoot();
  const logsDir = join(root, id, '.system_generated', 'logs');
  const fullPath = join(logsDir, 'transcript_full.jsonl');
  if (await fileExists(fullPath)) return fullPath;
  const compactPath = join(logsDir, 'transcript.jsonl');
  if (await fileExists(compactPath)) return compactPath;
  return null;
}

function extractUserInputText(rawContent) {
  const content = String(rawContent || '');
  const userReqMatch = content.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/);
  let body = userReqMatch ? userReqMatch[1] : content;
  body = body.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/g, '');
  return stripBotPreamble(body);
}

/**
 * Extracts follow-up user messages injected via `agentapi send-message`
 * which appear as SYSTEM_MESSAGE steps while filtering out internal SDK hooks.
 */
export function extractFollowUpSystemMessage(rawContent) {
  const content = String(rawContent || '');
  if (!content.trim()) return null;

  // Match real `agentapi send-message` payloads embedded in <SYSTEM_MESSAGE>.
  const agentMsgMatch = content.match(
    /(?:^|\n)\[Message\][^\n]*?\bsender=system\b[^\n]*?\bcontent=([\s\S]+?)(?:\s*<\/SYSTEM_MESSAGE>|$)/,
  );
  if (agentMsgMatch) {
    return stripBotPreamble(agentMsgMatch[1]);
  }

  // Ignore internal host/hook system messages.
  if (
    content.includes('The following is a <SYSTEM_MESSAGE>') ||
    content.includes('<SESSION-NAMING') ||
    content.includes('[agy-fast startup snapshot]') ||
    content.includes('[SESSION-NAMING')
  ) {
    return null;
  }

  // Match XML-style tags if agentapi wraps message content.
  const tagged = content.match(/<(?:USER_MESSAGE|MESSAGE_CONTENT|AGENT_MESSAGE)>\s*([\s\S]*?)\s*<\/(?:USER_MESSAGE|MESSAGE_CONTENT|AGENT_MESSAGE)>/);
  if (tagged) {
    return stripBotPreamble(tagged[1]);
  }

  const senderPrefix = content.match(
    /^(?:Message from [^:\n]+:\s*\n?|\[Message\][^\n]*content=)([\s\S]+)$/,
  );
  if (senderPrefix) {
    return stripBotPreamble(senderPrefix[1]);
  }

  return null;
}

function getToolNames(toolCalls) {
  if (!Array.isArray(toolCalls)) return [];
  const names = [];
  for (const tc of toolCalls) {
    const name = tc?.name || tc?.function?.name || tc?.tool_name;
    if (typeof name === 'string' && name) names.push(name);
  }
  return names;
}

export function parseTranscriptContent(rawText) {
  const messages = [];
  let latestStepIndex = -1;
  let latestAssistantStepIndex = -1;
  let latestAssistantPreview = '';
  let toolStepsCount = 0;
  let activeTools = [];

  const lines = String(rawText || '').split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      // Ignore partial trailing line while language server is actively appending.
      continue;
    }

    const stepIndex = Number.isFinite(entry?.step_index) ? Number(entry.step_index) : -1;
    if (stepIndex > latestStepIndex) latestStepIndex = stepIndex;
    const createdAt = typeof entry?.created_at === 'string' ? entry.created_at : '';

    if (entry?.type === 'USER_INPUT') {
      const text = extractUserInputText(entry.content);
      if (text) {
        messages.push({ role: 'user', text, stepIndex, createdAt });
      }
      continue;
    }

    if (entry?.type === 'SYSTEM_MESSAGE') {
      const followUp = extractFollowUpSystemMessage(entry.content);
      if (followUp) {
        messages.push({ role: 'user', text: followUp, stepIndex, createdAt });
      }
      continue;
    }

    if (entry?.type === 'PLANNER_RESPONSE') {
      const toolNames = getToolNames(entry.tool_calls);
      if (toolNames.length > 0) {
        toolStepsCount += toolNames.length;
        activeTools = toolNames;
      }

      const text = typeof entry.content === 'string' ? entry.content.trim() : '';
      if (text) {
        messages.push({
          role: 'assistant',
          text,
          model: typeof entry.model === 'string' ? entry.model : '',
          stepIndex,
          createdAt,
          thinkingPreview: typeof entry.thinking === 'string' ? entry.thinking.slice(0, 200) : '',
        });
        if (stepIndex >= latestAssistantStepIndex) {
          latestAssistantStepIndex = stepIndex;
          latestAssistantPreview = text.replace(/\s+/g, ' ').slice(0, 140);
        }
        activeTools = [];
      }
    }
  }

  return {
    messages,
    latestStepIndex,
    latestAssistantStepIndex,
    latestAssistantPreview,
    toolStepsCount,
    activeTools,
  };
}

export async function readConversationTranscript(conversationId, options = {}) {
  const path = await resolveTranscriptPath(conversationId, options);
  if (!path) {
    return {
      path: null,
      messages: [],
      latestStepIndex: -1,
      latestAssistantStepIndex: -1,
      latestAssistantPreview: '',
      toolStepsCount: 0,
      activeTools: [],
    };
  }
  const raw = await readFile(path, 'utf8');
  return {
    path,
    ...parseTranscriptContent(raw),
  };
}
