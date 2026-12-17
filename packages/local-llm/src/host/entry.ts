import { NativeHost } from './runtime'
import { releaseOwnGuard } from './backend'
import { createOutgoing } from './outgoing'
import type { HostEvent, HostRequest } from '../protocol'

const parent = (
  process as NodeJS.Process & {
    parentPort?: {
      postMessage(message: HostEvent): void
      on(event: 'message', listener: (event: { data: HostRequest }) => void): void
    }
  }
).parentPort
const outgoing = createOutgoing()
const host = new NativeHost(
  (message) => {
    const sent = outgoing.wrap(message)
    if (parent) parent.postMessage(sent)
    else process.send?.(sent)
  },
  () => {
    // a host that stops on request did not crash, whatever the GPU was doing
    releaseOwnGuard()
    process.exit(0)
  },
)
const receive = (request: HostRequest): Promise<void> => {
  outgoing.track(request)
  return host.receive(request)
}
if (parent)
  parent.on('message', ({ data }) => {
    void receive(data)
  })
else {
  process.on('message', (message) => {
    void receive(message as HostRequest)
  })
  process.on('disconnect', () => {
    void receive({ id: 'disconnect', type: 'shutdown' })
  })
}
