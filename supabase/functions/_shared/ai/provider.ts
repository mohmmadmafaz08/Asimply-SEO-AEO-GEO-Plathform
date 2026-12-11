// The provider-independent contract every AI adapter implements. Callers never see provider types or credentials.

export type AiRequest = {
  /** Fixed instructions (never contains project data). */
  system: string;
  /** The task and the evidence block. Evidence text is untrusted data and is marked as such inside the prompt. */
  prompt: string;
  /** JSON Schema of the expected object; the adapter asks the provider for JSON matching it. */
  jsonSchema: Record<string, unknown>;
  maxOutputTokens: number;
  temperature: number;
};

export type AiResponse = {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
  model: string;
};

export type AiErrorCode =
  | 'AI_TIMEOUT'
  | 'AI_PROVIDER_UNAVAILABLE'
  | 'AI_QUOTA_EXHAUSTED'
  | 'AI_PROVIDER_REJECTED'
  | 'AI_AUTH_FAILED'
  | 'AI_BLOCKED_CONTENT'
  | 'AI_EMPTY_RESPONSE'
  | 'AI_OUTPUT_TRUNCATED';

const RETRYABLE: ReadonlySet<AiErrorCode> = new Set(['AI_TIMEOUT', 'AI_PROVIDER_UNAVAILABLE']);

export class AiProviderError extends Error {
  readonly retryable: boolean;
  constructor(readonly code: AiErrorCode, message: string, readonly tokens: { input: number | null; output: number | null } = { input: null, output: null }) {
    super(message);
    this.name = 'AiProviderError';
    this.retryable = RETRYABLE.has(code);
  }
}

export interface AiProvider {
  readonly name: string;
  readonly model: string;
  generate(request: AiRequest): Promise<AiResponse>;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;
