import type {
  AiPrompt,
  AiVisibilityRun,
  ApiResult,
  GeoDashboardSummary,
} from '@/src/lib/types';
import { getDemoMode, loadClientState, updateClientState } from '@/src/lib/app-state';
import { DEMO_GEO_RUNS, DEMO_GEO_SUMMARY, DEMO_PROMPTS } from '@/src/mocks/demoData';
import { apiDelay, apiErr, ok } from './client';

const EMPTY_GEO_SUMMARY: GeoDashboardSummary = {
  aiVisibilityScore: null,
  brandMentionRate: null,
  citationRate: null,
  lastTestedAt: null,
  lastSampleCount: null,
  providersTested: [],
  competitorShare: [],
  topCitedSources: [],
  brandAppearsQuestions: [],
  competitorOnlyQuestions: [],
  opportunities: [],
  trend: [],
};

export const geoApi = {
  // TODO: GET /api/projects/:projectId/geo/summary
  async getSummary(projectId: string): Promise<ApiResult<GeoDashboardSummary>> {
    await apiDelay(150);
    if (getDemoMode() && projectId) return ok(DEMO_GEO_SUMMARY);
    return ok(EMPTY_GEO_SUMMARY);
  },

  // TODO: GET /api/projects/:projectId/geo/prompts
  async getPrompts(projectId: string): Promise<ApiResult<AiPrompt[]>> {
    await apiDelay(140);
    const state = loadClientState();
    const custom = state.customPrompts.filter((p) => p.projectId === projectId);
    if (getDemoMode()) return ok([...custom, ...DEMO_PROMPTS]);
    return ok(custom);
  },

  // TODO: POST /api/projects/:projectId/geo/prompts
  async addPrompt(
    projectId: string,
    payload: { promptText: string; topicTag: string; sampleCount: number }
  ): Promise<ApiResult<AiPrompt>> {
    await apiDelay(150);
    const prompt: AiPrompt = {
      id: `prm_${Date.now()}`,
      projectId,
      promptText: payload.promptText.trim(),
      topicTag: payload.topicTag.trim() || 'General',
      source: 'custom',
      enabled: true,
      sampleCount: Math.min(5, Math.max(2, payload.sampleCount)),
    };
    updateClientState((prev) => ({
      ...prev,
      customPrompts: [prompt, ...prev.customPrompts],
    }));
    return ok(prompt);
  },

  // TODO: PATCH /api/projects/:projectId/geo/prompts/:promptId
  async togglePrompt(promptId: string, enabled: boolean): Promise<ApiResult<{ promptId: string; enabled: boolean }>> {
    await apiDelay(120);
    updateClientState((prev) => ({
      ...prev,
      customPrompts: prev.customPrompts.map((p) => (p.id === promptId ? { ...p, enabled } : p)),
    }));
    return ok({ promptId, enabled });
  },

  // TODO: GET /api/projects/:projectId/geo/runs
  async getRuns(projectId: string): Promise<ApiResult<AiVisibilityRun[]>> {
    await apiDelay(150);
    if (getDemoMode() && projectId) return ok(DEMO_GEO_RUNS);
    return ok([]);
  },

  // TODO: POST /api/projects/:projectId/geo/runs { providers, promptIds, samplesPerPrompt }
  async runVisibilityTest(payload: {
    projectId: string;
    providers: ('OpenAI' | 'Gemini' | 'Perplexity')[];
    promptIds: string[];
    samplesPerPrompt: number;
  }): Promise<ApiResult<AiVisibilityRun>> {
    await apiDelay(300);
    if (payload.providers.length === 0 || payload.promptIds.length === 0) {
      return apiErr(
        'INVALID_TEST_CONFIG',
        'Select at least one configured AI provider and one prompt.',
        false
      );
    }
    if (!getDemoMode()) {
      return apiErr(
        'PROVIDERS_NOT_CONFIGURED',
        'AI visibility providers require live backend API keys or Demo Mode in Settings > Developer.',
        false
      );
    }
    return ok(DEMO_GEO_RUNS[0]);
  },
};
