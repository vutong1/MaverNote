const assert = require('node:assert/strict');
const test = require('node:test');
const { defaultAiModel, resolveAiCredentials, requestAi, parseAiJson } = require('./ai-provider');

const OPENAI_KEY = 'test-openai-key';
const ANTHROPIC_KEY = 'test-anthropic-key';
const keys = { openai_api_key: OPENAI_KEY, anthropic_api_key: ANTHROPIC_KEY };
const history = [{ role: 'system', content: 'Workspace instructions' }, { role: 'user', content: 'Check my tasks.' }];
const tools = [{
  type: 'function',
  function: {
    name: 'list_tasks',
    description: 'Show tasks',
    parameters: { type: 'object', properties: { status: { type: 'string' } } },
  },
}];

function claudeStream(blocks, stopReason) {
  const events = [{
    type: 'message_start',
    message: { id: 'msg_test', role: 'assistant', content: [], usage: { input_tokens: 15, output_tokens: 0 } },
  }];
  for (const [index, [content_block, ...deltas]] of blocks.entries()) {
    events.push({ type: 'content_block_start', index, content_block });
    for (const delta of deltas) events.push({ type: 'content_block_delta', index, delta });
    events.push({ type: 'content_block_stop', index });
  }
  events.push({ type: 'message_delta', delta: { stop_reason: stopReason }, usage: { output_tokens: 20 } });
  events.push({ type: 'message_stop' });
  return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), {
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

test('Claude streams text and replays signed thinking and parallel tool results', async (t) => {
  const runtime = resolveAiCredentials(keys, 'claude-sonnet-5-5');
  const calls = [];
  const tokens = [];

  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(String(url), 'https://api.anthropic.com/v1/messages');
    const headers = new Headers(init.headers);
    assert.equal(headers.get('Authorization'), `Bearer ${ANTHROPIC_KEY}`);
    assert.equal(headers.get('x-api-key'), null);
    const body = JSON.parse(init.body);
    calls.push(body);
    if (calls.length === 1) {
      return claudeStream([
        [{ type: 'thinking', thinking: '', signature: '' }, { type: 'signature_delta', signature: 'signed_thinking' }],
        [{ type: 'text', text: '' }, { type: 'text_delta', text: 'Checking. ' }],
        [{ type: 'tool_use', id: 'toolu_1', name: 'list_tasks', input: {} },
          { type: 'input_json_delta', partial_json: '{"status":' },
          { type: 'input_json_delta', partial_json: '"Todo"}' }],
        [{ type: 'tool_use', id: 'toolu_2', name: 'list_tasks', input: {} }],
      ], 'tool_use');
    }
    return claudeStream([[{ type: 'text', text: '' }, { type: 'text_delta', text: 'All done.' }]], 'end_turn');
  });

  const first = await requestAi(history, { ...runtime, tools, temperature: 0.2, onToken: text => tokens.push(text) });
  assert.equal(first.tool_calls[0].function.arguments, '{"status":"Todo"}');
  assert.equal(first.content, 'Checking. ');
  assert.deepEqual(calls[0].tools[0], {
    name: 'list_tasks', description: 'Show tasks', input_schema: tools[0].function.parameters,
  });
  assert.equal(calls[0].system, 'Workspace instructions');
  assert.equal(calls[0].model, 'claude-sonnet-5-5');
  assert.equal('temperature' in calls[0], false);
  assert.equal(calls[0].stream, true);

  const second = await requestAi([
    ...history,
    first,
    { role: 'tool', tool_call_id: 'toolu_1', content: '[]', is_error: false },
    { role: 'tool', tool_call_id: 'toolu_2', content: '{"error":"no access"}', is_error: true },
  ], { ...runtime, tools, onToken: text => tokens.push(text) });
  assert.deepEqual(tokens, ['Checking. ', 'All done.']);
  assert.equal(second.content, 'All done.');
  assert.equal(calls[1].messages[1].content[0].signature, 'signed_thinking');
  assert.deepEqual(calls[1].messages[1].content[2].input, { status: 'Todo' });
  assert.deepEqual(calls[1].messages[2], {
    role: 'user',
    content: [
      { type: 'tool_result', tool_use_id: 'toolu_1', content: '[]', is_error: false },
      { type: 'tool_result', tool_use_id: 'toolu_2', content: '{"error":"no access"}', is_error: true },
    ],
  });
});

