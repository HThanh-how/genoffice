import type { BackendInfo } from '@genoffice/local-llm/protocol'

export interface LocalModelState {
  status: 'missing' | 'checking' | 'downloading' | 'paused' | 'ready' | 'error'
  percent: number
  error?: string
  /** What the native host really runs on, once a model is loaded (Settings shows it). */
  backend?: BackendInfo
}
export interface LocalModelApi {
  localModelLicense(): Promise<void>
  localModelStatus(): Promise<LocalModelState>
  localModelAction(action: 'download' | 'cancel' | 'delete'): Promise<LocalModelState>
}
