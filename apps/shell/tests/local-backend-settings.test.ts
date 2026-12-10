import { describe, expect, it } from 'vitest'
import { LANGS } from '@genoffice/i18n'
import type { BackendInfo } from '@genoffice/local-llm/protocol'
import { localBackendCopy } from '../src/renderer/src/i18n/strings-local-backend'
import { backendLabel, backendLine } from '../src/renderer/src/fork/local-backend-label'

const vulkan: BackendInfo = {
  kind: 'vulkan',
  device: 'AMD Radeon 780M Graphics',
  requested: 'auto',
  fellBack: false,
}
const cpu: BackendInfo = { kind: 'cpu', requested: 'cpu', fellBack: false }

describe('backend line in the local model settings', () => {
  it('names the backend that really runs, with the device', () => {
    const en = localBackendCopy('en')
    expect(backendLabel(vulkan, en.cpu)).toBe('Vulkan (AMD Radeon 780M Graphics)')
    expect(backendLabel({ ...vulkan, device: undefined }, en.cpu)).toBe('Vulkan')
    expect(backendLabel(cpu, en.cpu)).toBe('CPU')
    expect(backendLine(vulkan, localBackendCopy('vi'))).toBe(
      'Đang dùng: Vulkan (AMD Radeon 780M Graphics)',
    )
    expect(backendLine(cpu, localBackendCopy('vi'))).toBe('Đang dùng: CPU')
  })

  it('says why the CPU runs when a GPU was asked for', () => {
    const vi = localBackendCopy('vi')
    const fell = (reason: BackendInfo['reason']): BackendInfo => ({
      kind: 'cpu',
      requested: 'auto',
      fellBack: true,
      reason,
    })
    expect(backendLine(fell('init-failed'), vi)).toBe(`Đang dùng: CPU ${vi.fellBack}`)
    expect(backendLine(fell('init-timeout'), vi)).toBe(`Đang dùng: CPU ${vi.fellBack}`)
    expect(backendLine(fell('low-memory'), vi)).toContain(vi.fellBackLowMemory)
    expect(backendLine(fell('previous-failure'), vi)).toContain(vi.fellBackPrevious)
    // "auto" that simply finds no GPU is not a failure and is not reported as one
    expect(backendLine({ ...cpu, requested: 'auto' }, vi)).toBe('Đang dùng: CPU')
  })

  it('has every string in all 23 languages, with the placeholder kept', () => {
    expect(LANGS).toHaveLength(23)
    const keys = Object.keys(localBackendCopy('zh'))
    for (const lang of LANGS) {
      const copy = localBackendCopy(lang)
      expect(Object.keys(copy)).toEqual(keys)
      for (const value of Object.values(copy)) expect(value.trim()).not.toBe('')
      expect(copy.using).toContain('{name}')
      expect(copy.cpu).toBe('CPU')
    }
  })
})
