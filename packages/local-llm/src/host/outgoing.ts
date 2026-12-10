import { clearGpuGuard, currentBackend, releaseOwnGuard } from './backend'
import type { BackendInfo, HostEvent, HostRequest } from '../protocol'

/**
 * Everything the host says goes through here. A loaded model's status carries the backend that was
 * really opened (Settings shows it), and a chat that completed on a GPU backend clears the crash
 * guard: that backend has now shown it can run a whole request.
 */
export function createOutgoing(
  backend: () => BackendInfo | undefined = currentBackend,
  clearGuard: () => void = clearGpuGuard,
  releaseGuard: () => void = releaseOwnGuard,
) {
  const types = new Map<string, HostRequest['type']>()
  return {
    track(request: HostRequest): void {
      types.set(request.id, request.type)
      // a stop that was asked for is not a crash, even if the host is killed a moment later for being slow
      if (request.type === 'shutdown') releaseGuard()
    },
    wrap(message: HostEvent): HostEvent {
      const opened = backend()
      if (message.type === 'done' || message.type === 'error') {
        const type = types.get(message.id)
        types.delete(message.id)
        if (message.type === 'done' && type === 'chat' && opened && opened.kind !== 'cpu')
          clearGuard()
      }
      if (message.type === 'status' && message.loaded && opened && !message.backend)
        return { ...message, backend: opened }
      return message
    },
  }
}
