import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { buildSystemPrompt, callAnthropic, callOpenAI, getAiApiKey, getDefaultModel } from "../ai-api.js";

describe("getAiApiKey", () => {
  beforeEach(() => {
    // Keep the window override separate from the global define in jsdom.
    vi.stubGlobal("window", {});
  });
  afterEach(() => vi.unstubAllGlobals());

  it("returns the defined key", () => {
    vi.stubGlobal("__TOME_AI_API_KEY__", "dev-key");
    expect(getAiApiKey()).toBe("dev-key");
  });

  it("preserves an empty dev key", () => {
    vi.stubGlobal("__TOME_AI_API_KEY__", "");
    expect(getAiApiKey()).toBe("");
  });

  it("returns undefined without a define or window key", () => {
    expect(getAiApiKey()).toBeUndefined();
  });

  it("prefers the window key over the define", () => {
    vi.stubGlobal("__TOME_AI_API_KEY__", "dev-key");
    window.__TOME_AI_API_KEY__ = "window-key";
    expect(getAiApiKey()).toBe("window-key");
  });
});

describe("buildSystemPrompt", () => {
  it("returns base instruction when no context", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("documentation assistant");
  });

  it("includes context when provided", () => {
    const prompt = buildSystemPrompt("Some doc content");
    expect(prompt).toContain("Some doc content");
    expect(prompt).toContain("Documentation:");
  });

  it("truncates long context", () => {
    const longContext = "x".repeat(200000);
    const prompt = buildSystemPrompt(longContext);
    expect(prompt.length).toBeLessThan(200000);
    expect(prompt).toContain("[Documentation truncated...]");
  });

  it("uses custom instruction when provided", () => {
    const prompt = buildSystemPrompt("docs", "You are a search assistant.");
    expect(prompt).toContain("You are a search assistant.");
    expect(prompt).not.toContain("documentation assistant");
  });
});

describe("getDefaultModel", () => {
  it("returns gpt-6-luna for openai", () => {
    expect(getDefaultModel("openai")).toBe("gpt-6-luna");
  });

  it("returns claude model for anthropic", () => {
    expect(getDefaultModel("anthropic")).toBe("claude-sonnet-5-6");
  });

  it("returns claude model for custom provider", () => {
    expect(getDefaultModel("custom")).toContain("claude");
  });
});

describe("callOpenAI", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["gpt-6-luna", "developer"],
    ["custom-model", "system"],
  ])("sends instructions to %s with the %s role", async (model, role) => {
    const fetch = vi.fn().mockResolvedValue(Response.json({
      choices: [{ message: { content: "First answer" } }],
    }));
    vi.stubGlobal("fetch", fetch);

    const answer = await callOpenAI(
      [{ role: "user", content: "How?" }], "test-key", model, "Answer briefly",
    );
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
      model,
      messages: [
        { role, content: "Answer briefly" },
        { role: "user", content: "How?" },
      ],
    });
    expect(answer).toBe("First answer");
  });
});

describe("callAnthropic", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("allows 4096 tokens and returns the first text block after thinking", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json({
      content: [
        { type: "thinking", thinking: "Considering the question" },
        { type: "text", text: "First answer" },
        { type: "text", text: "More details" },
      ],
    }));
    vi.stubGlobal("fetch", fetch);
    const answer = await callAnthropic(
      [{ role: "user", content: "How?" }], "test-key", "custom-model", "Answer briefly",
    );
    expect.soft(answer).toBe("First answer");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
      model: "custom-model", max_tokens: 4096,
    });
  });

  it("falls back when there is no text block", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      content: [{ type: "thinking", thinking: "No answer yet" }],
    })));
    expect(await callAnthropic([], "test-key", "custom-model", "")).toBe("No response.");
  });
});
