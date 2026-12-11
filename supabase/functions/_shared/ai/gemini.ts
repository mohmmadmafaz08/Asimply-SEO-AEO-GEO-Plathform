// Gemini API adapter (generateContent, structured JSON output). The key travels only in the x-goog-api-key header;
// it is never logged or returned. Provider error bodies are not passed on: they are mapped to stable codes.
import { z } from 'zod';
import type { AiConfig } from './config.ts';
import { type AiProvider, AiProviderError, type AiRequest, type AiResponse, type FetchLike } from './provider.ts';

const responseSchema = z.object({
  candidates: z.array(z.object({
    content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })).optional() }).optional(),
    finishReason: z.string().optional(),
  })).optional(),
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  usageMetadata: z.object({
    promptTokenCount: z.number().int().nonnegative().optional(),
    candidatesTokenCount: z.number().int().nonnegative().optional(),
    thoughtsTokenCount: z.number().int().nonnegative().optional(),
  }).optional(),
  modelVersion: z.string().optional(),
});

function statusError(status: number): AiProviderError {
  if (status === 429) return new AiProviderError('AI_QUOTA_EXHAUSTED', 'The AI provider quota is exhausted for now.');
  if (status === 401 || status === 403) return new AiProviderError('AI_AUTH_FAILED', 'The AI provider rejected the server credentials.');
  if (status >= 500) return new AiProviderError('AI_PROVIDER_UNAVAILABLE', 'The AI provider is temporarily unavailable.');
  return new AiProviderError('AI_PROVIDER_REJECTED', 'The AI provider rejected the request.');
}

export function createGeminiProvider(config: AiConfig, fetchFn: FetchLike): AiProvider {
  const url = `${config.endpoint}/models/${encodeURIComponent(config.model)}:generateContent`;
  return {
    name: 'gemini',
    model: config.model,
    async generate(request: AiRequest): Promise<AiResponse> {
      const body = {
        systemInstruction: { parts: [{ text: request.system }] },
        contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: request.jsonSchema,
          maxOutputTokens: request.maxOutputTokens,
          temperature: request.temperature,
        },
      };
      let response: Response;
      try {
        response = await fetchFn(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': config.apiKey },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(config.timeoutMs),
        });
      } catch (error) {
        const timedOut = error instanceof DOMException && (error.name === 'TimeoutError' || error.name === 'AbortError');
        throw timedOut ? new AiProviderError('AI_TIMEOUT', 'The AI provider did not answer in time.')
          : new AiProviderError('AI_PROVIDER_UNAVAILABLE', 'The AI provider could not be reached.');
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw statusError(response.status);
      }
      const parsed = responseSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) throw new AiProviderError('AI_EMPTY_RESPONSE', 'The AI provider returned an unreadable response.');
      const usage = parsed.data.usageMetadata;
      const tokens = { input: usage?.promptTokenCount ?? null,
        output: usage ? (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0) : null };
      if (parsed.data.promptFeedback?.blockReason) throw new AiProviderError('AI_BLOCKED_CONTENT', 'The AI provider declined to answer.', tokens);
      const candidate = parsed.data.candidates?.[0];
      const finish = candidate?.finishReason ?? null;
      if (finish === 'SAFETY' || finish === 'PROHIBITED_CONTENT' || finish === 'BLOCKLIST') {
        throw new AiProviderError('AI_BLOCKED_CONTENT', 'The AI provider declined to answer.', tokens);
      }
      if (finish === 'MAX_TOKENS') throw new AiProviderError('AI_OUTPUT_TRUNCATED', 'The AI answer was cut off at the output limit.', tokens);
      const text = (candidate?.content?.parts ?? []).filter((part) => !part.thought).map((part) => part.text ?? '').join('').trim();
      if (!text) throw new AiProviderError('AI_EMPTY_RESPONSE', 'The AI provider returned no answer.', tokens);
      return { text, inputTokens: tokens.input, outputTokens: tokens.output, model: parsed.data.modelVersion ?? config.model };
    },
  };
}
