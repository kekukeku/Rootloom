import { afterEach, describe, expect, it, vi } from "vitest";

const originalWindow = (globalThis as { window?: unknown }).window;
const LAYOUT_KEY = "rootloom-browser-layout-v1";

function installBrowserWindow() {
  const storage = new Map<string, string>();
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value);
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
  };
  return storage;
}

afterEach(() => {
  vi.resetModules();
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});

describe("browser manual layout persistence", () => {
  it("persists person cleanup after deletion and leaves unrelated keys alone", async () => {
    const storage = installBrowserWindow();
    const { makeViewKey, useGenealogyStore } = await import("./useGenealogyStore");
    await useGenealogyStore.getState().loadGraph(false);
    const viewKey = makeViewKey("demo-p-17", "hourglass");
    useGenealogyStore.getState().setManualPosition(viewKey, "demo-p-17", { x: 1, y: 2 });
    useGenealogyStore.getState().setManualPosition(viewKey, "demo-p-18", { x: 3, y: 4 });
    storage.set("unrelated-key", "keep");

    await useGenealogyStore.getState().deletePerson("demo-p-17");
    expect(useGenealogyStore.getState().manualPositionsByView[viewKey]).toEqual({
      "demo-p-18": { x: 3, y: 4 },
    });
    expect(JSON.parse(storage.get(LAYOUT_KEY)!)[viewKey]).toEqual({
      "demo-p-18": { x: 3, y: 4 },
    });
    expect(storage.get("unrelated-key")).toBe("keep");
  });

  it("clears only the scoped layout key when restoring", async () => {
    const storage = installBrowserWindow();
    const { makeViewKey, useGenealogyStore } = await import("./useGenealogyStore");
    await useGenealogyStore.getState().loadGraph(false);
    const { getBrowserIpc } = await import("../lib/browserTransport");
    const snapshot = await getBrowserIpc().exportSnapshotJson();
    const viewKey = makeViewKey("demo-p-17", "hourglass");
    useGenealogyStore.getState().setManualPosition(viewKey, "demo-p-17", { x: 5, y: 6 });
    storage.set("rootloom-theme", "dark");
    storage.set("unrelated-key", "keep");

    await getBrowserIpc().restoreSnapshotJson(snapshot);
    useGenealogyStore.getState().clearManualPositions();
    await useGenealogyStore.getState().loadGraph(false);
    expect(useGenealogyStore.getState().manualPositionsByView).toEqual({});
    expect(storage.has(LAYOUT_KEY)).toBe(false);
    expect(storage.get("rootloom-theme")).toBe("dark");
    expect(storage.get("unrelated-key")).toBe("keep");
  });
});
