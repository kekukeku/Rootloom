const POEM_PUNCT = new Set([
  ",",
  ".",
  ";",
  ":",
  "，",
  "。",
  "；",
  "：",
  "、",
  "！",
  "？",
  "!",
  "?",
  "·",
]);

export function parsePoemChars(poem: string): string[] {
  const chars: string[] = [];
  for (const ch of poem) {
    if (!/\s/.test(ch) && !POEM_PUNCT.has(ch)) {
      chars.push(ch);
    }
  }
  return chars;
}

export function suggestGenerationChar(
  poem: string,
  offset: number,
  genNum: number | null
): string | null {
  if (genNum === null || Number.isNaN(genNum)) return null;
  const chars = parsePoemChars(poem);
  const idx = genNum - offset;
  if (idx < 0 || idx >= chars.length) return null;
  return chars[idx];
}
