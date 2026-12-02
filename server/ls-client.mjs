import { execFile } from 'node:child_process';
import { access, readdir, readFile, stat } from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function isProcessAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

async function probeHealthz(address, timeoutMs = 800) {
  try {
    const res = await fetch(`http://${address}/healthz`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function resolveAgentApiBin() {
  const explicit = process.env.ANTIGRAVITY_AGENTAPI_BIN;
  if (explicit) return explicit;
  const appDataDir = process.env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
  const bundled = join(appDataDir, 'bin', 'agentapi');
  try {
    await access(bundled, fsConstants.X_OK);
    return bundled;
  } catch {
    return 'agentapi';
  }
}

export function createLsClient() {
  const projectLabelCache = new Map();

  async function resolveLsEndpoint() {
    const envAddr = String(process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
    const envCsrf = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
    if (envAddr && envCsrf && (await probeHealthz(envAddr))) {
      return { address: envAddr, csrfToken: envCsrf };
    }

    const appDataDir = process.env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
    const daemonDir = join(appDataDir, 'daemon');
    let names = [];
    try {
      names = await readdir(daemonDir);
    } catch {
      return null;
    }

    const candidates = [];
    for (const name of names) {
      if (!/^hub_.*\.json$/.test(name)) continue;
      const fullPath = join(daemonDir, name);
      try {
        const [st, raw] = await Promise.all([stat(fullPath), readFile(fullPath, 'utf8')]);
        const data = JSON.parse(raw);
        const pid = Number(data?.pid);
        const httpPort = Number(data?.httpPort);
        const csrfToken = typeof data?.csrfToken === 'string' ? data.csrfToken : '';
        if (!isProcessAlive(pid) || !Number.isSafeInteger(httpPort) || httpPort <= 0 || !csrfToken) {
          continue;
        }
        candidates.push({
          address: `127.0.0.1:${httpPort}`,
          csrfToken,
          mtimeMs: st.mtimeMs,
        });
      } catch {
        // Skip unreadable or malformed daemon metadata files.
      }
    }

    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const c of candidates) {
      if (await probeHealthz(c.address)) {
        return { address: c.address, csrfToken: c.csrfToken };
      }
    }
    return null;
  }

  async function callConversationService(method, payload) {
    const endpoint = await resolveLsEndpoint();
    if (!endpoint) {
      throw new Error('Antigravity Language Server not found (no active daemon responding to /healthz)');
    }
    const url = `http://${endpoint.address}/product.v1.ConversationService/${method}`;
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': endpoint.csrfToken,
        },
        body: JSON.stringify(payload || {}),
        signal: AbortSignal.timeout(15000),
      });
    } catch (err) {
      throw new Error(`ConversationService/${method} request failed: ${err?.message || 'network error'}`);
    }

    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = null;
    }

    if (!res.ok) {
      const msg = json?.message || text.slice(0, 200) || `HTTP ${res.status}`;
      throw new Error(`ConversationService/${method} failed (${res.status}): ${msg}`);
    }
    return json || {};
  }

  function buildAgentApiEnv(endpoint, projectId = '') {
    const cleanEnv = {
      ...process.env,
      ANTIGRAVITY_LS_ADDRESS: endpoint.address,
      ANTIGRAVITY_CSRF_TOKEN: endpoint.csrfToken,
    };
    delete cleanEnv.ANTIGRAVITY_CONVERSATION_ID;
    delete cleanEnv.ANTIGRAVITY_TRAJECTORY_ID;
    delete cleanEnv.ANTIGRAVITY_PROJECT_ID;
    delete cleanEnv.ANTIGRAVITY_AGENT;
    delete cleanEnv.ANTIGRAVITY_SOURCE_METADATA;
    const pid = String(projectId || '').trim();
    if (pid && pid !== 'outside-of-project') {
      cleanEnv.ANTIGRAVITY_PROJECT_ID = pid;
    }
    return cleanEnv;
  }

  async function getConversationMetadataViaAgentApi(endpoint, conversationId) {
    const bin = await resolveAgentApiBin();
    const { stdout } = await execFileAsync(bin, ['get-conversation-metadata', conversationId], {
      env: buildAgentApiEnv(endpoint),
      timeout: 5000,
    });
    return JSON.parse(stdout);
  }

  return {
    async getStatus() {
      const endpoint = await resolveLsEndpoint();
      return endpoint
        ? { connected: true, address: endpoint.address }
        : { connected: false, address: '' };
    },

    async createConversation({ title, model, tags, projectId, prompt }) {
      const body = {};
      if (title) body.title = title;
      if (model) body.model = model;
      if (Array.isArray(tags) && tags.length > 0) body.tags = tags;
      if (projectId) body.projectId = projectId;
      if (prompt) body.prompt = [{ text: String(prompt) }];
      const res = await callConversationService('CreateConversation', body);
      return res.conversation || res;
    },

    async listConversations({ pageSize = 50, pageToken, tags, projectId, includeArchived = false } = {}) {
      const body = { pageSize, includeArchived };
      if (pageToken) body.pageToken = pageToken;
      if (Array.isArray(tags) && tags.length > 0) body.tags = tags;
      if (projectId) body.projectId = projectId;
      const res = await callConversationService('ListConversations', body);
      return {
        conversations: Array.isArray(res.conversations) ? res.conversations : [],
        nextPageToken: res.nextPageToken || '',
      };
    },

    async getConversation(conversationId) {
      return callConversationService('GetConversation', { conversationId });
    },

    async updateConversation(conversationId, annotations) {
      const res = await callConversationService('UpdateConversation', {
        conversationId,
        annotations,
      });
      return res.conversation || res;
    },

    async deleteConversation(conversationId) {
      return callConversationService('DeleteConversation', { conversationId });
    },

    async sendFollowUpMessage(conversationId, text, title = '', targetProjectId = '') {
      const endpoint = await resolveLsEndpoint();
      if (!endpoint) {
        throw new Error('Antigravity Language Server not found for sendFollowUpMessage');
      }
      const bin = await resolveAgentApiBin();
      const args = ['send-message'];
      if (title) args.push(`--title=${title}`);
      args.push(String(conversationId), String(text));

      try {
        const { stdout, stderr } = await execFileAsync(bin, args, {
          env: buildAgentApiEnv(endpoint, targetProjectId),
          timeout: 30000,
        });
        return { ok: true, stdout: stdout.trim(), stderr: stderr.trim() };
      } catch (err) {
        const detail = err?.stderr?.trim() || err?.stdout?.trim() || err?.message || 'unknown error';
        throw new Error(`agentapi send-message failed: ${detail}`);
      }
    },

    async listDiscoveredProjects() {
      const endpoint = await resolveLsEndpoint();
      if (!endpoint) return [];

      const projects = new Map();
      const envProjectId = String(process.env.ANTIGRAVITY_PROJECT_ID || '').trim();
      if (envProjectId) {
        projects.set(envProjectId, {
          id: envProjectId,
          label: projectLabelCache.get(envProjectId) || `当前项目 (${envProjectId.slice(0, 8)})`,
        });
      }

      try {
        const { conversations } = await this.listConversations({ pageSize: 40, includeArchived: true });
        const sampleByProject = new Map();
        for (const conv of conversations) {
          const pid = String(conv?.metadata?.projectId || '').trim();
          if (!pid) continue;
          if (!sampleByProject.has(pid)) sampleByProject.set(pid, conv.id);
          if (!projects.has(pid)) {
            projects.set(pid, {
              id: pid,
              label: projectLabelCache.get(pid) || pid.slice(0, 8),
            });
          }
        }

        // Resolve workspace folder label at most once per unseen projectId (bounded to 6).
        let lookups = 0;
        for (const [pid, convId] of sampleByProject.entries()) {
          if (projectLabelCache.has(pid) || lookups >= 6) continue;
          lookups += 1;
          try {
            const meta = await getConversationMetadataViaAgentApi(endpoint, convId);
            const ws = meta?.response?.conversationMetadata?.metadata?.workspaces?.[0];
            const repoName = ws?.repository?.computedName;
            const folderUri = ws?.workspaceFolderAbsoluteUri;
            const folderName = folderUri ? folderUri.split('/').filter(Boolean).pop() : '';
            const label = repoName || folderName || pid.slice(0, 8);
            projectLabelCache.set(pid, label);
            projects.set(pid, { id: pid, label });
          } catch {
            projectLabelCache.set(pid, pid.slice(0, 8));
          }
        }
      } catch {
        // Ignore discovery failure and return partial list.
      }

      return [...projects.values()];
    },
  };
}
