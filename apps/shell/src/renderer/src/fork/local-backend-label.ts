import type { BackendInfo } from '@genoffice/local-llm/protocol'
import type { localBackendCopy } from '../i18n/strings-local-backend'

type Copy = ReturnType<typeof localBackendCopy>

/** "Vulkan (AMD Radeon 780M Graphics)" / "CPU": what the native host really runs on. */
export function backendLabel(backend: BackendInfo, cpu: string): string {
  if (backend.kind === 'cpu') return cpu
  const name = backend.kind === 'vulkan' ? 'Vulkan' : backend.kind === 'cuda' ? 'CUDA' : 'Metal'
  return backend.device ? `${name} (${backend.device})` : name
}

/** The Settings line under the model status: what runs, and why it is not what was asked for. */
export function backendLine(backend: BackendInfo, copy: Copy): string {
  const using = copy.using.replace('{name}', backendLabel(backend, copy.cpu))
  if (!backend.fellBack) return using
  const why =
    backend.reason === 'low-memory'
      ? copy.fellBackLowMemory
      : backend.reason === 'previous-failure'
        ? copy.fellBackPrevious
        : copy.fellBack
  return `${using} ${why}`
}
