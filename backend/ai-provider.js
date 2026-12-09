const Anthropic = require('@anthropic-ai/sdk');

const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const ANTHROPIC_URL = 'https://api.anthropic.com';
const CLAUDE_DEFAULT_MODEL = 'claude-sonnet-5-5';
const AI_KEY_FIELDS = ['openai_api_key', 'anthropic_api_key'];
const claudeContent = Symbol('claudeContent');

function providerForModel(model) {
  return /^claude-/i.test(model) ? 'anthropic' : 'openai';
}

function defaultAiModel() {
  const provider = process.env.AI_PROVIDER?.trim().toLowerCase();
  const openAiModel = process.env.OPENAI_MODEL?.trim();
  const claudeModel = process.env.ANTHROPIC_MODEL?.trim();
  if (provider === 'anthropic' || (provider !== 'openai' && (
    claudeModel || (!openAiModel && !process.env.OPENAI_API_KEY?.trim() && process.env.ANTHROPIC_API_KEY?.trim())
  ))) {
    return claudeModel || CLAUDE_DEFAULT_MODEL;
  }
  return openAiModel || 'gpt-5.4-mini';
}

function resolveAiCredentials(cfg, model) {
  const provider = providerForModel(model);
  const keyField = `${provider}_api_key`;
  const envName = keyField.toUpperCase();
  const savedKey = typeof cfg[keyField] === 'string' ? cfg[keyField].trim() : '';
  return { model, provider, envName, apiKey: savedKey || process.env[envName]?.trim() };
}

function requireAiKey(runtime) {
  if (runtime.apiKey) return;
  const error = new Error(`AI is not configured for ${runtime.model}. Set ${runtime.envName} in the backend environment or in AI Agents → Settings.`);
  error.httpStatus = 503;
  throw error;
}

