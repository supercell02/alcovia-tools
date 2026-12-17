export type ErrorCode = 'forbidden' | 'not_found' | 'invalid_request' | 'needs_clarification'

/** A refusal the model should read. Anything else thrown is a bug and becomes a 500. */
export class ToolError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message)
  }
}
