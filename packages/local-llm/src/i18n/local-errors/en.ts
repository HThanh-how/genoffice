import { copy as zh } from './zh'
export const copy = {
  busy: 'The local model is still working on the previous request. Wait for it to finish, or press Stop, then send again.',
  notReady:
    'The local model is not ready. Open Settings, download or reload the local chat model, then try again.',
  contextOverflow:
    'The conversation is too long for the local model. Start a new conversation, or raise the context size in Settings.',
  insufficientRam:
    'Not enough free memory to run the local model (at least 2.5 GiB is needed). Close other programs and try again.',
  nativeCrash:
    'The local model process stopped unexpectedly. Send the request again; it restarts automatically.',
  modelDamaged:
    'The local model file is missing or damaged. Open Settings, delete the model and download it again.',
} satisfies Record<keyof typeof zh, string>
