import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  webContents: { fromId: vi.fn() },
}));

import { BrowserGuestManager } from "../src/main/browserView/browserGuestManager.js";

describe("BrowserGuestManager download listener cleanup", () => {
  it("removes the captured session listener even after the guest is destroyed", () => {
    const manager = new BrowserGuestManager();
    const on = vi.fn();
    const removeListener = vi.fn();
    const session = { on, removeListener };
    let destroyed = false;
    const guest: Record<string, unknown> = {
      id: 101,
      isDestroyed: () => destroyed,
      getURL: () => "https://example.com",
      getTitle: () => "Example",
    };
    Object.defineProperty(guest, "session", {
      get() {
        if (destroyed) {
          throw new Error("Object has been destroyed");
        }
        return session;
      },
    });
    const tab = {
      tabId: "tab-download-cleanup",
      guest,
      lifecycle: "attached",
      cachedUrl: "",
      cachedTitle: "",
      cdpAttached: false,
      loading: false,
      mediaActive: false,
    };
    const internals = manager as unknown as {
      setupDownloadTracking(tab: unknown, guest: unknown): void;
      detachGuest(tab: unknown): void;
    };

    internals.setupDownloadTracking(tab, guest);
    expect(on).toHaveBeenCalledWith("will-download", expect.any(Function));
    const listener = on.mock.calls.find(([event]) => event === "will-download")?.[1];
    expect(listener).toBeTypeOf("function");

    destroyed = true;
    expect(() => internals.detachGuest(tab)).not.toThrow();

    expect(removeListener).toHaveBeenCalledWith("will-download", listener);
    expect((tab as { downloadCleanup?: unknown }).downloadCleanup).toBeUndefined();
  });
});
