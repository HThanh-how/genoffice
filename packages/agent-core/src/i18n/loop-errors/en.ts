import { copy as zh } from './zh'
export const copy = {
  noReply: 'The model returned no answer. Please rephrase your request or try again.',
  noResults:
    'I could not get a usable result from the tools: nothing matching was found, or the lookup failed. Try different keywords or a more specific request, and check that the files are available.',
  completed: 'The requested actions were completed, but the model wrote no summary.',
  generationLimit:
    'The answer became too long or started repeating itself, so generation was stopped. The part already written is kept; try a shorter, more specific request.',
  inputUnusable:
    'Tool input was unusable (unparseable, truncated or missing required arguments) {n} times in a row; retries stopped, please send the request again',
  allErrors:
    'Every tool call failed for {n} turns in a row; the run was stopped. Please send the request again',
  redundant:
    'The model kept re-reading the same material or getting the same result for {n} turns without making progress; the run was stopped. Please send the request again',
  identical:
    'The model kept repeating the exact same turn without making progress; the run was stopped. Please send the request again',
  streamTooLong:
    'The model streamed more than {mib} MiB of {kind} in a single turn; the run was stopped. Please send the request again',
} satisfies Record<keyof typeof zh, string>
