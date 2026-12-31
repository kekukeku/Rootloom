import { describe, expect, it } from "vitest";

import { detectImageFileMime, detectImageMime } from "./browserFiles";

const PNG_HEADER = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_HEADER = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const GIF87A = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]);
const GIF89A = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
const WEBP_HEADER = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
]);

describe("browser image signature validation", () => {
  it("matches Rust media.rs signatures and rejects everything else", () => {
    expect(detectImageMime(PNG_HEADER)).toBe("image/png");
    expect(detectImageMime(JPEG_HEADER)).toBe("image/jpeg");
    expect(detectImageMime(GIF87A)).toBe("image/gif");
    expect(detectImageMime(GIF89A)).toBe("image/gif");
    expect(detectImageMime(WEBP_HEADER)).toBe("image/webp");
    expect(detectImageMime(new TextEncoder().encode("<svg></svg>"))).toBeNull();
    expect(detectImageMime(new TextEncoder().encode("hello"))).toBeNull();
    expect(detectImageMime(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBeNull();
  });

  it("reads the signature from a File before accepting it", async () => {
    const spoofed = new File(["hello"], "fake.png", { type: "image/png" });
    expect(await detectImageFileMime(spoofed)).toBeNull();
    const png = new File([PNG_HEADER], "real.bin", { type: "application/octet-stream" });
    expect(await detectImageFileMime(png)).toBe("image/png");
  });
});
