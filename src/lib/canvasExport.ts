const THEME_CSS_VARS = [
  "--bg-paper",
  "--bg-canvas",
  "--bg-elevated",
  "--bg-card",
  "--bg-panel",
  "--border-subtle",
  "--border-strong",
  "--ink-primary",
  "--ink-secondary",
  "--ink-muted",
  "--accent-vermilion",
  "--accent-vermilion-soft",
  "--accent-indigo",
  "--accent-indigo-soft",
  "--accent-gold",
  "--dot-grid",
  "--edge-line",
  "--edge-spouse",
] as const;

export function resolveCssVariables(
  svgMarkup: string,
  vars: Record<string, string>
): string {
  return svgMarkup.replace(/var\((--[a-z0-9-]+)\)/gi, (_full, name: string) => {
    const val = vars[name];
    return val && val.trim().length > 0 ? val.trim() : _full;
  });
}

export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function collectThemeVars(): Record<string, string> {
  const styles = window.getComputedStyle(document.documentElement);
  const map: Record<string, string> = {};
  for (const name of THEME_CSS_VARS) {
    map[name] = styles.getPropertyValue(name).trim();
  }
  return map;
}

export interface SerializedSvg {
  svgMarkup: string;
  width: number;
  height: number;
}

export function serializeArchivalSvg(
  svgEl: SVGSVGElement,
  options: { padding?: number } = {}
): SerializedSvg {
  const padding = options.padding ?? 48;
  const sceneRoot =
    svgEl.querySelector<SVGGElement>("g.rl-scene-root") ??
    svgEl.querySelector<SVGGElement>("g.rl-fan-root");

  const bbox = sceneRoot
    ? sceneRoot.getBBox()
    : { x: 0, y: 0, width: svgEl.clientWidth || 1200, height: svgEl.clientHeight || 800 };

  const vbX = bbox.x - padding;
  const vbY = bbox.y - padding;
  const width = Math.max(320, Math.ceil(bbox.width + padding * 2));
  const height = Math.max(240, Math.ceil(bbox.height + padding * 2));

  const cloned = svgEl.cloneNode(true) as SVGSVGElement;
  cloned.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  cloned.setAttribute("width", String(width));
  cloned.setAttribute("height", String(height));
  cloned.setAttribute("viewBox", `${vbX} ${vbY} ${width} ${height}`);

  // Strip interactive quick-add overlay and dot-grid background rect
  cloned.querySelector("g.rl-overlay")?.remove();
  const clonedScene =
    cloned.querySelector<SVGGElement>("g.rl-scene-root") ??
    cloned.querySelector<SVGGElement>("g.rl-fan-root");
  if (clonedScene) {
    clonedScene.removeAttribute("transform");
  }

  const vars = collectThemeVars();
  const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bgRect.setAttribute("x", String(vbX));
  bgRect.setAttribute("y", String(vbY));
  bgRect.setAttribute("width", String(width));
  bgRect.setAttribute("height", String(height));
  bgRect.setAttribute("fill", vars["--bg-paper"] || "#FAF8F5");

  // Remove screen-only full-percent dot grid rect
  cloned.querySelectorAll('rect[fill="url(#rl-dot-grid)"]').forEach((el) => el.remove());

  const styleEl = document.createElementNS("http://www.w3.org/2000/svg", "style");
  styleEl.textContent = `
    text { font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Serif SC", "Microsoft YaHei", sans-serif; }
    .font-serif-archival { font-family: "Songti SC", "STSong", "Noto Serif SC", Georgia, serif; }
  `;

  cloned.insertBefore(bgRect, cloned.firstChild);
  cloned.insertBefore(styleEl, cloned.firstChild);

  const serializer = new XMLSerializer();
  const rawMarkup = serializer.serializeToString(cloned);
  const resolved = resolveCssVariables(rawMarkup, vars);

  return {
    svgMarkup: `<?xml version="1.0" encoding="UTF-8"?>\n${resolved}`,
    width,
    height,
  };
}

export async function renderSvgToPngBase64(
  svgMarkup: string,
  width: number,
  height: number,
  requestedScale = 3
): Promise<string> {
  const maxDim = 8192;
  const maxScale = Math.min(maxDim / width, maxDim / height);
  const scale =
    maxScale < 1 ? maxScale : Math.max(1, Math.min(requestedScale, maxScale));
  const outW = Math.round(width * scale);
  const outH = Math.round(height * scale);

  const blob = new Blob([svgMarkup], { type: "image/svg+xml;charset=utf-8" });
  const url = URL.createObjectURL(blob);

  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("SVG 渲染为位图失败"));
      img.src = url;
    });

    const canvas = document.createElement("canvas");
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("无法创建离屏绘图上下文");
    ctx.drawImage(img, 0, 0, outW, outH);

    const dataUrl = canvas.toDataURL("image/png");
    const commaIdx = dataUrl.indexOf(",");
    return commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  } finally {
    URL.revokeObjectURL(url);
  }
}
