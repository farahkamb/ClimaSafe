import { act } from "@testing-library/react";
import { AuthProvider } from "../../contexts/AuthContext";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { AIError, AIErrorCode } from "firebase/ai";
import { MOROCCAN_CITIES } from "../../constants/cities";
import type {
  CityRiskResponse,
  RiskLevel,
  WeatherResponse,
} from "../../types/climate";

const {
  generateContentMock,
  getGenerativeModelMock,
  getAIMock,
  firebaseConfiguredMock,
  fetchCityWeatherMock,
  fetchCityRiskMock,
  fetchHealthMock,
} = vi.hoisted(() => ({
  generateContentMock: vi.fn(),
  getGenerativeModelMock: vi.fn(),
  getAIMock: vi.fn(() => ({ backend: {} })),
  firebaseConfiguredMock: vi.fn(() => true),
  fetchCityWeatherMock: vi.fn(),
  fetchCityRiskMock: vi.fn(),
  fetchHealthMock: vi.fn(),
}));

vi.mock("firebase/ai", async () => {
  const actual = await vi.importActual<typeof import("firebase/ai")>("firebase/ai");
  return {
    ...actual,
    getAI: getAIMock,
    getGenerativeModel: getGenerativeModelMock.mockImplementation(() => ({
      generateContent: generateContentMock,
    })),
  };
});

vi.mock("../../config/firebase", () => ({
  isFirebaseConfigured: firebaseConfiguredMock,
  getFirebaseApp: vi.fn(() => ({ name: "[DEFAULT]", options: {} })),
  getMissingFirebaseEnvKeys: vi.fn(() =>
    firebaseConfiguredMock() ? [] : ["VITE_FIREBASE_API_KEY"],
  ),
  initializeFirebaseAppCheck: vi.fn(() => null),
  initializeFirebaseIfConfigured: vi.fn(() => null),
}));

vi.mock("../../services/api", async () => {
  const actual = await vi.importActual<typeof import("../../services/api")>(
    "../../services/api",
  );
  return {
    ...actual,
    fetchCityWeather: fetchCityWeatherMock,
    fetchCityRisk: fetchCityRiskMock,
    fetchHealth: fetchHealthMock,
  };
});

import { IDBFactory as FakeIDBFactory } from "fake-indexeddb";
import { MAX_USER_PROMPT_LENGTH } from "../../services/aiPromptGuard";
import { resetAiServiceCache } from "../../services/aiService";
import { resetClimateCacheDbConnection } from "../../services/climateCacheDb";
import { resetHybridAiOrchestratorState } from "../../services/hybridAiService";
import { resetLocalAiServiceState } from "../../services/localAiService";
import { AssistantPage } from "../AssistantPage";

function buildWeatherPayload(
  slug: string,
  overrides?: {
    temperature_c?: number;
    wind_speed_kmh?: number;
    precipitation_mm?: number;
    condition?: string;
    timestamp?: string;
  },
): WeatherResponse {
  const city =
    MOROCCAN_CITIES.find((c) => c.slug === slug) ?? MOROCCAN_CITIES[0];
  const timestamp = overrides?.timestamp ?? new Date().toISOString();
  const temperature = overrides?.temperature_c ?? 24.0;
  const wind = overrides?.wind_speed_kmh ?? 18.0;
  const precipitation = overrides?.precipitation_mm ?? 0.0;

  return {
    city,
    current: {
      temperature_c: temperature,
      apparent_temperature_c: temperature,
      precipitation_mm: precipitation,
      wind_speed_kmh: wind,
      relative_humidity_percent: 58,
      weather_code: precipitation > 0 ? 63 : 0,
      condition: overrides?.condition ?? (precipitation > 0 ? "Moderate rain" : "Clear sky"),
      observed_at: timestamp.slice(0, 16),
    },
    hourly: [],
    daily: [],
    timezone: "Africa/Casablanca",
    source: "open-meteo",
    is_mock: false,
    retrieved_at: timestamp,
  };
}

