/// <reference types="vite/client" />
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocalLlmClient, generationCeiling, type HostProcess } from '../src/client'
import { localErrorText, setLocalErrorLanguage } from '../src/error-copy'
import { copy as en } from '../src/i18n/local-errors/en'
import type { HostEvent, HostRequest, LocalChatRequest } from '../src/protocol'

/** Host whose chat and abort replies are driven by the test. */
class ManualHost extends EventEmitter implements HostProcess {
  messages: HostRequest[] = []
  kills = 0
  autoExit = true
  postMessage(message: HostRequest): void {
    this.messages.push(message)
    if (message.type === 'load' || message.type === 'unload')
      queueMicrotask(() =>
        this.emit('message', { id: message.id, type: 'done' } satisfies HostEvent),
      )
    if (message.type === 'shutdown' && this.autoExit) queueMicrotask(() => this.emit('exit', 0))
  }
  reply(event: HostEvent): void {
    this.emit('message', event)
  }
  chats(): Extract<HostRequest, { type: 'chat' }>[] {
    return this.messages.filter(
      (m): m is Extract<HostRequest, { type: 'chat' }> => m.type === 'chat',
    )
  }
  kill(): void {
    this.kills++
    this.emit('exit', 1)
  }
}

const request: LocalChatRequest = {
  system: 's',
  messages: [{ role: 'user', text: 'tìm file' }],
  tools: [],
  maxTokens: 16384,
}
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

afterEach(() => {
  vi.useRealTimers()
  setLocalErrorLanguage(() => 'en')
})

describe('replacement request after a cancel', () => {
  it('waits for the host to confirm the cancel instead of failing with BUSY', async () => {
    vi.useFakeTimers()
    const host = new ManualHost()
    const client = new LocalLlmClient(() => host, 'model', {})
    const abort = new AbortController()
    const first = client.chat(request, () => {}, abort.signal)
    const firstDone = expect(first).rejects.toMatchObject({ code: 'ABORTED' })
    await tick()
    const firstId = host.chats()[0]!.id

    abort.abort()
    const second = client.chat(request, () => {})
    await tick(400) // the native decode is still stopping
    expect(host.chats()).toHaveLength(1)
    expect(host.messages.some((m) => m.type === 'abort')).toBe(true)

    host.reply({ id: firstId, type: 'error', code: 'ABORTED', message: 'cancelled' })
    await firstDone
    await tick()
    expect(host.chats()).toHaveLength(2)
    host.reply({ id: host.chats()[1]!.id, type: 'done' })
    await expect(second).resolves.toBeUndefined()
  })

  it('also works when the host confirms before the replacement is sent', async () => {
    vi.useFakeTimers()
    const host = new ManualHost()
    const client = new LocalLlmClient(() => host, 'model', {})
    const abort = new AbortController()
    const first = client.chat(request, () => {}, abort.signal)
    const firstDone = expect(first).rejects.toMatchObject({ code: 'ABORTED' })
    await tick()
    abort.abort()
    host.reply({ id: host.chats()[0]!.id, type: 'error', code: 'ABORTED', message: 'cancelled' })
    await firstDone
    const second = client.chat(request, () => {})
    await tick()
    host.reply({ id: host.chats()[1]!.id, type: 'done' })
    await expect(second).resolves.toBeUndefined()
  })

  it('does not wait forever: a host that never confirms is terminated and the replacement starts on a fresh host', async () => {
    vi.useFakeTimers()
    const hosts: ManualHost[] = []
    const client = new LocalLlmClient(
      () => {
        const h = new ManualHost()
        h.autoExit = false // a hung native decode ignores the shutdown request
        hosts.push(h)
        return h
      },
      'model',
      {},
      50,
    )
    const abort = new AbortController()
    const first = client.chat(request, () => {}, abort.signal)
    const firstDone = expect(first).rejects.toMatchObject({ code: 'ABORTED' })
    await tick()
    abort.abort()
    const second = client.chat(request, () => {})
    await tick(2100) // abort grace elapses, shutdown, forced kill
    await firstDone
    await tick()
    expect(hosts[0]!.kills).toBe(1)
    expect(hosts).toHaveLength(2)
    expect(hosts[1]!.chats()).toHaveLength(1)
    hosts[1]!.reply({ id: hosts[1]!.chats()[0]!.id, type: 'done' })
    await expect(second).resolves.toBeUndefined()
  })

  it('still refuses a second request while a live (not cancelled) one runs, in the UI language', async () => {
    vi.useFakeTimers()
    setLocalErrorLanguage(() => 'vi')
    const host = new ManualHost()
    const client = new LocalLlmClient(() => host, 'model', {})
    const first = client.chat(request, () => {})
    await tick()
    await expect(client.chat(request, () => {})).rejects.toMatchObject({
      code: 'BUSY',
      message: localErrorText('BUSY', ''),
    })
    expect(localErrorText('BUSY', '')).not.toBe(en.busy)
    host.reply({ id: host.chats()[0]!.id, type: 'done' })
    await first
  })

  it('two replacements queued behind one cancel: one runs, the other is told BUSY', async () => {
    vi.useFakeTimers()
    const host = new ManualHost()
    const client = new LocalLlmClient(() => host, 'model', {})
    const abort = new AbortController()
    const first = client.chat(request, () => {}, abort.signal)
    const firstDone = expect(first).rejects.toMatchObject({ code: 'ABORTED' })
    await tick()
    abort.abort()
    const a = client.chat(request, () => {})
    const b = client.chat(request, () => {})
    const bResult = expect(b).rejects.toMatchObject({ code: 'BUSY' })
    host.reply({ id: host.chats()[0]!.id, type: 'error', code: 'ABORTED', message: 'cancelled' })
    await firstDone
    await tick()
    await bResult
    expect(host.chats()).toHaveLength(2)
    host.reply({ id: host.chats()[1]!.id, type: 'done' })
    await a
  })
})

