import { afterEach, describe, expect, it, vi } from "vitest";

const originalWindow = (globalThis as { window?: unknown }).window;

afterEach(() => {
  vi.doUnmock("./syntheticSeed");
  vi.doUnmock("@tauri-apps/api/core");
  vi.resetModules();
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

describe("browser IPC runtime selection", () => {
  it("does not initialize the synthetic demo graph in desktop runtime", async () => {
    const actual = await vi.importActual<typeof import("./syntheticSeed")>(
      "./syntheticSeed"
    );
    const seedSpy = vi.fn(actual.buildSyntheticSeedGraph);
    vi.doMock("./syntheticSeed", () => ({
      ...actual,
      buildSyntheticSeedGraph: seedSpy,
    }));
    vi.doMock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
    (globalThis as { window?: unknown }).window = { __TAURI_INTERNALS__: {} };

    const ipcModule = await import("./ipc");
    expect(ipcModule.isBrowserMode).toBe(false);
    expect(seedSpy).not.toHaveBeenCalled();
  });

  it("selects and initializes the browser transport once in browser runtime", async () => {
    const actual = await vi.importActual<typeof import("./syntheticSeed")>(
      "./syntheticSeed"
    );
    const seedSpy = vi.fn(actual.buildSyntheticSeedGraph);
    vi.doMock("./syntheticSeed", () => ({
      ...actual,
      buildSyntheticSeedGraph: seedSpy,
    }));
    vi.doMock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
    (globalThis as { window?: unknown }).window = {};

    const ipcModule = await import("./ipc");
    expect(ipcModule.isBrowserMode).toBe(true);
    expect(seedSpy).toHaveBeenCalledTimes(1);
    const graph = await ipcModule.ipc.loadGraph();
    expect(seedSpy).toHaveBeenCalledTimes(1);
    expect(graph.persons).toHaveLength(21);
    await ipcModule.ipc.loadGraph();
    expect(seedSpy).toHaveBeenCalledTimes(1);
  });
});
