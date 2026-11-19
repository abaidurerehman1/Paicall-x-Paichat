import { afterEach, describe, expect, it } from "vitest";
import { createOpenAIClient, openAiBaseUrl } from "../utils/openai-client";

describe("OpenAI client address (OPENAI_API_URL)", () => {
  const saved = process.env.OPENAI_API_URL;
  afterEach(() => {
    if (saved === undefined) delete process.env.OPENAI_API_URL;
    else process.env.OPENAI_API_URL = saved;
  });

  it("uses OpenAI itself when no address is set", () => {
    delete process.env.OPENAI_API_URL;
    expect(openAiBaseUrl()).toBeUndefined();
    expect(createOpenAIClient("k").baseURL).toBe("https://api.openai.com/v1");
  });

  it("sends every SDK call to a configured gateway or test server, with /v1 added once", () => {
    process.env.OPENAI_API_URL = "http://localhost:7814";
    expect(openAiBaseUrl()).toBe("http://localhost:7814/v1");
    expect(createOpenAIClient("k").baseURL).toBe("http://localhost:7814/v1");
    process.env.OPENAI_API_URL = "https://gateway.example.com/openai/v1/";
    expect(openAiBaseUrl()).toBe("https://gateway.example.com/openai/v1");
  });
});
