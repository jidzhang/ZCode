import { describe, expect, it } from "vitest";
import { highlightCode } from "@/lib/shikiHighlighter.js";
import { uiMemoryDiagnosticsRegistry } from "@/lib/memoryDiagnostics.js";

function highlight(code: string): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const result = highlightCode(code, "js", "github-light", () => resolve());
      if (result) {
        resolve();
      }
    } catch (error) {
      reject(error);
    }
  });
}

describe("shiki token cache bounds", () => {
  it("keeps the token cache bounded after many distinct streaming chunks", async () => {
    for (let index = 0; index < 140; index += 1) {
      await highlight(`const chunk_${index} = ${index};`);
    }

    const counters = uiMemoryDiagnosticsRegistry.collect();
    expect(counters["shiki.tokensCache"]).toBeGreaterThan(0);
    expect(counters["shiki.tokensCache"]).toBeLessThanOrEqual(128);
  }, 60_000);
});
