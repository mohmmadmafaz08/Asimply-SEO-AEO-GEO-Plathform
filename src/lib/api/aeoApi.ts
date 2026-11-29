import type {
  AeoPageAnalysis,
  AeoQuestion,
  AeoReadinessBreakdown,
  ApiResult,
  BusinessFact,
  FaqOpportunity,
  SchemaValidationItem,
} from '@/src/lib/types';
import { getDemoMode, loadClientState, updateClientState } from '@/src/lib/app-state';
import {
  DEMO_AEO_BREAKDOWN,
  DEMO_AEO_PAGE_ANALYSES,
  DEMO_AEO_QUESTIONS,
  DEMO_BUSINESS_FACTS,
  DEMO_FAQ_OPPORTUNITIES,
  DEMO_SCHEMA_ITEMS,
} from '@/src/mocks/demoData';
import { apiDelay, apiErr, ok } from './client';

const EMPTY_BREAKDOWN: AeoReadinessBreakdown = {
  overallScore: null,
  questionCoverage: null,
  contentStructure: null,
  readability: null,
  structuredData: null,
};

export const aeoApi = {
  // TODO: GET /api/projects/:projectId/aeo/breakdown
  async getBreakdown(projectId: string): Promise<ApiResult<AeoReadinessBreakdown>> {
    await apiDelay(140);
    if (getDemoMode() && projectId) return ok(DEMO_AEO_BREAKDOWN);
    return ok(EMPTY_BREAKDOWN);
  },

  // TODO: GET /api/projects/:projectId/aeo/questions
  async getQuestions(projectId: string): Promise<ApiResult<AeoQuestion[]>> {
    await apiDelay(140);
    const state = loadClientState();
    const custom = state.customAeoQuestions.filter((q) => q.projectId === projectId);
    if (getDemoMode()) {
      return ok([...custom, ...DEMO_AEO_QUESTIONS]);
    }
    return ok(custom);
  },

  // TODO: GET /api/projects/:projectId/aeo/pages
  async getPageAnalyses(projectId: string): Promise<ApiResult<AeoPageAnalysis[]>> {
    await apiDelay(140);
    if (getDemoMode() && projectId) return ok(DEMO_AEO_PAGE_ANALYSES);
    return ok([]);
  },

  // TODO: GET /api/projects/:projectId/aeo/facts
  async getBusinessFacts(projectId: string): Promise<ApiResult<BusinessFact[]>> {
    await apiDelay(130);
    const state = loadClientState();
    const custom = state.customBusinessFacts.filter((f) => f.projectId === projectId);
    if (getDemoMode()) return ok([...custom, ...DEMO_BUSINESS_FACTS]);
    return ok(custom);
  },

  // TODO: POST /api/projects/:projectId/aeo/facts { label, factText, verifiedByUser }
  async addBusinessFact(
    projectId: string,
    payload: { label: string; factText: string; verifiedByUser: boolean }
  ): Promise<ApiResult<BusinessFact>> {
    await apiDelay(160);
    const fact: BusinessFact = {
      id: `fact_${Date.now()}`,
      projectId,
      label: payload.label.trim(),
      factText: payload.factText.trim(),
      verifiedByUser: payload.verifiedByUser,
      verifiedAt: payload.verifiedByUser ? new Date().toISOString() : null,
    };
    updateClientState((prev) => ({
      ...prev,
      customBusinessFacts: [fact, ...prev.customBusinessFacts],
    }));
    return ok(fact);
  },

  // TODO: GET /api/projects/:projectId/aeo/faqs
  async getFaqOpportunities(projectId: string): Promise<ApiResult<FaqOpportunity[]>> {
    await apiDelay(140);
    const state = loadClientState();
    const custom = state.customFaqs.filter((f) => f.projectId === projectId);
    if (getDemoMode()) return ok([...custom, ...DEMO_FAQ_OPPORTUNITIES]);
    return ok(custom);
  },

  // TODO: POST /api/projects/:projectId/aeo/faqs/generate { factIds, targetUrl }
  async generateFaqFromFacts(
    projectId: string,
    verifiedFacts: BusinessFact[],
    targetUrl: string
  ): Promise<ApiResult<FaqOpportunity>> {
    await apiDelay(260);
    if (verifiedFacts.length === 0) {
      return apiErr(
        'NO_VERIFIED_FACTS',
        'At least one user-verified business fact is required before generating an FAQ draft.',
        false
      );
    }
    const primary = verifiedFacts[0];
    const faq: FaqOpportunity = {
      id: `faq_${Date.now()}`,
      projectId,
      question: `What should customers know about ${primary.label.toLowerCase()}?`,
      draftAnswer: primary.factText,
      basedOnFactIds: verifiedFacts.map((f) => f.id),
      targetUrl: targetUrl || '/',
      status: 'draft',
    };
    updateClientState((prev) => ({
      ...prev,
      customFaqs: [faq, ...prev.customFaqs],
    }));
    return ok(faq);
  },

  // TODO: PATCH /api/projects/:projectId/aeo/faqs/:faqId { status }
  async updateFaqStatus(
    faqId: string,
    status: FaqOpportunity['status'],
    draftAnswer?: string
  ): Promise<ApiResult<{ faqId: string; status: FaqOpportunity['status'] }>> {
    await apiDelay(140);
    updateClientState((prev) => ({
      ...prev,
      customFaqs: prev.customFaqs.map((f) =>
        f.id === faqId ? { ...f, status, draftAnswer: draftAnswer ?? f.draftAnswer } : f
      ),
    }));
    return ok({ faqId, status });
  },

  // TODO: GET /api/projects/:projectId/aeo/schema
  async getSchemaValidations(projectId: string): Promise<ApiResult<SchemaValidationItem[]>> {
    await apiDelay(140);
    if (getDemoMode() && projectId) return ok(DEMO_SCHEMA_ITEMS);
    return ok([]);
  },
};
