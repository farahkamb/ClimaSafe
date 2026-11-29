import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import { afterAll, afterEach, beforeAll, describe, it } from "vitest";

const PROJECT_ID = "climasafe-866ea";
const CANONICAL_CITIES = [
  "rabat",
  "casablanca",
  "marrakech",
  "fes",
  "tangier",
  "agadir",
  "ifrane",
  "oujda",
  "errachidia",
  "laayoune",
] as const;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const RULES_PATH = path.resolve(__dirname, "../../firestore.rules");

function parseFirestoreEmulatorEndpoint(): { host: string; port: number } {
  const raw = process.env.FIRESTORE_EMULATOR_HOST?.trim();
  if (!raw) {
    return { host: "127.0.0.1", port: 8085 };
  }
  const lastColon = raw.lastIndexOf(":");
  if (lastColon <= 0) {
    return { host: raw, port: 8085 };
  }
  const host = raw.slice(0, lastColon).replace(/^\[|\]$/g, "");
  const port = Number.parseInt(raw.slice(lastColon + 1), 10);
  return {
    host: host || "127.0.0.1",
    port: Number.isFinite(port) ? port : 8085,
  };
}

const serverTimestamp = () => firebase.firestore.FieldValue.serverTimestamp();

function buildValidRiskSnapshot(overrides: Record<string, unknown> = {}) {
  return {
    overallRisk: "moderate",
    riskLevels: {
      wind: "moderate",
      rain: "low",
      heat: "low",
      frost: "low",
    },
    assessedAt: "2026-11-26T12:00:00Z",
    isOfficialWarning: false,
    disclaimer:
      "Experimental prototype thresholds only — not an official emergency alert system.",
    ...overrides,
  };
}

