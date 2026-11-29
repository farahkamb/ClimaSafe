import { describe, it, expect, vi, beforeEach } from 'vitest';
import { generateHybridAssistantReply } from './hybridAiService';
import { DETERMINISTIC_MODEL_ID } from './deterministicAssistant';
import type { HybridAIRequest } from '../types/ai';

// Mock lower‑level services that would be used in the full pipeline.
vi.mock('./aiService', async () => {
  const actual = await vi.importActual('./aiService');
  return {
    ...actual,
    generateCloudClimateReply: vi.fn(() => Promise.reject(new Error('Should not be called'))),
  };
});
vi.mock('./localAiService', async () => {
  const actual = await vi.importActual('./localAiService');
  return {
    ...actual,
    generateLocalClimateReply: vi.fn(() => Promise.reject(new Error('Should not be called'))),
  };
});
vi.mock('./deterministicAssistant', async () => {
  const actual = await vi.importActual('./deterministicAssistant');
  return {
    ...actual,
    generateDeterministicSafetyReply: vi.fn(() => Promise.reject(new Error('Should not be called'))),
  };
});

const freshWeather = {
  temperature: { value: 22, unit: '°C' },
  feels_like: { value: 24, unit: '°C' },
  precipitation: { value: 0, unit: 'mm' },
  wind_speed: { value: 15, unit: 'km/h' },
  observed_at: new Date().toISOString(),
};

const freshRisk = {
  overall: { level: 'moderate' },
  details: [],
};

function makeRequest(prompt: string, climateContext?: any): HybridAIRequest {
  return {
    prompt,
    profile: 'traveler',
    language: 'fr',
    climateContext,
    nowMs: Date.now(),
    signal: new AbortController().signal,
  } as any;
}

describe('Phase 1 direct weather/risk routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('answers factual weather without calling Gemini', async () => {
    const req = makeRequest('Quelle est la météo à Rabat ?', {
      city: { slug: 'rabat', display_name: 'Rabat' },
      weather: freshWeather,
      riskAssessment: freshRisk,
    });
    const resp = await generateHybridAssistantReply(req);
    expect(resp.inferenceSource).toBe('deterministic');
    expect(resp.model).toBe(DETERMINISTIC_MODEL_ID);
    expect(resp.text).toContain('Rabat');
    expect(resp.text).toContain('22°C');
    expect(resp.text).toContain('vent 15km/h');
    const { generateCloudClimateReply } = await import('./aiService');
    const { generateLocalClimateReply } = await import('./localAiService');
    expect(generateCloudClimateReply).not.toHaveBeenCalled();
    expect(generateLocalClimateReply).not.toHaveBeenCalled();
  });

  it('answers factual risk without calling Gemini', async () => {
    const req = makeRequest('Quel est le risque à Casablanca ?', {
      city: { slug: 'casablanca', display_name: 'Casablanca' },
      riskAssessment: freshRisk,
    });
    const resp = await generateHybridAssistantReply(req);
    expect(resp.inferenceSource).toBe('deterministic');
    expect(resp.text).toContain('Casablanca');
    expect(resp.text).toContain('moderate');
  });

  it('falls back to pipeline for explanatory query', async () => {
    const { generateCloudClimateReply } = await import('./aiService');
    (generateCloudClimateReply as any).mockResolvedValue({
      text: 'Explanatory answer',
      inferenceSource: 'cloud',
      model: 'gemini-3.8-flash',
      city: undefined,
      profile: 'traveler',
      language: 'fr',
      assessedAt: undefined,
      dataAge: undefined,
      climateDataOrigin: undefined,
      isFallback: false,
      warnings: [],
      respondedAt: new Date().toISOString(),
      latencyMs: 100,
      riskSnapshot: undefined,
    });
    const req = makeRequest("Pourquoi il fait si chaud aujourd'hui à Marrakech ?", {
      city: { slug: 'marrakech', display_name: 'Marrakech' },
      weather: freshWeather,
      riskAssessment: freshRisk,
    });
    const resp = await generateHybridAssistantReply(req);
    expect(resp.inferenceSource).toBe('cloud');
    expect(resp.text).toBe('Explanatory answer');
    expect(generateCloudClimateReply).toHaveBeenCalled();
  });

  it('handles missing data gracefully and falls back to Cloud', async () => {
    const { generateCloudClimateReply } = await import('./aiService');
    (generateCloudClimateReply as any).mockResolvedValue({
      text: 'Fetched answer',
      inferenceSource: 'cloud',
      model: 'gemini-3.8-flash',
      city: undefined,
      profile: 'traveler',
      language: 'fr',
      assessedAt: undefined,
      dataAge: undefined,
      climateDataOrigin: undefined,
      isFallback: false,
      warnings: [],
      respondedAt: new Date().toISOString(),
      latencyMs: 100,
      riskSnapshot: undefined,
    });
    const req = makeRequest('Quelle est la météo à Agadir ?', {} as any);
    const resp = await generateHybridAssistantReply(req);
    expect(resp.inferenceSource).toBe('cloud');
    expect(generateCloudClimateReply).toHaveBeenCalled();
  });

  it('aborts before classification when signal already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const req = makeRequest('Quelle est la météo à Rabat ?', {
      city: { slug: 'rabat', display_name: 'Rabat' },
      weather: freshWeather,
      riskAssessment: freshRisk,
    });
    (req as any).signal = controller.signal;
    await expect(generateHybridAssistantReply(req)).rejects.toThrow('cancelled');
  });
});