function parseAiJson(content) {
  const text = content.trim();
  return JSON.parse(text.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
}

function anthropicMessages(messages) {
  const system = [];
  const turns = [];
  for (const msg of messages) {
    if (msg.role === 'system') {
      system.push(msg.content);
      continue;
    }
    const role = msg.role === 'tool' ? 'user' : msg.role;
    let content;
    if (msg.role === 'tool') {
      content = [{ type: 'tool_result', tool_use_id: msg.tool_call_id, content: msg.content, is_error: msg.is_error }];
    } else {
      content = msg[claudeContent] || (msg.content?.trim() ? [{ type: 'text', text: msg.content }] : []);
    }
    if (!content.length) continue;
    // Append blocks to a new array so signed assistant content stays intact.
    const last = turns.at(-1);
    if (last?.role === role) last.content.push(...content);
    else turns.push({ role, content: [...content] });
  }
  return { system: system.join('\n\n'), messages: turns };
}

async function requestAnthropic(messages, options) {
  const { model, apiKey, tools, maxTokens, json, onToken, signal } = options;
  const workspaceId = process.env.ANTHROPIC_WORKSPACE_ID?.trim();
  const client = new Anthropic({
    apiKey,
    baseURL: ANTHROPIC_URL,
    maxRetries: 0,
    fetch: globalThis.fetch,
    defaultHeaders: workspaceId ? { 'anthropic-workspace-id': workspaceId } : undefined,
  });
  const body = {
    ...anthropicMessages(messages),
    model,
    max_tokens: maxTokens === undefined ? 8192 : Math.max(maxTokens, 4096),
  };
  if (json) {
    body.system += '\n\nReturn only valid JSON, with no Markdown fences or commentary.';
    if (/^claude-(?:sonnet|opus)-5-5(?:$|-)/i.test(model)) {
      body.output_config = { effort: 'low' };
    }
  }
  if (tools?.length) {
    body.tools = tools.map(({ function: tool }) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
  }
  // Use the SDK's stream accumulator so tool inputs and signed thinking
  // blocks can be sent back exactly as received on the next tool round.
  const stream = client.messages.stream(body, { signal });
  if (onToken) {
    stream.on('text', onToken);
    stream.on('streamEvent', (event) => {
      if (event.type === 'content_block_start' && event.content_block.type === 'text' && event.content_block.text) {
        onToken(event.content_block.text);
      }
    });
  }
  const message = await stream.finalMessage();
  const content = message.content.filter((block) => block.type === 'text').map((block) => block.text).join('');
  const toolCalls = message.stop_reason === 'tool_use'
    ? message.content.filter((block) => block.type === 'tool_use').map((block) => ({
      id: block.id,
      type: 'function',
      function: { name: block.name, arguments: JSON.stringify(block.input) },
    }))
    : [];
  if (message.stop_reason === 'max_tokens' && (json || !content)) {
    throw new Error('The response reached its output token limit.');
  }
  if (message.stop_reason === 'refusal' && !content) {
    throw new Error('The model declined the request.');
  }
  return { role: 'assistant', content: content || null, tool_calls: toolCalls, [claudeContent]: message.content };
}

async function readOpenAiStream(response, onToken) {
  if (!response.body) throw new Error('Missing response stream.');
  let pending = '';
  let content = '';
  let finishReason;
  const tools = new Map();
  for await (const value of response.body.pipeThrough(new TextDecoderStream())) {
    pending += value;
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      if (data === '[DONE]') {
        return {
          role: 'assistant',
          content: content || null,
          tool_calls: finishReason === 'tool_calls'
            ? [...tools.entries()].sort(([a], [b]) => a - b).map(([, tool]) => tool)
            : [],
        };
      }
      const event = JSON.parse(data);
      if (event.error) throw new Error(event.error.message || 'Stream failed.');
      const choice = event.choices?.[0];
      if (choice?.finish_reason) finishReason = choice.finish_reason;
      const delta = choice?.delta;
      if (delta?.content) {
        content += delta.content;
        onToken(delta.content);
      }
      for (const part of delta?.tool_calls || []) {
        const tool = tools.get(part.index) || { id: '', type: 'function', function: { name: '', arguments: '' } };
        if (part.id) tool.id = part.id;
        tool.function.name += part.function?.name || '';
        tool.function.arguments += part.function?.arguments || '';
        tools.set(part.index, tool);
      }
    }
  }
  throw new Error('The response stream ended early.');
}

async function requestOpenAi(messages, options) {
  const { model, apiKey, tools, maxTokens, json, temperature, onToken, signal } = options;
  const body = { model, messages: messages.map(({ is_error, ...message }) => message), temperature };
  if (tools?.length) Object.assign(body, { tools, tool_choice: 'auto' });
  if (maxTokens !== undefined) body.max_completion_tokens = maxTokens;
  if (json === 'object') body.response_format = { type: 'json_object' };
  if (onToken) body.stream = true;

  const response = await fetch(OPENAI_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    const error = new Error(data.error?.message || 'Request failed.');
    error.status = response.status;
    throw error;
  }
  if (onToken) return readOpenAiStream(response, onToken);
  const data = await response.json();
  const choice = data.choices?.[0];
  if (!choice?.message) throw new Error('Missing assistant response.');
  return {
    role: 'assistant',
    content: choice.message.content ?? null,
    tool_calls: choice.finish_reason === 'length' ? [] : choice.message.tool_calls || [],
  };
}

async function requestAi(messages, options) {
  requireAiKey(options);
  const { apiKey, provider, signal, timeoutMs = provider === 'anthropic' ? 90_000 : 60_000 } = options;
  const timeout = AbortSignal.timeout(timeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const providerName = provider === 'anthropic' ? 'Anthropic' : 'OpenAI';
  try {
    const request = provider === 'anthropic' ? requestAnthropic : requestOpenAi;
    return await request(messages, { ...options, signal: requestSignal });
  } catch (err) {
    const detail = requestSignal.aborted
      ? (timeout.aborted ? 'Request timed out.' : 'Request cancelled.')
      : String(err.message || 'Request failed.').replaceAll(apiKey, '[redacted]').slice(0, 500);
    const error = new Error(`${providerName}${err.status ? ` (${err.status})` : ''}: ${detail}`);
    error.httpStatus = timeout.aborted ? 504 : 502;
    throw error;
  }
}

module.exports = {
  AI_KEY_FIELDS,
  defaultAiModel,
  resolveAiCredentials,
  requireAiKey,
  parseAiJson,
  requestAi,
};
