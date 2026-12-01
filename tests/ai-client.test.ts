import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { AiStore, ChatAccumulator, chatBody, chatCompletion, endpoint, SseParser, testConnection, type KeyCrypto } from '../src/main/ai.ts'
import { DEFAULT_AI_CONFIG, normalizeAiConfig } from '../src/shared/ai.ts'

const config = { baseUrl: 'http://127.0.0.1:1/v1/', model: 'm', temperature: 0.2 }

/** A fetch that answers with the given server-sent events, split into the given chunk size. */
function sseFetch(events: string[], chunk = 7, status = 200): { fetch: typeof fetch; requests: { url: string; init: RequestInit }[] } {
  const requests: { url: string; init: RequestInit }[] = []
  const body = events.map((event) => `data: ${event}\n\n`).join('')
  const fake = (async (url: string, init: RequestInit) => {
    requests.push({ url, init })
    if (status !== 200) return new Response(JSON.stringify({ error: { message: 'bad key sk-secret' } }), { status })
    const encoder = new TextEncoder()
    const bytes = encoder.encode(body)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < bytes.length; i += chunk) controller.enqueue(bytes.slice(i, i + chunk))
        controller.close()
      }
    })
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
  }) as unknown as typeof fetch
  return { fetch: fake, requests }
}

const delta = (content: string): string => JSON.stringify({ choices: [{ delta: { content } }] })

test('the SSE parser returns whole events, however the text is cut', () => {
  const parser = new SseParser()
  const text = 'data: {"a":1}\n\ndata: [DONE]\r\n\r\n: comment\n\ndata: tail'
  const out: string[] = []
  for (let i = 0; i < text.length; i += 3) out.push(...parser.push(text.slice(i, i + 3)))
  assert.deepEqual(out, ['{"a":1}', '[DONE]'])
  assert.deepEqual(parser.flush(), ['tail'])
  assert.deepEqual(parser.flush(), [])
})

test('the accumulator joins text and tool call fragments', () => {
  const accumulator = new ChatAccumulator()
  assert.equal(accumulator.add({ choices: [{ delta: { content: 'Hel' } }] }), 'Hel')
  accumulator.add({ choices: [{ delta: { content: 'lo' } }] })
  accumulator.add({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read_file', arguments: '{"pro' } }] } }] })
  accumulator.add({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'ject":"a"}' } }] } }] })
  accumulator.add({ choices: [{ delta: { tool_calls: [{ index: 1, function: { name: 'list_projects' } }] }, finish_reason: 'tool_calls' }] })
  const { message, finish } = accumulator.result()
  assert.equal(finish, 'tool_calls')
  assert.equal(message.content, 'Hello')
  assert.deepEqual(message.tool_calls, [
    { id: 'c1', type: 'function', function: { name: 'read_file', arguments: '{"project":"a"}' } },
    { id: 'call_1', type: 'function', function: { name: 'list_projects', arguments: '{}' } }
  ])
  assert.equal(accumulator.add(null), '')
  assert.equal(new ChatAccumulator().result().message.content, null)
})

test('a chat call streams the text and sends the tools in OpenAI form', async () => {
  const { fetch, requests } = sseFetch([delta('Hi'), delta(' there'), '[DONE]'])
  const pieces: string[] = []
  const result = await chatCompletion({
    config,
    apiKey: 'sk-secret',
    messages: [{ role: 'user', content: 'hello' }],
    tools: [{ name: 'read_file', description: 'd', parameters: { type: 'object', properties: {} } }],
    onText: (text) => pieces.push(text),
    fetch
  })
  assert.equal(result.message.content, 'Hi there')
  assert.deepEqual(pieces, ['Hi', ' there'])
  assert.equal(requests[0].url, 'http://127.0.0.1:1/v1/chat/completions')
  const headers = requests[0].init.headers as Record<string, string>
  assert.equal(headers.Authorization, 'Bearer sk-secret')
  const body = JSON.parse(String(requests[0].init.body))
  assert.equal(body.stream, true)
  assert.equal(body.model, 'm')
  assert.deepEqual(body.tools[0], { type: 'function', function: { name: 'read_file', description: 'd', parameters: { type: 'object', properties: {} } } })
})

test('no key means no Authorization header, no tools means no tools field', async () => {
  const { fetch, requests } = sseFetch([delta('x'), '[DONE]'])
  await chatCompletion({ config, apiKey: '', messages: [], fetch })
  assert.equal((requests[0].init.headers as Record<string, string>).Authorization, undefined)
  assert.equal('tools' in JSON.parse(String(requests[0].init.body)), false)
  assert.equal(endpoint({ ...config, baseUrl: 'http://h/v1///' }), 'http://h/v1/chat/completions')
  assert.equal('tools' in chatBody(config, []), false)
})

test('an error response gives a readable message without the key', async () => {
  const { fetch } = sseFetch([], 7, 401)
  await assert.rejects(
    chatCompletion({ config, apiKey: 'sk-secret', messages: [], fetch }),
    (error: Error) => error.message.includes('401') && error.message.includes('bad key') && !error.message.includes('sk-secret')
  )
})