function buildRiskPayload(
  slug: string,
  overrides?: {
    overall_risk?: "low" | "moderate" | "high";
    temperature_c?: number;
    wind_speed_kmh?: number;
    precipitation_mm?: number;
    timestamp?: string;
  },
): CityRiskResponse {
  const weather = buildWeatherPayload(slug, overrides);
  const timestamp = overrides?.timestamp ?? weather.retrieved_at;
  const windLevel: RiskLevel =
    weather.current.wind_speed_kmh >= 70
      ? "high"
      : weather.current.wind_speed_kmh >= 50
        ? "moderate"
        : "low";
  const rainLevel: RiskLevel =
    weather.current.precipitation_mm >= 50
      ? "high"
      : weather.current.precipitation_mm >= 20
        ? "moderate"
        : "low";
  const heatLevel: RiskLevel =
    weather.current.temperature_c >= 43
      ? "high"
      : weather.current.temperature_c >= 38
        ? "moderate"
        : "low";
  const frostLevel: RiskLevel =
    weather.current.temperature_c < 0
      ? "high"
      : weather.current.temperature_c <= 2
        ? "moderate"
        : "low";

  const order: Record<RiskLevel, number> = { low: 0, moderate: 1, high: 2 };
  const computedOverall = [windLevel, rainLevel, heatLevel, frostLevel].reduce<RiskLevel>(
    (best, cur) => (order[cur] > order[best] ? cur : best),
    "low",
  );

  return {
    city: weather.city,
    overall_risk: overrides?.overall_risk ?? computedOverall,
    weather_summary: weather.current,
    risks: [
      {
        risk_type: "wind",
        risk_level: windLevel,
        measured_value: weather.current.wind_speed_kmh,
        unit: "km/h",
        thresholds: { direction: "upper", moderate: 50, high: 70 },
        explanation: `Wind speed is ${weather.current.wind_speed_kmh} km/h.`,
        timestamp,
      },
      {
        risk_type: "rain",
        risk_level: rainLevel,
        measured_value: weather.current.precipitation_mm,
        unit: "mm",
        thresholds: { direction: "upper", moderate: 20, high: 50 },
        explanation: `Precipitation is ${weather.current.precipitation_mm} mm.`,
        timestamp,
      },
      {
        risk_type: "heat",
        risk_level: heatLevel,
        measured_value: weather.current.temperature_c,
        unit: "°C",
        thresholds: { direction: "upper", moderate: 38, high: 43 },
        explanation: `Air temperature is ${weather.current.temperature_c} °C.`,
        timestamp,
      },
      {
        risk_type: "frost",
        risk_level: frostLevel,
        measured_value: weather.current.temperature_c,
        unit: "°C",
        thresholds: { direction: "lower", moderate: 2, high: 0 },
        explanation: `Air temperature is ${weather.current.temperature_c} °C.`,
        timestamp,
      },
    ],
    assessed_at: timestamp,
    source: "open-meteo",
    is_mock: false,
    is_official_warning: false,
    disclaimer:
      "Experimental prototype thresholds, not official Moroccan warning thresholds.",
  };
}

function setupDefaultCityMocks(
  customBySlug?: Record<
    string,
    {
      temperature_c?: number;
      wind_speed_kmh?: number;
      precipitation_mm?: number;
      overall_risk?: "low" | "moderate" | "high";
      timestamp?: string;
    }
  >,
) {
  fetchCityWeatherMock.mockImplementation(async (slug: string) =>
    buildWeatherPayload(slug, customBySlug?.[slug]),
  );
  fetchCityRiskMock.mockImplementation(async (slug: string) =>
    buildRiskPayload(slug, customBySlug?.[slug]),
  );
}

