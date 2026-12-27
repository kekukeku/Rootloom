import { describe, expect, it } from "vitest";

import { resolveCssVariables, utf8ToBase64 } from "./canvasExport";

describe("canvasExport", () => {
  it("resolves theme CSS variables cleanly inside SVG markup", () => {
    const raw =
      '<svg><rect fill="var(--bg-card)" stroke="var(--accent-vermilion)" /><line stroke="var(--unknown)" /></svg>';
    const resolved = resolveCssVariables(raw, {
      "--bg-card": "#FFFFFF",
      "--accent-vermilion": "#B83B2A",
    });
    expect(resolved).toContain('fill="#FFFFFF"');
    expect(resolved).toContain('stroke="#B83B2A"');
    expect(resolved).toContain('stroke="var(--unknown)"');
  });

  it("encodes UTF-8 Chinese SVG text to valid Base64", () => {
    const input = '<svg><text>溯脉 · 崇本堂</text></svg>';
    const b64 = utf8ToBase64(input);
    const decoded = Buffer.from(b64, "base64").toString("utf8");
    expect(decoded).toBe(input);
  });
});