test('a network failure is reported, an abort is passed on as it is', async () => {
  const broken = (async () => {
    throw new TypeError('fetch failed sk-secret')
  }) as unknown as typeof fetch
  await assert.rejects(
    chatCompletion({ config, apiKey: 'sk-secret', messages: [], fetch: broken }),
    (error: Error) => error.message.includes('fetch failed') && !error.message.includes('sk-secret')
  )
  const controller = new AbortController()
  controller.abort()
  const aborting = (async (_url: string, init: RequestInit) => {
    init.signal?.throwIfAborted()
    return new Response('')
  }) as unknown as typeof fetch
  await assert.rejects(chatCompletion({ config, apiKey: '', messages: [], fetch: aborting, signal: controller.signal }), (error: Error) => error.name === 'AbortError')
})

test('the connection test is happy with the first word of an answer', async () => {
  const good = sseFetch([delta('pong'), '[DONE]'])
  assert.deepEqual(await testConnection(config, 'k', good.fetch), { ok: true, message: '' })
  const bad = sseFetch([], 7, 403)
  const outcome = await testConnection(config, 'k', bad.fetch)
  assert.equal(outcome.ok, false)
  assert.match(outcome.message, /403/)
  assert.equal((await testConnection({ ...config, baseUrl: 'ftp://x' }, '', good.fetch)).ok, false)
})

test('against a real HTTP server: streamed tool calls arrive whole, and aborting stops the stream', async () => {
  const seen: { auth: string | undefined; body: string }[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (part) => (body += part))
    req.on('end', () => {
      seen.push({ auth: req.headers.authorization, body })
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const call = (args: string, extra: object = {}): string =>
        `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args }, ...extra }] } }] })}\n\n`
      res.write(call('{"project"', { id: 'c9', function: { name: 'read_file', arguments: '{"project"' } }))
      setTimeout(() => {
        res.write(call(':"demo","path":"src/main.js"}'))
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })}\n\n`)
        res.write('data: [DONE]\n\n')
        res.end()
      }, 20)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const port = (server.address() as AddressInfo).port
    const live = { baseUrl: `http://127.0.0.1:${port}/v1`, model: 'm', temperature: 0 }
    const result = await chatCompletion({ config: live, apiKey: 'k', messages: [{ role: 'user', content: 'go' }] })
    assert.equal(result.finish, 'tool_calls')
    assert.deepEqual(result.message.tool_calls, [
      { id: 'c9', type: 'function', function: { name: 'read_file', arguments: '{"project":"demo","path":"src/main.js"}' } }
    ])
    assert.equal(seen[0].auth, 'Bearer k')
    assert.equal(JSON.parse(seen[0].body).messages[0].content, 'go')

    const controller = new AbortController()
    const pending = chatCompletion({ config: live, apiKey: 'k', messages: [], signal: controller.signal })
    setTimeout(() => controller.abort(), 5)
    await assert.rejects(pending)
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
})

/** Reverses the text instead of encrypting it. */
const fakeCrypto = (available = true): KeyCrypto => ({
  available: () => available,
  encrypt: (text) => [...text].reverse().join(''),
  decrypt: (data) => [...data].reverse().join('')
})

test('the settings are normalized, and the key is saved encrypted and never in the view', () => {
  assert.deepEqual(normalizeAiConfig({ baseUrl: ' http://h/v1/ ', model: '', temperature: 9, extra: 1 }), {
    baseUrl: 'http://h/v1',
    model: DEFAULT_AI_CONFIG.model,
    temperature: 2
  })
  assert.deepEqual(normalizeAiConfig(null), DEFAULT_AI_CONFIG)
  const dir = mkdtempSync(join(tmpdir(), 'ai-store-'))
  try {
    const file = join(dir, 'ai.json')
    const store = new AiStore(file, fakeCrypto())
    store.load()
    assert.equal(store.view().hasKey, false)
    const view = store.set({ baseUrl: 'http://h/v1', model: 'x', temperature: 0.5, apiKey: ' sk-abc ' })
    assert.deepEqual(view, { baseUrl: 'http://h/v1', model: 'x', temperature: 0.5, hasKey: true, persisted: true })
    const saved = readFileSync(file, 'utf8')
    assert.ok(!saved.includes('sk-abc'), 'the file must not hold the plain key')

    const again = new AiStore(file, fakeCrypto())
    again.load()
    assert.equal(again.apiKey(), 'sk-abc')
    // no apiKey keeps it, an empty one removes it
    again.set({ baseUrl: 'http://h/v1', model: 'y', temperature: 0.5 })
    assert.equal(again.apiKey(), 'sk-abc')
    again.set({ baseUrl: 'http://h/v1', model: 'y', temperature: 0.5, apiKey: '' })
    assert.equal(again.view().hasKey, false)
    assert.throws(() => again.set({ baseUrl: 'not a url', model: 'y', temperature: 0.5 }))

    // without a keychain the key lives in memory only
    const memory = new AiStore(join(dir, 'memory.json'), fakeCrypto(false))
    const memoryView = memory.set({ baseUrl: 'http://h/v1', model: 'y', temperature: 0.5, apiKey: 'sk-mem' })
    assert.equal(memoryView.hasKey, true)
    assert.equal(memoryView.persisted, false)
    assert.ok(!readFileSync(join(dir, 'memory.json'), 'utf8').includes('sk-mem'))

    // a damaged file means the defaults
    writeFileSync(file, '{oops')
    const damaged = new AiStore(file, fakeCrypto())
    damaged.load()
    assert.deepEqual(damaged.current(), DEFAULT_AI_CONFIG)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