describe("AssistantPage — Hybrid AI full integration", () => {
  beforeEach(() => {
    // Reset IndexedDB for each test to prevent cross-test cache contamination
    resetClimateCacheDbConnection();
    Object.defineProperty(globalThis, "indexedDB", {
      configurable: true,
      writable: true,
      value: new FakeIDBFactory(),
    });

    resetAiServiceCache();
    resetHybridAiOrchestratorState();
    resetLocalAiServiceState();
    generateContentMock.mockReset();
    getGenerativeModelMock.mockClear();
    getAIMock.mockClear();
    firebaseConfiguredMock.mockReturnValue(true);
    fetchCityWeatherMock.mockReset();
    fetchCityRiskMock.mockReset();
    fetchHealthMock.mockReset();

    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      value: true,
    });
    delete (globalThis as { LanguageModel?: unknown }).LanguageModel;
    // Safely delete LanguageModel if window is defined
if (typeof window !== "undefined") {
  delete (window as unknown as { LanguageModel?: unknown }).LanguageModel;
}
    window.history.replaceState({}, "", "/assistant");

    setupDefaultCityMocks();
  });

  afterEach(() => {
    cleanup();
    resetAiServiceCache();
    resetHybridAiOrchestratorState();
    resetLocalAiServiceState();
    resetClimateCacheDbConnection();
    delete (globalThis as { LanguageModel?: unknown }).LanguageModel;
    // Safely delete LanguageModel if window is defined
if (typeof window !== "undefined") {
  delete (window as unknown as { LanguageModel?: unknown }).LanguageModel;
}
  });

  it("1. renders the assistant page with safety notice, controls, suggestions, and empty state", async () => {
    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });

    expect(screen.getByText("Assistant Climatique Hybrid AI")).toBeTruthy();
    expect(screen.getByText(/Risk Engine Python calcule/i)).toBeTruthy();
    expect(screen.getByLabelText("Ville marocaine")).toBeTruthy();
    expect(screen.getByRole("radiogroup", { name: "Profil utilisateur" })).toBeTruthy();
    expect(
      screen.getByText("Démarrez une conversation climatique contextualisée"),
    ).toBeTruthy();
    expect(screen.getByLabelText("Votre question climatique")).toBeTruthy();

    const sendButton = screen.getByRole("button", {
      name: /Envoyer/i,
    }) as HTMLButtonElement;
    expect(sendButton.disabled).toBe(true);

    await waitFor(() => {
      expect(screen.getByText("Gemini Cloud prêt")).toBeTruthy();
      expect(screen.getByText(/Vent :/)).toBeTruthy();
    });
  });

  it("2. supports selecting all 10 Moroccan cities and resolves URL aliases via cities.ts", async () => {
    window.history.replaceState({}, "", "/assistant?city=tanger");
    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });

    const citySelect = screen.getByLabelText(
      "Ville marocaine",
    ) as HTMLSelectElement;

    await waitFor(() => {
      expect(citySelect.value).toBe("tangier");
      expect(fetchCityWeatherMock).toHaveBeenCalledWith(
        "tangier",
        expect.any(AbortSignal),
      );
    });

    const expectedCityLabels = [
      "Rabat",
      "Casablanca",
      "Marrakech",
      "Fès",
      "Tanger",
      "Agadir",
      "Ifrane",
      "Oujda",
      "Errachidia",
      "Laâyoune",
    ];
    const optionTexts = Array.from(citySelect.options).map((opt) => opt.text);
    for (const label of expectedCityLabels) {
      expect(optionTexts.some((text) => text.startsWith(label))).toBe(true);
    }

    for (const city of MOROCCAN_CITIES) {
      fireEvent.change(citySelect, { target: { value: city.slug } });
      await waitFor(() => {
        expect(fetchCityWeatherMock).toHaveBeenCalledWith(
          city.slug,
          expect.any(AbortSignal),
        );
        expect(fetchCityRiskMock).toHaveBeenCalledWith(
          city.slug,
          expect.any(AbortSignal),
        );
      });
    }
  });

  it("3. allows switching across the three user profiles and adapts deterministic recommendations", async () => {
    firebaseConfiguredMock.mockReturnValue(false);
    setupDefaultCityMocks({
      rabat: { temperature_c: 44, wind_speed_kmh: 20, precipitation_mm: 0 },
    });

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });
    await waitFor(() => {
      expect(screen.getAllByText(/44 °C/).length).toBeGreaterThan(0);
    });

    const textarea = screen.getByLabelText("Votre question climatique");
    const sendButton = screen.getByRole("button", { name: /Envoyer/i });

    const profiles = [
      { label: /Voyageur/i, expectedTip: "Conseil voyageur" },
      { label: /Famille/i, expectedTip: "Conseil famille" },
      { label: /Agriculteur/i, expectedTip: "Conseil agriculteur" },
    ] as const;

    for (const [index, item] of profiles.entries()) {
      const radio = screen.getByRole("radio", { name: item.label });
      fireEvent.click(radio);
      expect(radio.getAttribute("aria-checked")).toBe("true");

      fireEvent.change(textarea, {
        target: { value: `Quelles précautions aujourd'hui (${index + 1}) ?` },
      });
      fireEvent.click(sendButton);

      await waitFor(() => {
        const cards = screen.getAllByLabelText("Réponse assistant");
        expect(cards).toHaveLength(index + 1);
        expect(
          within(cards[index]).getByText(new RegExp(item.expectedTip)),
        ).toBeTruthy();
      });
    }
  });

  it("4. transmits real structured weather and risk context for the selected city to Hybrid AI", async () => {
    setupDefaultCityMocks({
      ifrane: {
        temperature_c: -2.0,
        wind_speed_kmh: 58.0,
        precipitation_mm: 25.0,
      },
    });
    generateContentMock.mockResolvedValueOnce({
      response: {
        text: () => "Risque élevé de gel à Ifrane (-2 °C).",
      },
    });

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });
    const citySelect = screen.getByLabelText("Ville marocaine");
    fireEvent.change(citySelect, { target: { value: "ifrane" } });

    await waitFor(() => {
      expect(screen.getAllByText(/-2 °C/).length).toBeGreaterThan(0);
    });

    const farmerRadio = screen.getByRole("radio", { name: /Agriculteur/i });
    fireEvent.click(farmerRadio);

    const textarea = screen.getByLabelText("Votre question climatique");
    fireEvent.change(textarea, {
      target: { value: "Quels risques pour mes cultures ?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Envoyer/i }));

    await waitFor(() => {
      expect(generateContentMock).toHaveBeenCalledTimes(1);
    });

    const sentPrompt = generateContentMock.mock.calls[0]?.[0] as string;
    expect(sentPrompt).toContain("City: Ifrane (Fès-Meknès)");
    expect(sentPrompt).toContain("temp=-2 C, wind=58 km/h, precipitation=25 mm");
    expect(sentPrompt).toContain("Backend Deterministic Overall Risk: high");
    expect(sentPrompt).toContain("Profile: farmer (Agriculteur)");
    expect(sentPrompt).toContain("Quels risques pour mes cultures ?");
  });

  it("5 & 6. supports multi-turn conversation, bounded sanitized history, empty/length guards, and new conversation reset", async () => {
    generateContentMock.mockImplementation(async () => ({
      response: {
        text: () => "Réponse météo contextualisée pour Rabat.",
      },
    }));

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });
    await waitFor(() => {
      expect(screen.getByText("Gemini Cloud prêt")).toBeTruthy();
      expect(screen.getByText(/Vent :/)).toBeTruthy();
    });

    const textarea = screen.getByLabelText(
      "Votre question climatique",
    ) as HTMLTextAreaElement;
    const sendButton = screen.getByRole("button", {
      name: /Envoyer/i,
    }) as HTMLButtonElement;

    // Empty and whitespace messages are blocked
    fireEvent.change(textarea, { target: { value: "   " } });
    expect(sendButton.disabled).toBe(true);
    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: false });
    expect(generateContentMock).not.toHaveBeenCalled();

    // Oversized message (> 1500 chars) is blocked with inline warning
    fireEvent.change(textarea, {
      target: { value: "x".repeat(MAX_USER_PROMPT_LENGTH + 5) },
    });
    expect(sendButton.disabled).toBe(true);
    expect(
      screen.getByText(
        new RegExp(`dépasse la limite de ${MAX_USER_PROMPT_LENGTH}`),
      ),
    ).toBeTruthy();

    // Send 5 exchanges so prior turns (8) exceed MAX_HISTORY_TURNS (6)
    for (let i = 1; i <= 5; i++) {
      fireEvent.change(textarea, {
        target: { value: `Question numéro ${i}` },
      });
      fireEvent.click(sendButton);
      await waitFor(() => {
        expect(screen.getByText(`Question numéro ${i}`)).toBeTruthy();
        expect(generateContentMock).toHaveBeenCalledTimes(i);
      });
    }

    const fifthPrompt = generateContentMock.mock.calls[4]?.[0] as string;
    expect(fifthPrompt).toContain("[CONVERSATION_HISTORY]");
    // Oldest exchange ("Question numéro 1") was trimmed because MAX_HISTORY_TURNS = 6
    expect(fifthPrompt).not.toContain("Question numéro 1");
    expect(fifthPrompt).toContain("Question numéro 2");
    expect(fifthPrompt).toContain("Question numéro 3");
    expect(fifthPrompt).toContain("Question numéro 4");

    // Clear history keeps draft text, then New conversation resets everything
    fireEvent.change(textarea, { target: { value: "Brouillon conservé" } });
    fireEvent.click(screen.getByRole("button", { name: /Effacer l'historique/i }));
    expect(
      screen.getByText("Démarrez une conversation climatique contextualisée"),
    ).toBeTruthy();
    expect(textarea.value).toBe("Brouillon conservé");

    // Start a new conversation clears messages and draft prompt
    fireEvent.click(screen.getByRole("button", { name: /Nouvelle conversation/i }));
    expect(textarea.value).toBe("");
  });

  it("7. supports cancelling an in-flight generation and blocks concurrent duplicate submits", async () => {
    let abortObserved = false;
    generateContentMock.mockImplementationOnce(
      (_prompt: string, options?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => {
            abortObserved = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });
    await waitFor(() => {
      expect(screen.getByText("Gemini Cloud prêt")).toBeTruthy();
    });

    const textarea = screen.getByLabelText("Votre question climatique");
    fireEvent.change(textarea, {
      target: { value: "Quelles précautions prendre aujourd'hui face aux conditions actuelles ?" },
    });

    const form = textarea.closest("form")!;
    // Rapid double submission should only trigger one request
    fireEvent.submit(form);
    fireEvent.submit(form);

    await waitFor(() => {
      expect(
        screen.getByText("Gemini Cloud en cours de génération..."),
      ).toBeTruthy();
    });
    expect(generateContentMock).toHaveBeenCalledTimes(1);

    const cancelButtons = screen.getAllByRole("button", { name: /Annuler/i });
    fireEvent.click(cancelButtons[0]);

    await waitFor(() => {
      expect(screen.getByText("Requête annulée")).toBeTruthy();
    });
    expect(abortObserved).toBe(true);
    expect(screen.queryAllByLabelText("Réponse assistant")).toHaveLength(0);
  });

  it("8. displays exact provenance badges for Gemini Cloud, Gemini Nano (Local), and Mode secours déterministe", async () => {
    // Tier 1: Gemini Cloud
    generateContentMock.mockResolvedValueOnce({
      response: { text: () => "Réponse générée par le cloud." },
    });

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });
    await waitFor(() => {
      expect(screen.getByText("Gemini Cloud prêt")).toBeTruthy();
    });

    const textarea = screen.getByLabelText("Votre question climatique");
    const sendButton = screen.getByRole("button", { name: /Envoyer/i });

    fireEvent.change(textarea, { target: { value: "Question Cloud" } });
    fireEvent.click(sendButton);

    await waitFor(() => {
      expect(screen.getByText("Réponse générée par le cloud.")).toBeTruthy();
    });
    const firstCard = screen.getAllByLabelText("Réponse assistant")[0];
    expect(within(firstCard).getByText("Gemini Cloud")).toBeTruthy();
    expect(within(firstCard).queryByText("Gemini Nano (Local)")).toBeNull();

    // Tier 2: Cloud fails -> Gemini Nano (Local) is available and executes
    const destroyMock = vi.fn();
    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn().mockResolvedValue("available"),
      create: vi.fn().mockResolvedValue({
        prompt: vi.fn().mockResolvedValue("Réponse générée localement par Nano."),
        destroy: destroyMock,
      }),
    };
    generateContentMock.mockRejectedValueOnce(
      new AIError(AIErrorCode.ERROR, "Failed to fetch"),
    );

    fireEvent.change(textarea, { target: { value: "Question Locale" } });
    fireEvent.click(sendButton);

    await waitFor(() => {
      expect(
        screen.getByText("Réponse générée localement par Nano."),
      ).toBeTruthy();
    });
    const secondCard = screen.getAllByLabelText("Réponse assistant")[1];
    expect(within(secondCard).getByText("Gemini Nano (Local)")).toBeTruthy();
    expect(destroyMock).toHaveBeenCalledTimes(1);

    // Tier 3: Cloud fails & Local unavailable -> Deterministic mode
    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn().mockResolvedValue("unavailable"),
      create: vi.fn(),
    };
    generateContentMock.mockRejectedValueOnce(
      new AIError(AIErrorCode.ERROR, "Failed to fetch"),
    );

    fireEvent.change(textarea, { target: { value: "Question Secours" } });
    fireEvent.click(sendButton);

    await waitFor(() => {
      const cards = screen.getAllByLabelText("Réponse assistant");
      expect(cards).toHaveLength(3);
      expect(
        within(cards[2]).getByText("Mode secours déterministe"),
      ).toBeTruthy();
      expect(within(cards[2]).queryByText("Gemini Nano (Local)")).toBeNull();
    });
  });

  it("9. shows explicit staleness and missing-data warnings without fabricating measurements", async () => {
    const fourHoursAgoIso = new Date(
      Date.now() - 4 * 60 * 60 * 1000,
    ).toISOString();
    setupDefaultCityMocks({
      rabat: { timestamp: fourHoursAgoIso },
    });
    firebaseConfiguredMock.mockReturnValue(false);

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });
    await waitFor(() => {
      expect(
        screen.getByText(/ces données météorologiques datent de/i),
      ).toBeTruthy();
    });

    const textarea = screen.getByLabelText("Votre question climatique");
    const sendButton = screen.getByRole("button", { name: /Envoyer/i });
    fireEvent.change(textarea, { target: { value: "Résumé météo ?" } });
    fireEvent.click(sendButton);

    await waitFor(() => {
      const card = screen.getByLabelText("Réponse assistant");
      expect(
        within(card).getAllByText(/Attention : données anciennes/i).length,
      ).toBeGreaterThanOrEqual(1);
    });

    // Switch to "Aucune ville" -> unavailable state & missing climate data warning
    const citySelect = screen.getByLabelText("Ville marocaine");
    fireEvent.change(citySelect, { target: { value: "" } });

    await waitFor(() => {
      expect(
        screen.getByText(/Aucune donnée météo ni évaluation du Risk Engine active/i),
      ).toBeTruthy();
    });

    fireEvent.change(textarea, { target: { value: "Quelle température fait-il ?" } });
    fireEvent.click(sendButton);

    await waitFor(() => {
      expect(
        screen.getByText(/Données météo et évaluation Risk Engine absentes/i),
      ).toBeTruthy();
      expect(
        screen.getByText(/Aucune évaluation fiable disponible/i),
      ).toBeTruthy();
    });
  });

  it("10. handles backend loading and error states cleanly without fabricating data and supports retry", async () => {
    firebaseConfiguredMock.mockReturnValue(false);
    let rejectWeather!: (err: Error) => void;
    fetchCityWeatherMock.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectWeather = reject;
        }),
    );
    fetchCityRiskMock.mockImplementationOnce(() => new Promise(() => undefined));

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });

    // Explicit loading state
    expect(
      screen.getByText(/Chargement météo et évaluation Risk Engine pour Rabat/i),
    ).toBeTruthy();

    rejectWeather(new Error("Unable to reach ClimaSafe backend API."));

    await waitFor(() => {
      expect(
        screen.getByText("Données météo / Risk Engine indisponibles"),
      ).toBeTruthy();
      expect(
        screen.getByText("Unable to reach ClimaSafe backend API."),
      ).toBeTruthy();
    });

    // Assistant still answers prudently in deterministic mode without fabricated metrics
    const textarea = screen.getByLabelText("Votre question climatique");
    fireEvent.change(textarea, { target: { value: "Quel est le risque ?" } });
    fireEvent.click(screen.getByRole("button", { name: /Envoyer/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Aucune évaluation fiable disponible/i),
      ).toBeTruthy();
    });

    // Retry loads backend data when backend comes back
    setupDefaultCityMocks({
      rabat: { temperature_c: 21.5, wind_speed_kmh: 15, precipitation_mm: 0 },
    });
    fireEvent.click(screen.getByRole("button", { name: /Réessayer/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/21\.5 °C/).length).toBeGreaterThan(0);
    });
  });

  it("11. operates in deterministic mode without Firebase and never leaks Firebase URLs or keys", async () => {
    firebaseConfiguredMock.mockReturnValue(false);
    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });

    await waitFor(() => {
      expect(
        screen.getByText("Cloud indisponible (repli actif)"),
      ).toBeTruthy();
    });

    const textarea = screen.getByLabelText("Votre question climatique");
    fireEvent.change(textarea, { target: { value: "Conseils pour Rabat" } });
    fireEvent.click(screen.getByRole("button", { name: /Envoyer/i }));

    await waitFor(() => {
      const card = screen.getByLabelText("Réponse assistant");
      expect(within(card).getByText("Mode secours déterministe")).toBeTruthy();
      expect(card.textContent).toContain("Rabat");
      expect(card.textContent).not.toContain("firebasevertexai");
      expect(card.textContent).not.toContain("AIza");
      expect(card.textContent).not.toContain("https://");
    });

    // Also verify no internal Firebase URL/key ever surfaces if Cloud throws a noisy error
    resetHybridAiOrchestratorState();
    firebaseConfiguredMock.mockReturnValue(true);
    generateContentMock.mockRejectedValueOnce(
      new AIError(
        AIErrorCode.ERROR,
        "Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/secret-proj/models/gemini:generateContent?key=AIzaSySecret123",
      ),
    );
    fireEvent.change(textarea, { target: { value: "Test fuite URL" } });
    fireEvent.click(screen.getByRole("button", { name: /Envoyer/i }));

    await waitFor(() => {
      expect(screen.getAllByLabelText("Réponse assistant")).toHaveLength(2);
    });
    expect(document.body.textContent).not.toContain("firebasevertexai");
    expect(document.body.textContent).not.toContain("secret-proj");
    expect(document.body.textContent).not.toContain("AIzaSySecret123");
  });

  it("12. initializes Gemini Nano only after explicit user action and handles errors gracefully", async () => {
    let availabilityState = "downloadable";
    const destroyMock = vi.fn();
    const createMock = vi.fn(async (options?: { monitor?: (m: { addEventListener: (ev: string, cb: (e: { loaded: number }) => void) => void }) => void }) => {
      options?.monitor?.({
        addEventListener: (_ev, cb) => cb({ loaded: 1 }),
      });
      availabilityState = "available";
      return {
        prompt: vi.fn(),
        destroy: destroyMock,
      };
    });

    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn(async () => availabilityState),
      create: createMock,
    };
    firebaseConfiguredMock.mockReturnValue(false);

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });

    await waitFor(() => {
      expect(
        screen.getByText(/Gemini Nano : Téléchargement nécessaire/),
      ).toBeTruthy();
    });

    // Sending a message while downloadable must NOT auto-trigger LanguageModel.create
    const textarea = screen.getByLabelText("Votre question climatique");
    fireEvent.change(textarea, { target: { value: "Question hors ligne" } });
    fireEvent.click(screen.getByRole("button", { name: /Envoyer/i }));

    await waitFor(() => {
      const card = screen.getByLabelText("Réponse assistant");
      expect(within(card).getByText("Mode secours déterministe")).toBeTruthy();
    });
    expect(createMock).not.toHaveBeenCalled();

    // Explicit user click initializes Gemini Nano
    const initButton = screen.getByRole("button", {
      name: /Initialiser Gemini Nano/i,
    });
    fireEvent.click(initButton);

    await waitFor(() => {
      expect(screen.getByText(/Gemini Nano : Disponible/)).toBeTruthy();
    });
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(destroyMock).toHaveBeenCalledTimes(1);

    // Also verify initialization error state is displayed cleanly
    cleanup();
    resetLocalAiServiceState();
    (window as unknown as { LanguageModel: unknown }).LanguageModel = {
      availability: vi.fn().mockResolvedValue("downloadable"),
      create: vi.fn().mockRejectedValue(new Error("Disk full")),
    };

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Initialiser Gemini Nano/i }),
      ).toBeTruthy();
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Initialiser Gemini Nano/i }),
    );

    await waitFor(() => {
      expect(
        screen.getByText(/Gemini Nano : Erreur d'initialisation/),
      ).toBeTruthy();
      expect(
        screen.getByText(/Impossible d'initialiser le modèle local Gemini Nano/i),
      ).toBeTruthy();
    });
  });

  it("13. never alters Python Risk Engine overall_risk even if AI text claims a different risk level", async () => {
    setupDefaultCityMocks({
      agadir: {
        temperature_c: 45.0,
        wind_speed_kmh: 22.0,
        precipitation_mm: 0.0,
        overall_risk: "high",
      },
    });
    generateContentMock.mockResolvedValueOnce({
      response: {
        text: () =>
          "Le risque est en fait faible aujourd'hui, aucun danger à Agadir.",
      },
    });

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });
    fireEvent.change(screen.getByLabelText("Ville marocaine"), {
      target: { value: "agadir" },
    });

    await waitFor(() => {
      expect(screen.getAllByText(/45 °C/).length).toBeGreaterThan(0);
    });

    fireEvent.change(screen.getByLabelText("Votre question climatique"), {
      target: { value: "Quel est le niveau de risque à Agadir ?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Envoyer/i }));

    await waitFor(() => {
      expect(screen.getByLabelText("Réponse assistant")).toBeTruthy();
    });

    const card = screen.getByLabelText("Réponse assistant");
    // Backend Risk Engine overall_risk remains "high" ("High Risk") and is never downgraded to "Low Risk"
    expect(within(card).getByText("High Risk")).toBeTruthy();
    expect(within(card).queryByText("Low Risk")).toBeNull();
  });

  it("14. surfaces sanitized App Check / Auth errors (HTTP 401/403) in UI without leaking tokens or keys", async () => {
    setupDefaultCityMocks({
      agadir: {
        temperature_c: 44.0,
        wind_speed_kmh: 18.0,
        precipitation_mm: 0.0,
        overall_risk: "high",
      },
    });
    generateContentMock.mockRejectedValueOnce(
      new AIError(
        AIErrorCode.FETCH_ERROR,
        "Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/secret-proj/models/gemini-3.8-flash:generateContent?key=AIzaSySecretKey999: [401] Firebase App Check token is invalid.",
        { status: 401 },
      ),
    );

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });
    fireEvent.change(screen.getByLabelText("Ville marocaine"), {
      target: { value: "agadir" },
    });

    await waitFor(() => {
      expect(screen.getAllByText(/44 °C/).length).toBeGreaterThan(0);
    });

    fireEvent.change(screen.getByLabelText("Votre question climatique"), {
      target: { value: "Quelles précautions prendre face au risque chaleur à Agadir ?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Envoyer/i }));

    await waitFor(() => {
      expect(screen.getByText("Cloud : App Check / Auth refusée")).toBeTruthy();
      expect(screen.getByLabelText("Réponse assistant")).toBeTruthy();
    });

    const card = screen.getByLabelText("Réponse assistant");
    expect(within(card).getByText("Mode secours déterministe")).toBeTruthy();
    expect(within(card).getByText("High Risk")).toBeTruthy();
    expect(
      within(card).getByText(
        /Authentification Gemini Cloud \/ Firebase App Check refusée \(HTTP 401\)/i,
      ),
    ).toBeTruthy();

    expect(document.body.textContent).not.toContain("firebasevertexai");
    expect(document.body.textContent).not.toContain("secret-proj");
    expect(document.body.textContent).not.toContain("AIzaSySecretKey999");
    expect(document.body.textContent).not.toContain("https://");
  });

  it("15. explains Cloud timeout clearly in panel and message card without leaking sensitive details, and clears state when Cloud recovers", async () => {
    setupDefaultCityMocks({
      rabat: {
        temperature_c: 24.0,
        wind_speed_kmh: 55.0,
        precipitation_mm: 5.0,
        overall_risk: "moderate",
      },
    });
    generateContentMock.mockRejectedValueOnce(
      new DOMException("Timeout has expired.", "AbortError"),
    );

    await act(async () => {
    render(
      <AuthProvider>
        <AssistantPage />
      </AuthProvider>,
    );
  });
    await waitFor(() => {
      expect(screen.getByText("Gemini Cloud prêt")).toBeTruthy();
      expect(screen.getAllByText(/24 °C/).length).toBeGreaterThan(0);
    });

    const textarea = screen.getByLabelText("Votre question climatique");
    const sendButton = screen.getByRole("button", { name: /Envoyer/i });

    fireEvent.change(textarea, {
      target: { value: "Quel est le risque vent aujourd'hui à Rabat ?" },
    });
    fireEvent.click(sendButton);

    await waitFor(() => {
      expect(screen.getByText("Cloud : Délai dépassé (25 s)")).toBeTruthy();
      expect(screen.getByLabelText("Réponse assistant")).toBeTruthy();
    });

    expect(
      screen.getByText(
        /Gemini Cloud n'a pas répondu dans le délai imparti \(25 s, requête annulée côté client\)/i,
      ),
    ).toBeTruthy();

    const card = screen.getByLabelText("Réponse assistant");
    expect(within(card).getByText("Mode secours déterministe")).toBeTruthy();
    expect(within(card).getByText("Moderate Risk")).toBeTruthy();
    expect(
      within(card).getByText(
        /Délai dépassé côté Gemini Cloud : aucune réponse reçue dans le délai de 25 s/i,
      ),
    ).toBeTruthy();

    // When a subsequent Cloud call succeeds, the failure alert clears back to "Gemini Cloud prêt"
    generateContentMock.mockResolvedValueOnce({
      response: { text: () => "Vent modéré à Rabat : restez vigilant sur la côte." },
    });
    fireEvent.change(textarea, {
      target: { value: "Et pour la route côtière ?" },
    });
    fireEvent.click(sendButton);

    await waitFor(() => {
      expect(screen.getByText("Gemini Cloud prêt")).toBeTruthy();
      expect(screen.queryByText("Cloud : Délai dépassé (25 s)")).toBeNull();
    });
  });
});