describe('generation ceiling', () => {
  const tool = (name: string) => ({ name, description: '', inputSchema: {} })
  it('caps a plain chat at 2048 tokens and document-writing requests at 4096', () => {
    expect(generationCeiling({ maxTokens: 16384, tools: [] })).toBe(2048)
    expect(generationCeiling({ maxTokens: 16384, tools: [tool('search_knowledge_base')] })).toBe(
      2048,
    )
    expect(generationCeiling({ maxTokens: 16384, tools: [tool('create_document')] })).toBe(4096)
    expect(generationCeiling({ maxTokens: 16384, tools: [tool('insertBlocks')] })).toBe(4096)
    expect(generationCeiling({ maxTokens: 900, tools: [] })).toBe(900)
  })
  it('is configurable and ignores nonsense values', () => {
    expect(generationCeiling({ maxTokens: 16384, tools: [] }, { maxTokens: 512 })).toBe(512)
    expect(
      generationCeiling(
        { maxTokens: 16384, tools: [tool('write_file')] },
        { documentMaxTokens: 8192 },
      ),
    ).toBe(8192)
    expect(generationCeiling({ maxTokens: 16384, tools: [] }, { maxTokens: -5 })).toBe(2048)
    expect(generationCeiling({ maxTokens: Number.NaN, tools: [] })).toBe(2048)
  })
  it('is what the host receives', async () => {
    vi.useFakeTimers()
    const host = new ManualHost()
    const client = new LocalLlmClient(() => host, 'model', {}, 50, { maxTokens: 1024 })
    const running = client.chat(request, () => {})
    await tick()
    expect(host.chats()[0]!.request.maxTokens).toBe(1024)
    host.reply({ id: host.chats()[0]!.id, type: 'done' })
    await running
  })
})

describe('error texts', () => {
  it('maps host error codes to the UI language and keeps the code', async () => {
    vi.useFakeTimers()
    setLocalErrorLanguage(() => 'vi')
    const host = new ManualHost()
    const client = new LocalLlmClient(() => host, 'model', {})
    for (const [code, key] of [
      ['INSUFFICIENT_RAM', 'insufficientRam'],
      ['CONTEXT_OVERFLOW', 'contextOverflow'],
      ['NOT_READY', 'notReady'],
    ] as const) {
      const running = client.chat(request, () => {})
      const expectation = expect(running).rejects.toMatchObject({ code })
      await tick()
      host.reply({ id: host.chats().at(-1)!.id, type: 'error', code, message: 'English detail' })
      await expectation
      await running.catch((error: Error) => {
        expect(error.message).not.toBe('English detail')
        expect(error.message).toBe(localErrorText(code, ''))
        expect(error.message).not.toBe(en[key])
      })
    }
  })
  it('leaves codes without a translated text (RUNTIME, ABORTED) as they are', () => {
    expect(localErrorText('RUNTIME', 'raw detail')).toBe('raw detail')
    expect(localErrorText('ABORTED', 'cancelled')).toBe('cancelled')
  })
  it('has 23 complete languages and every text tells the user what to do', async () => {
    const modules = import.meta.glob<{ copy: Record<string, string> }>(
      '../src/i18n/local-errors/*.ts',
      {
        eager: true,
      },
    )
    const all = Object.entries(modules)
    expect(all).toHaveLength(23)
    for (const [path, { copy }] of all) {
      expect(Object.keys(copy).sort(), path).toEqual(Object.keys(en).sort())
      for (const [key, text] of Object.entries(copy)) {
        expect(text.trim(), `${path}:${key}`).not.toBe('')
        if (!path.endsWith('/en.ts'))
          expect(text, `${path}:${key}`).not.toBe(en[key as keyof typeof en])
      }
    }
  })
})
