import { describe, expect, it } from "vitest";
import type { ZCodeTaskSnapshot } from "@zcode/shared";
import { createTaskSnapshotMemoryCache } from "@/hooks/useZCodeTaskService.js";

function snapshotSize(fragment: string): ZCodeTaskSnapshot {
  return { messages: [{ role: "user", text: fragment }] } as unknown as ZCodeTaskSnapshot;
}

describe("task snapshot memory cache", () => {
  it("evicts the least recently used entry when entry count exceeds the budget", () => {
    const cache = createTaskSnapshotMemoryCache({ maxEntries: 2, maxTotalBytes: 1024 * 1024 });
    cache.write("a", { etag: "ea", snapshot: snapshotSize("a") });
    cache.write("b", { etag: "eb", snapshot: snapshotSize("b") });
    expect(cache.read("a")?.etag).toBe("ea");

    cache.write("c", { etag: "ec", snapshot: snapshotSize("c") });

    expect(cache.size).toBe(2);
    expect(cache.read("b")).toBeUndefined();
    expect(cache.read("a")?.etag).toBe("ea");
    expect(cache.read("c")?.etag).toBe("ec");
  });

  it("evicts oldest entries to stay under the serialized byte budget", () => {
    const single = snapshotSize("x".repeat(200));
    const bytes = new TextEncoder().encode(JSON.stringify(single)).byteLength;
    const cache = createTaskSnapshotMemoryCache({
      maxEntries: 10,
      maxTotalBytes: bytes * 2,
    });
    cache.write("a", { etag: "ea", snapshot: single });
    cache.write("b", { etag: "eb", snapshot: single });
    expect(cache.size).toBe(2);

    cache.write("c", { etag: "ec", snapshot: single });

    expect(cache.size).toBe(2);
    expect(cache.read("a")).toBeUndefined();
    expect(cache.read("b")?.etag).toBe("eb");
    expect(cache.read("c")?.etag).toBe("ec");
  });

  it("skips caching a single snapshot larger than the total budget", () => {
    const cache = createTaskSnapshotMemoryCache({ maxEntries: 10, maxTotalBytes: 128 });
    cache.write("huge", { etag: "eh", snapshot: snapshotSize("x".repeat(500)) });

    expect(cache.size).toBe(0);
    expect(cache.read("huge")).toBeUndefined();
  });

  it("delete removes the entry and read touches LRU order", () => {
    const cache = createTaskSnapshotMemoryCache({ maxEntries: 2, maxTotalBytes: 1024 * 1024 });
    cache.write("a", { etag: "ea", snapshot: snapshotSize("a") });
    cache.write("b", { etag: "eb", snapshot: snapshotSize("b") });
    cache.delete("a");
    expect(cache.size).toBe(1);
    expect(cache.read("a")).toBeUndefined();
    expect(cache.read("b")?.etag).toBe("eb");
  });
});
