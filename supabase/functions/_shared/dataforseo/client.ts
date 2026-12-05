// DataForSEO provider adapter (M5): the only place the Edge Functions call DataForSEO. It validates every response
// with zod, retries only refused requests, and exposes the free account check used as the connection test.
import { z } from 'npm:zod@4.6.7';
import { type DataForSeoConfig, dataForSeoConfig } from './endpoint.ts';
import { DataForSeoApiError } from './errors.ts';
import { type DataForSeoEnvelope, type DataForSeoRequest, type DataForSeoResponse, dataForSeoRequest } from './request.ts';

const envelopeSchema = z.object({
  status_code: z.number().int(),
  status_message: z.string(),
  cost: z.number().nonnegative(),
  tasks: z.array(z.object({
    id: z.string(),
    status_code: z.number().int(),
    status_message: z.string(),
    cost: z.number().nonnegative(),
    result: z.array(z.unknown()).nullable(),
  }).passthrough()).nullable().transform((tasks) => tasks ?? []),
}).passthrough();

const userDataSchema = z.object({
  money: z.object({ balance: z.number() }).passthrough(),
}).passthrough();

export interface DataForSeoAccount {
  /** Remaining balance in USD, as reported by DataForSEO. */
  balanceUsd: number;
  sandbox: boolean;
}

export class DataForSeoClient {
  constructor(
    private readonly config: DataForSeoConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  static fromEnv(): DataForSeoClient {
    return new DataForSeoClient(dataForSeoConfig((name) => Deno.env.get(name)));
  }

  get configured(): boolean {
    return this.config.configured;
  }

  request(request: DataForSeoRequest): Promise<DataForSeoResponse> {
    return dataForSeoRequest(this.config, request, {
      fetch: this.fetchImpl,
      parse: (value) => envelopeSchema.parse(value) as DataForSeoEnvelope,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
  }

  /** Connection test: GET appendix/user_data, which DataForSEO does not charge for. */
  async account(): Promise<DataForSeoAccount> {
    const response = await this.request({ method: 'GET', path: 'appendix/user_data' });
    const task = response.tasks[0];
    if (!task) throw new DataForSeoApiError('DATAFORSEO_INVALID_RESPONSE', 'DataForSEO returned no account data.', false);
    if (!task.ok) throw task.error;
    const parsed = userDataSchema.safeParse(task.result[0]);
    if (!parsed.success) throw new DataForSeoApiError('DATAFORSEO_INVALID_RESPONSE', 'DataForSEO account data was not in the expected format.', false);
    return { balanceUsd: parsed.data.money.balance, sandbox: this.config.configured && this.config.sandbox };
  }
}