test('Opus returns JSON without sending sampling parameters', async (t) => {
  let body;
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    body = JSON.parse(init.body);
    return claudeStream([
      [{ type: 'text', text: '' }, { type: 'text_delta', text: '```json\n{"duration_minutes":30}\n```' }],
    ], 'end_turn');
  });
  const result = await requestAi(history, {
    ...resolveAiCredentials(keys, 'claude-opus-5-5'),
    json: 'object', maxTokens: 100, temperature: 0.1,
  });
  assert.deepEqual(parseAiJson(result.content), { duration_minutes: 30 });
  assert.equal(body.model, 'claude-opus-5-5');
  assert.equal('temperature' in body, false);
  assert.equal(body.output_config.effort, 'low');
  assert.ok(body.max_tokens > 100);
});

test('OpenAI keeps Chat Completions JSON and tool streaming', async (t) => {
  const runtime = resolveAiCredentials(keys, 'gpt-5.4-mini');
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(init.headers.Authorization, `Bearer ${OPENAI_KEY}`);
    const body = JSON.parse(init.body);
    if (!body.stream) {
      assert.deepEqual(body.response_format, { type: 'json_object' });
      assert.equal(body.max_completion_tokens, 500);
      return Response.json({ choices: [{ message: { content: '{"title":"Example"}' } }] });
    }
    assert.deepEqual(body.tools, tools);
    const choices = [
      { delta: { content: 'Checking. ' } },
      { delta: { tool_calls: [{ index: 0, id: 'call_1', function: { name: 'list_tasks', arguments: '{' } }] } },
      { delta: { tool_calls: [{ index: 0, function: { arguments: '}' } }] } },
      { delta: {}, finish_reason: 'tool_calls' },
    ];
    return new Response(choices.map(choice => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n').join('') + 'data: [DONE]\n\n');
  });
  const json = await requestAi(history, { ...runtime, json: 'object', maxTokens: 500 });
  assert.deepEqual(parseAiJson(json.content), { title: 'Example' });
  const tokens = [];
  const stream = await requestAi(history, { ...runtime, tools, onToken: text => tokens.push(text) });
  assert.deepEqual(tokens, ['Checking. ']);
  assert.deepEqual(stream.tool_calls, [{
    id: 'call_1', type: 'function', function: { name: 'list_tasks', arguments: '{}' },
  }]);
});

test('Provider selection uses only the matching key and redacts provider failures', async (t) => {
  const env = { ...process.env };
  t.after(() => {
    for (const name of ['AI_PROVIDER', 'OPENAI_MODEL', 'ANTHROPIC_MODEL', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY']) {
      if (env[name] === undefined) delete process.env[name];
      else process.env[name] = env[name];
    }
  });
  delete process.env.AI_PROVIDER;
  delete process.env.OPENAI_MODEL;
  delete process.env.ANTHROPIC_MODEL;
  delete process.env.OPENAI_API_KEY;
  process.env.ANTHROPIC_API_KEY = ANTHROPIC_KEY;
  assert.equal(defaultAiModel(), 'claude-sonnet-5-5');
  await assert.rejects(requestAi(history, resolveAiCredentials({}, 'gpt-4o')), { httpStatus: 503, message: /OPENAI_API_KEY/ });
  process.env.OPENAI_API_KEY = OPENAI_KEY;
  assert.equal(defaultAiModel(), 'gpt-5.4-mini');
  process.env.ANTHROPIC_MODEL = 'claude-opus-5-5';
  assert.equal(defaultAiModel(), 'claude-opus-5-5');
  process.env.AI_PROVIDER = 'openai';
  assert.equal(defaultAiModel(), 'gpt-5.4-mini');
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    type: 'error',
    error: { type: 'authentication_error', message: `Rejected key ${ANTHROPIC_KEY}` },
  }, { status: 401 }));
  await assert.rejects(requestAi(history, resolveAiCredentials(keys, 'claude-opus-5-5')), err => {
    assert.equal(err.httpStatus, 502);
    assert.match(err.message, /Anthropic \(401\)/);
    assert.ok(!err.message.includes(ANTHROPIC_KEY));
    return true;
  });
});
