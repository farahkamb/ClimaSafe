import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOCAL_NANO_MODEL_ID,
  LocalAiError,
  generateLocalClimateReply,
  getLocalModelStatus,
  initializeLocalModel,
  resetLocalAiServiceState,
} from "../localAiService";
import { CLIMASAFE_SYSTEM_INSTRUCTION } from "../aiPromptGuard";

describe("localAiService", () => {
  beforeEach(() => {
    resetLocalAiServiceState();
    delete (globalThis as { LanguageModel?: unknown }).LanguageModel;
    if (typeof window !== "undefined") {
      delete (window as unknown as { LanguageModel?: unknown }).LanguageModel;
    }
  });

  afterEach(() => {
    resetLocalAiServiceState();
    delete (globalThis as { LanguageModel?: unknown }).LanguageModel;
    if (typeof window !== "undefined") {
      delete (window as unknown as { LanguageModel?: unknown }).LanguageModel;
    }
  });

  it("reports unsupported when window.LanguageModel API is absent", async () => {
    const status = await getLocalModelStatus("fr");

    expect(status.apiSupported).toBe(false);
    expect(status.availability).toBe("unsupported");
    expect(status.ready).toBe(false);
    expect(status.languageSupported).toBe(false);

    await expect(
      generateLocalClimateReply({
        prompt: "Conseils vent fort à Tanger",
        language: "fr",
      }),
    ).rejects.toMatchObject({
      name: "LocalAiError",
      code: "local-api-missing",
      category: "MODEL_UNAVAILABLE",
    });
  });

  it("reports unavailable and never invokes create() when model or French language is unavailable", async () => {
    const createMock = vi.fn();
    const availabilityMock = vi.fn().mockResolvedValue("unavailable");
    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: availabilityMock,
      create: createMock,
    };

    const status = await getLocalModelStatus("fr");
    expect(status.apiSupported).toBe(true);
    expect(status.availability).toBe("unavailable");
    expect(status.ready).toBe(false);
    expect(status.languageSupported).toBe(false);

    await expect(
      generateLocalClimateReply({
        prompt: "Conseils météo",
        language: "fr",
      }),
    ).rejects.toMatchObject({
      code: "local-unavailable",
      category: "MODEL_UNAVAILABLE",
    });
    expect(createMock).not.toHaveBeenCalled();
  });

  it("never triggers automatic download when model state is downloadable", async () => {
    const createMock = vi.fn();
    const availabilityMock = vi.fn().mockResolvedValue("downloadable");
    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: availabilityMock,
      create: createMock,
    };

    const status = await getLocalModelStatus("fr");
    expect(status.availability).toBe("downloadable");
    expect(status.ready).toBe(false);

    await expect(
      generateLocalClimateReply({
        prompt: "Conseils chaleur",
        language: "fr",
      }),
    ).rejects.toMatchObject({
      code: "local-download-required",
      category: "MODEL_UNAVAILABLE",
    });
    expect(createMock).not.toHaveBeenCalled();
  });

  it("initializes and downloads only on explicit initializeLocalModel call and cleans up probe session", async () => {
    const destroyMock = vi.fn();
    let currentState = "downloadable";
    const availabilityMock = vi.fn(async () => currentState);
    const createMock = vi.fn(async (options?: { monitor?: (m: { addEventListener: (ev: string, cb: (e: { loaded: number }) => void) => void }) => void }) => {
      options?.monitor?.({
        addEventListener: (_ev, cb) => cb({ loaded: 0.5 }),
      });
      currentState = "available";
      return {
        prompt: vi.fn(),
        destroy: destroyMock,
      };
    });

    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: availabilityMock,
      create: createMock,
    };

    const progressCalls: number[] = [];
    const status = await initializeLocalModel({
      language: "fr",
      onDownloadProgress: (p) => progressCalls.push(p),
    });

    expect(createMock).toHaveBeenCalledTimes(1);
    expect(destroyMock).toHaveBeenCalledTimes(1);
    expect(progressCalls).toEqual([0.5]);
    expect(status.availability).toBe("available");
    expect(status.ready).toBe(true);
  });

  it("throws LocalAiError when explicit initialization fails", async () => {
    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn().mockResolvedValue("downloadable"),
      create: vi.fn().mockRejectedValue(new Error("Insufficient disk space")),
    };

    await expect(initializeLocalModel({ language: "fr" })).rejects.toMatchObject({
      code: "local-init-failed",
      category: "MODEL_UNAVAILABLE",
    });
  });

  it("injects system safety rules via initialPrompts, generates locally, and destroys session", async () => {
    const destroyMock = vi.fn();
    const promptMock = vi
      .fn()
      .mockResolvedValue(
        "Aucune donnée météorologique en direct n'est fournie ; vérifiez les précautions générales contre le vent.",
      );
    const createMock = vi.fn().mockResolvedValue({
      prompt: promptMock,
      destroy: destroyMock,
    });

    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn().mockResolvedValue("available"),
      create: createMock,
    };

    const response = await generateLocalClimateReply({
      prompt: "Que faire face au vent ?",
      profile: "traveler",
      language: "fr",
    });

    expect(createMock).toHaveBeenCalledTimes(1);
    const createArgs = createMock.mock.calls[0]?.[0] as {
      initialPrompts?: Array<{ role: string; content: Array<{ value: string }> }>;
    };
    expect(createArgs.initialPrompts?.[0]?.role).toBe("system");
    expect(createArgs.initialPrompts?.[0]?.content?.[0]?.value).toBe(
      CLIMASAFE_SYSTEM_INSTRUCTION,
    );

    expect(response.inferenceSource).toBe("local");
    expect(response.model).toBe(LOCAL_NANO_MODEL_ID);
    expect(response.isFallback).toBe(true);
    expect(destroyMock).toHaveBeenCalledTimes(1);
  });

  it("rejects empty local model output and still destroys session", async () => {
    const destroyMock = vi.fn();
    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn().mockResolvedValue("available"),
      create: vi.fn().mockResolvedValue({
        prompt: vi.fn().mockResolvedValue("   "),
        destroy: destroyMock,
      }),
    };

    await expect(
      generateLocalClimateReply({
        prompt: "Question météo",
        language: "fr",
      }),
    ).rejects.toMatchObject({
      code: "local-empty-response",
      category: "MODEL_UNAVAILABLE",
    });
    expect(destroyMock).toHaveBeenCalledTimes(1);
  });

  it("maps runtime prompt errors cleanly and destroys session", async () => {
    const destroyMock = vi.fn();
    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn().mockResolvedValue("available"),
      create: vi.fn().mockResolvedValue({
        prompt: vi.fn().mockRejectedValue(new Error("GPU context lost")),
        destroy: destroyMock,
      }),
    };

    await expect(
      generateLocalClimateReply({
        prompt: "Question météo",
        language: "fr",
      }),
    ).rejects.toBeInstanceOf(LocalAiError);
    expect(destroyMock).toHaveBeenCalledTimes(1);
  });
});
