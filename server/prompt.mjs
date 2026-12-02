export const PREAMBLE_START = '<!-- AGY_BOT_PREAMBLE_START -->';
export const PREAMBLE_END = '<!-- AGY_BOT_PREAMBLE_END -->';

const MAX_MEMORY_CHARS = 8000;

export function composeBotPrompt({ bot, memoryPath, memoryContent, userMessage }) {
  const rawMemory = String(memoryContent || '').trim();
  const truncatedMemory =
    rawMemory.length > MAX_MEMORY_CHARS
      ? `${rawMemory.slice(0, MAX_MEMORY_CHARS)}\n...(truncated)`
      : rawMemory || '(暂无记忆内容)';

  const persona = String(bot?.systemPrompt || '').trim() || `你是 ${bot?.name || 'AGY Bot'}。`;

  const preamble = [
    PREAMBLE_START,
    `[Bot Persona: ${bot?.name || bot?.id || 'Bot'}]`,
    persona,
    '',
    '[Bot Memory File]',
    `Path: ${memoryPath}`,
    'When the user asks you to remember persistent preferences, facts, or decisions for this role, update this Markdown file directly.',
    'Current memory:',
    truncatedMemory,
    PREAMBLE_END,
  ].join('\n');

  return `${preamble}\n\n${String(userMessage || '').trim()}`;
}

export function stripBotPreamble(text) {
  const input = String(text || '');
  const fullBlockRe = /<!--\s*AGY_BOT_PREAMBLE_START\s*-->[\s\S]*?<!--\s*AGY_BOT_PREAMBLE_END\s*-->\s*/g;
  const cleaned = input.replace(fullBlockRe, '').trim();
  if (cleaned !== input.trim()) return cleaned;

  const startIdx = input.indexOf(PREAMBLE_START);
  if (startIdx >= 0) {
    const endIdx = input.indexOf(PREAMBLE_END, startIdx);
    if (endIdx < 0) {
      return input.slice(0, startIdx).trim();
    }
  }
  return input.trim();
}