function buildValidUserProfile(
  uid: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    uid,
    isAnonymous: false,
    authProvider: "password",
    displayName: "Amine",
    defaultProfile: "traveler",
    preferredLanguage: "fr",
    defaultCitySlug: "rabat",
    favoriteCities: ["rabat", "casablanca"],
    dashboardRiskFilter: "all",
    syncEnabled: true,
    schemaVersion: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function buildValidConversation(
  uid: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    uid,
    citySlug: "ifrane",
    profile: "farmer",
    language: "fr",
    title: "Vigilance gel à Ifrane",
    lastInferenceSource: "deterministic",
    messageCount: 2,
    schemaVersion: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function buildValidMessage(
  uid: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    uid,
    role: "assistant",
    content: "Vent modéré observé. Sécurisez les serres et bâches agricoles.",
    inferenceSource: "deterministic",
    model: "climasafe-deterministic-v1",
    citySlug: "ifrane",
    profile: "farmer",
    language: "fr",
    climateDataOrigin: "live",
    assessedAt: "2026-11-26T12:00:00Z",
    isFallback: false,
    warnings: [],
    riskSnapshot: buildValidRiskSnapshot(),
    createdAt: serverTimestamp(),
    ...overrides,
  };
}

function buildValidReport(
  uid: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    uid,
    title: "Rapport vigilance Rabat",
    citySlug: "rabat",
    profile: "family",
    language: "en",
    advisoryText:
      "Moderate wind advisory based on deterministic Python Risk Engine evaluation.",
    userNotes: "Verify terrace shutters before evening.",
    inferenceSource: "cloud",
    climateDataOrigin: "live",
    observedAt: "2026-11-26T12:00",
    assessedAt: "2026-11-26T12:00:00Z",
    isOfficialWarning: false,
    riskSnapshot: buildValidRiskSnapshot(),
    checklist: ["Secure loose items", "Check forecast updates"],
    schemaVersion: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

let testEnv: RulesTestEnvironment;

describe("ClimaSafe Firestore Security Rules (Emulator Suite)", () => {
  beforeAll(async () => {
    const endpoint = parseFirestoreEmulatorEndpoint();
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync(RULES_PATH, "utf8"),
        host: endpoint.host,
        port: endpoint.port,
      },
    });
  });

  afterEach(async () => {
    await testEnv.clearFirestore();
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  it("1. denies all reads and writes for unauthenticated clients", async () => {
    await testEnv.withSecurityRulesDisabled(async (adminCtx) => {
      const adminDb = adminCtx.firestore();
      await adminDb.doc("users/alice").set(buildValidUserProfile("alice"));
      await adminDb
        .doc("users/alice/conversations/conv1")
        .set(buildValidConversation("alice"));
      await adminDb
        .doc("users/alice/conversations/conv1/messages/msg1")
        .set(buildValidMessage("alice"));
      await adminDb
        .doc("users/alice/reports/rep1")
        .set(buildValidReport("alice"));
    });

    const unauthDb = testEnv.unauthenticatedContext().firestore();

    await assertFails(unauthDb.doc("users/alice").get());
    await assertFails(unauthDb.collection("users").get());
    await assertFails(
      unauthDb.doc("users/anon1").set(buildValidUserProfile("anon1")),
    );
    await assertFails(
      unauthDb.doc("users/alice/conversations/conv1").get(),
    );
    await assertFails(
      unauthDb
        .doc("users/alice/conversations/conv2")
        .set(buildValidConversation("alice")),
    );
    await assertFails(
      unauthDb.doc("users/alice/conversations/conv1/messages/msg1").get(),
    );
    await assertFails(unauthDb.doc("users/alice/reports/rep1").get());
    await assertFails(
      unauthDb
        .doc("users/alice/reports/rep2")
        .set(buildValidReport("alice")),
    );
  });

  it("2. allows authenticated owner CRUD across /users, /conversations, /messages, and /reports", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();

    const userRef = aliceDb.doc("users/alice");
    await assertSucceeds(userRef.set(buildValidUserProfile("alice")));
    await assertSucceeds(userRef.get());
    await assertSucceeds(
      userRef.update({
        defaultProfile: "family",
        preferredLanguage: "en",
        defaultCitySlug: "laayoune",
        favoriteCities: [...CANONICAL_CITIES],
        updatedAt: serverTimestamp(),
      }),
    );

    const convRef = aliceDb.doc("users/alice/conversations/conv1");
    await assertSucceeds(convRef.set(buildValidConversation("alice")));
    await assertSucceeds(convRef.get());
    await assertSucceeds(
      convRef.update({
        title: "Updated safety discussion",
        messageCount: 3,
        updatedAt: serverTimestamp(),
      }),
    );

    const userMsgRef = aliceDb.doc(
      "users/alice/conversations/conv1/messages/msg-user",
    );
    const botMsgRef = aliceDb.doc(
      "users/alice/conversations/conv1/messages/msg-bot",
    );
    await assertSucceeds(
      userMsgRef.set(
        buildValidMessage("alice", {
          role: "user",
          content: "Quel est le risque aujourd'hui ?",
          riskSnapshot: buildValidRiskSnapshot({ overallRisk: "low" }),
        }),
      ),
    );
    await assertSucceeds(botMsgRef.set(buildValidMessage("alice")));
    await assertSucceeds(aliceDb.collection("users/alice/conversations/conv1/messages").get());

    const reportRef = aliceDb.doc("users/alice/reports/rep1");
    await assertSucceeds(reportRef.set(buildValidReport("alice")));
    await assertSucceeds(reportRef.get());
    await assertSucceeds(
      reportRef.update({
        userNotes: "Checked drainage channels.",
        updatedAt: serverTimestamp(),
      }),
    );

    await assertSucceeds(userMsgRef.delete());
    await assertSucceeds(reportRef.delete());
    await assertSucceeds(convRef.delete());
    await assertSucceeds(userRef.delete());
  });

  it("2b. accepts all 10 canonical cities, 3 supported profiles, and 2 languages", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();
    await assertSucceeds(
      aliceDb.doc("users/alice").set(buildValidUserProfile("alice")),
    );

    for (const citySlug of CANONICAL_CITIES) {
      await assertSucceeds(
        aliceDb.doc("users/alice").update({
          defaultCitySlug: citySlug,
          updatedAt: serverTimestamp(),
        }),
      );
    }

    for (const profile of ["traveler", "family", "farmer"] as const) {
      await assertSucceeds(
        aliceDb.doc("users/alice").update({
          defaultProfile: profile,
          updatedAt: serverTimestamp(),
        }),
      );
    }

    for (const language of ["fr", "en"] as const) {
      await assertSucceeds(
        aliceDb.doc("users/alice").update({
          preferredLanguage: language,
          updatedAt: serverTimestamp(),
        }),
      );
    }
  });

  it("3. isolates user data strictly across authenticated users and forbids listing /users", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();
    const bobDb = testEnv.authenticatedContext("bob").firestore();

    await assertSucceeds(
      aliceDb.doc("users/alice").set(buildValidUserProfile("alice")),
    );
    await assertSucceeds(
      aliceDb
        .doc("users/alice/conversations/conv1")
        .set(buildValidConversation("alice")),
    );
    await assertSucceeds(
      aliceDb
        .doc("users/alice/conversations/conv1/messages/msg1")
        .set(buildValidMessage("alice")),
    );
    await assertSucceeds(
      aliceDb.doc("users/alice/reports/rep1").set(buildValidReport("alice")),
    );

    // Listing /users is forbidden even for authenticated users
    await assertFails(aliceDb.collection("users").get());
    await assertFails(bobDb.collection("users").get());

    // Bob cannot read, list, create, update, or delete Alice's documents
    await assertFails(bobDb.doc("users/alice").get());
    await assertFails(
      bobDb.doc("users/alice").set(buildValidUserProfile("alice")),
    );
    await assertFails(
      bobDb
        .doc("users/alice")
        .update({ displayName: "Hacked", updatedAt: serverTimestamp() }),
    );
    await assertFails(bobDb.doc("users/alice").delete());

    await assertFails(bobDb.collection("users/alice/conversations").get());
    await assertFails(bobDb.doc("users/alice/conversations/conv1").get());
    await assertFails(
      bobDb
        .doc("users/alice/conversations/conv2")
        .set(buildValidConversation("bob")),
    );
    await assertFails(bobDb.doc("users/alice/conversations/conv1").delete());

    await assertFails(
      bobDb.collection("users/alice/conversations/conv1/messages").get(),
    );
    await assertFails(
      bobDb
        .doc("users/alice/conversations/conv1/messages/msg2")
        .set(buildValidMessage("bob")),
    );

    await assertFails(bobDb.collection("users/alice/reports").get());
    await assertFails(bobDb.doc("users/alice/reports/rep1").get());
    await assertFails(
      bobDb
        .doc("users/alice/reports/rep1")
        .update({ userNotes: "Tampered", updatedAt: serverTimestamp() }),
    );
    await assertFails(bobDb.doc("users/alice/reports/rep1").delete());
  });

  it("4. rejects unsupported user profiles", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();

    await assertFails(
      aliceDb
        .doc("users/alice")
        .set(buildValidUserProfile("alice", { defaultProfile: "admin" })),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/conversations/conv1")
        .set(buildValidConversation("alice", { profile: "guest" })),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/reports/rep1")
        .set(buildValidReport("alice", { profile: "rescuer" })),
    );
  });

  it("5. rejects unsupported languages", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();

    await assertFails(
      aliceDb
        .doc("users/alice")
        .set(buildValidUserProfile("alice", { preferredLanguage: "es" })),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/conversations/conv1")
        .set(buildValidConversation("alice", { language: "ar" })),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/conversations/conv1/messages/msg1")
        .set(buildValidMessage("alice", { language: "de" })),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/reports/rep1")
        .set(buildValidReport("alice", { language: "pt" })),
    );
  });

  it("6. rejects unsupported cities and non-canonical aliases", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();

    for (const invalidCity of ["paris", "fez", "tanger", "marrakesh", ""]) {
      await assertFails(
        aliceDb
          .doc("users/alice")
          .set(buildValidUserProfile("alice", { defaultCitySlug: invalidCity })),
      );
    }

    await assertFails(
      aliceDb.doc("users/alice").set(
        buildValidUserProfile("alice", {
          favoriteCities: ["rabat", "tokyo"],
        }),
      ),
    );
    await assertFails(
      aliceDb.doc("users/alice").set(
        buildValidUserProfile("alice", {
          favoriteCities: [...CANONICAL_CITIES, "rabat"],
        }),
      ),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/conversations/conv1")
        .set(buildValidConversation("alice", { citySlug: "fez" })),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/reports/rep1")
        .set(buildValidReport("alice", { citySlug: "madrid" })),
    );
    await assertFails(
      aliceDb
        .doc("users/alice")
        .set(buildValidUserProfile("alice", { defaultCitySlug: null })),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/conversations/conv-empty-city")
        .set(buildValidConversation("alice", { citySlug: "" })),
    );

    // Cityless assistant conversations/messages ("Aucune ville") explicitly use null
    await assertSucceeds(
      aliceDb
        .doc("users/alice/conversations/conv-null-city")
        .set(buildValidConversation("alice", { citySlug: null })),
    );
    await assertSucceeds(
      aliceDb
        .doc("users/alice/conversations/conv-null-city/messages/msg-null-city")
        .set(buildValidMessage("alice", { citySlug: null })),
    );
  });

  it("7. rejects text fields exceeding maximum allowed sizes or empty required strings", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();

    await assertFails(
      aliceDb.doc("users/alice").set(
        buildValidUserProfile("alice", {
          displayName: "a".repeat(81),
        }),
      ),
    );
    await assertFails(
      aliceDb.doc("users/alice/conversations/conv1").set(
        buildValidConversation("alice", {
          title: "t".repeat(141),
        }),
      ),
    );
    await assertFails(
      aliceDb.doc("users/alice/conversations/conv1").set(
        buildValidConversation("alice", {
          title: "",
        }),
      ),
    );
    await assertFails(
      aliceDb.doc("users/alice/conversations/conv1/messages/msg-user").set(
        buildValidMessage("alice", {
          role: "user",
          content: "u".repeat(1501),
        }),
      ),
    );
    await assertFails(
      aliceDb.doc("users/alice/conversations/conv1/messages/msg-bot").set(
        buildValidMessage("alice", {
          role: "assistant",
          content: "b".repeat(6001),
        }),
      ),
    );
    await assertFails(
      aliceDb.doc("users/alice/reports/rep1").set(
        buildValidReport("alice", {
          advisoryText: "r".repeat(6001),
        }),
      ),
    );
    await assertFails(
      aliceDb.doc("users/alice/reports/rep2").set(
        buildValidReport("alice", {
          userNotes: "n".repeat(1501),
        }),
      ),
    );
    await assertFails(
      aliceDb.doc("users/alice/reports/rep3").set(
        buildValidReport("alice", {
          riskSnapshot: buildValidRiskSnapshot({
            disclaimer: "d".repeat(301),
          }),
        }),
      ),
    );
  });

  it("8. rejects mismatched or modified owner uid", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();

    await assertFails(
      aliceDb
        .doc("users/alice")
        .set(buildValidUserProfile("alice", { uid: "bob" })),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/conversations/conv1")
        .set(buildValidConversation("alice", { uid: "bob" })),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/reports/rep1")
        .set(buildValidReport("alice", { uid: "bob" })),
    );

    await assertSucceeds(
      aliceDb.doc("users/alice").set(buildValidUserProfile("alice")),
    );
    await assertFails(
      aliceDb.doc("users/alice").update({
        uid: "bob",
        updatedAt: serverTimestamp(),
      }),
    );

    await assertSucceeds(
      aliceDb
        .doc("users/alice/conversations/conv1")
        .set(buildValidConversation("alice")),
    );
    await assertFails(
      aliceDb.doc("users/alice/conversations/conv1").update({
        uid: "bob",
        updatedAt: serverTimestamp(),
      }),
    );
  });

  it("9. rejects modifying immutable creation fields, message history, and Risk Engine snapshots", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();

    await assertSucceeds(
      aliceDb.doc("users/alice").set(buildValidUserProfile("alice")),
    );
    await assertFails(
      aliceDb.doc("users/alice").update({
        createdAt: firebase.firestore.Timestamp.fromMillis(1_700_000_000_000),
        updatedAt: serverTimestamp(),
      }),
    );

    await assertSucceeds(
      aliceDb
        .doc("users/alice/conversations/conv1")
        .set(buildValidConversation("alice")),
    );
    await assertFails(
      aliceDb.doc("users/alice/conversations/conv1").update({
        createdAt: firebase.firestore.Timestamp.fromMillis(1_700_000_000_000),
        updatedAt: serverTimestamp(),
      }),
    );

    // Messages are immutable after creation
    const msgRef = aliceDb.doc(
      "users/alice/conversations/conv1/messages/msg1",
    );
    await assertSucceeds(msgRef.set(buildValidMessage("alice")));
    await assertFails(
      msgRef.update({
        content: "Modified assistant history",
      }),
    );

    // Report createdAt and riskSnapshot cannot be altered after creation
    const reportRef = aliceDb.doc("users/alice/reports/rep1");
    await assertSucceeds(reportRef.set(buildValidReport("alice")));
    await assertFails(
      reportRef.update({
        createdAt: firebase.firestore.Timestamp.fromMillis(1_700_000_000_000),
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      reportRef.update({
        riskSnapshot: buildValidRiskSnapshot({ overallRisk: "high" }),
        updatedAt: serverTimestamp(),
      }),
    );
    await assertFails(
      reportRef.update({
        "riskSnapshot.riskLevels.wind": "low",
        updatedAt: serverTimestamp(),
      }),
    );

    // Invalid risk level inside riskSnapshot.riskLevels is rejected on create
    await assertFails(
      aliceDb.doc("users/alice/reports/rep-bad-risk").set(
        buildValidReport("alice", {
          riskSnapshot: buildValidRiskSnapshot({
            riskLevels: { wind: "extreme" },
          }),
        }),
      ),
    );
  });

  it("10. rejects any report or riskSnapshot claiming isOfficialWarning: true", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();

    await assertFails(
      aliceDb.doc("users/alice/reports/rep-official").set(
        buildValidReport("alice", {
          isOfficialWarning: true,
        }),
      ),
    );
    await assertFails(
      aliceDb.doc("users/alice/reports/rep-snap-official").set(
        buildValidReport("alice", {
          riskSnapshot: buildValidRiskSnapshot({
            isOfficialWarning: true,
          }),
        }),
      ),
    );
    await assertFails(
      aliceDb.doc("users/alice/conversations/conv1/messages/msg-official").set(
        buildValidMessage("alice", {
          riskSnapshot: buildValidRiskSnapshot({
            isOfficialWarning: true,
          }),
        }),
      ),
    );
  });

  it("11. rejects undeclared fields, client-forged timestamps, and unexpected collections", async () => {
    const aliceDb = testEnv.authenticatedContext("alice").firestore();

    // Unexpected root collections and subcollections
    await assertFails(
      aliceDb.doc("publicAlerts/alert1").set({ message: "Fake alert" }),
    );
    await assertFails(aliceDb.doc("publicAlerts/alert1").get());
    await assertFails(aliceDb.doc("admin/config").set({ maintenance: true }));
    await assertFails(
      aliceDb.doc("users/alice/privateNotes/note1").set({ text: "Hidden" }),
    );
    await assertFails(
      aliceDb
        .doc("users/alice/conversations/conv1/messages/msg1/extra/sub1")
        .set({ foo: "bar" }),
    );

    // Extra undeclared fields
    await assertFails(
      aliceDb.doc("users/alice").set({
        ...buildValidUserProfile("alice"),
        isAdmin: true,
      }),
    );
    await assertFails(
      aliceDb.doc("users/alice/conversations/conv1").set({
        ...buildValidConversation("alice"),
        unexpectedField: "bad",
      }),
    );
    await assertFails(
      aliceDb.doc("users/alice/reports/rep1").set({
        ...buildValidReport("alice"),
        severityOverride: "high",
      }),
    );

    // Client-forged timestamp instead of serverTimestamp()
    await assertFails(
      aliceDb.doc("users/alice").set(
        buildValidUserProfile("alice", {
          createdAt: firebase.firestore.Timestamp.fromMillis(1_700_000_000_000),
          updatedAt: firebase.firestore.Timestamp.fromMillis(1_700_000_000_000),
        }),
      ),
    );
  });
});
