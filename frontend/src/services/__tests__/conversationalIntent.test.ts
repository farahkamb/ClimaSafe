import { describe, expect, it } from "vitest";
import {
  detectConversationalIntent,
  detectPureConversationalIntent,
  generateConversationalReply,
} from "../conversationalIntent";

describe("Conversational Intent detection and instant responses", () => {
  it("recognizes pure French greetings and produces natural immediate responses", () => {
    const greetings = ["Bonjour", "bonjour !", "Salut", "bonsoir", "coucou", "Allô"];
    for (const phrase of greetings) {
      const intent = detectPureConversationalIntent(phrase);
      expect(intent).toBe("greeting");
      const reply = generateConversationalReply(intent!, "fr");
      expect(reply).toContain("Bonjour !");
      expect(reply).toContain("ClimaSafe");
    }
  });

  it("recognizes pure English greetings and produces natural immediate responses", () => {
    const greetings = ["Hello", "Hi", "hey there", "Good morning", "good evening"];
    for (const phrase of greetings) {
      const intent = detectPureConversationalIntent(phrase);
      expect(intent).toBe("greeting");
      const reply = generateConversationalReply(intent!, "en");
      expect(reply).toContain("Hello!");
      expect(reply).toContain("ClimaSafe");
    }
  });

  it("recognizes gratitude in French and English", () => {
    expect(detectPureConversationalIntent("Merci")).toBe("thanks");
    expect(detectPureConversationalIntent("Merci beaucoup !")).toBe("thanks");
    expect(generateConversationalReply("thanks", "fr")).toContain("Je vous en prie !");

    expect(detectPureConversationalIntent("Thank you")).toBe("thanks");
    expect(detectPureConversationalIntent("Thanks a lot")).toBe("thanks");
    expect(generateConversationalReply("thanks", "en")).toContain("very welcome");
  });

  it("recognizes wellbeing and small talk without triggering cloud", () => {
    expect(detectPureConversationalIntent("Comment vas-tu ?")).toBe("wellbeing");
    expect(detectPureConversationalIntent("ça va ?")).toBe("wellbeing");
    expect(generateConversationalReply("wellbeing", "fr")).toContain("très bien, merci");

    expect(detectPureConversationalIntent("How are you?")).toBe("wellbeing");
    expect(detectPureConversationalIntent("How are you doing")).toBe("wellbeing");
    expect(generateConversationalReply("wellbeing", "en")).toContain("doing well");
  });

  it("recognizes goodbyes in French and English", () => {
    expect(detectPureConversationalIntent("Au revoir")).toBe("goodbye");
    expect(detectPureConversationalIntent("Bonne journée !")).toBe("goodbye");
    expect(generateConversationalReply("goodbye", "fr")).toContain("Au revoir");

    expect(detectPureConversationalIntent("Goodbye")).toBe("goodbye");
    expect(detectPureConversationalIntent("See you soon")).toBe("goodbye");
    expect(generateConversationalReply("goodbye", "en")).toContain("Goodbye");
  });

  it("does NOT classify climate questions or city queries as pure greetings", () => {
    const climateQueries = [
      "Quel temps à Rabat ?",
      "Bonjour, quel est le risque de vent à Casablanca ?",
      "Est-ce qu'il pleut à Tanger ?",
      "Y a-t-il une canicule à Marrakech ?",
      "Risque d'inondation oued ?",
      "What is the weather in Agadir?",
      "Hello, any heat risk in Fes?",
    ];
    for (const q of climateQueries) {
      expect(detectPureConversationalIntent(q)).toBeNull();
      expect(detectConversationalIntent(q)).toBe("weather_or_risk");
    }
  });

  it("distinguishes ClimaSafe capability inquiries from out of scope queries", () => {
    expect(detectConversationalIntent("C'est quoi ClimaSafe ?")).toBe("about_climasafe");
    expect(detectConversationalIntent("What can you do?")).toBe("about_climasafe");
    expect(generateConversationalReply("about_climasafe", "fr")).toContain("plateforme de prévention");

    expect(detectConversationalIntent("Donne-moi une recette de cuisine")).toBe("out_of_scope");
    expect(detectConversationalIntent("Write a python script")).toBe("out_of_scope");
    expect(generateConversationalReply("out_of_scope", "fr")).toContain("spécialisé exclusivement");
  });
});
