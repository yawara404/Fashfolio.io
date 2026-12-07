import type { Category } from "~/types/wardrobe";
import { translateJaToEnPrompt } from "./jaEnPrompt";

/**
 * Default wardrobe art direction. Every on-device generation uses these
 * tokens so new garments look like they belong in the same SVG wardrobe:
 * flat 2D shapes, cel shading, clean outlines and flat colors.
 * The worker reserves this in the CLIP tail with the composition and
 * human-free anchors, so a long description cannot change the world view.
 */
export const STYLE_ANCHOR =
  "clothing only, empty clothes, flat 2d clothing item, cel shading, clean outline, flat colors";

/**
 * SD-Turbo has a 77-token CLIP window and does not accept a negative prompt,
 * so the "no people" instruction is kept as a short, fixed suffix that is
 * always included in the prompt. "flat lay" is deliberately omitted because
 * it pulls the model toward realistic product photos.
 */
export const HUMAN_FREE_GUARD =
  "no humans, no person, no body, no mannequin, plain white background";

/**
 * Fixed composition anchors. They are reserved by the worker before the
 * free-form description is tokenised, so every generation keeps a single
 * garment displayed like a fashion-encyclopedia plate: front-facing, fully
 * visible, centred and laid out flat without a body.
 */
export const QUALITY_ANCHOR =
  "single garment, front view, full garment visible, centered, flat layout";

/**
 * Free-form descriptions are capped so the art style, palette and composition
 * anchors still fit inside CLIP's 77-token window for typical Japanese input.
 */
export const MAX_DESCRIPTION_CHARS = 120;

export interface PromptSuggestion {
  label: string;
  token: string;
  recommended?: boolean;
}

export interface PromptSuggestionGroup {
  id: string;
  label: string;
  hint: string;
  items: PromptSuggestion[];
}

/** Click-to-add English prompt vocabulary for people who do not write English. */
export const PROMPT_SUGGESTIONS: PromptSuggestionGroup[] = [
  {
    id: "art",
    label: "絵柄",
    hint: "衣装棚と同じ絵柄に固定",
    items: [
      {
        label: "シンプル",
        token: STYLE_ANCHOR,
        recommended: true,
      },
      {
        label: "くっきり線",
        token: "crisp clean outline, thick clean lineart",
      },
      {
        label: "やわらかセル",
        token: "soft cel shading, flat colors",
      },
      {
        label: "パステル",
        token: "pastel colors, flat colors",
      },
      {
        label: "ゲーム素材",
        token: "2d game asset, dress-up game item icon",
      },
    ],
  },
  {
    id: "silhouette",
    label: "形",
    hint: "シルエット・丈",
    items: [
      { label: "パフスリーブ", token: "puff sleeves" },
      { label: "長袖", token: "long sleeves" },
      { label: "ノースリーブ", token: "sleeveless" },
      { label: "Aライン", token: "A-line silhouette" },
      { label: "プリーツ", token: "pleated skirt" },
      { label: "ワイドパンツ", token: "wide-leg pants" },
      { label: "ショート丈", token: "cropped length" },
      { label: "オーバーサイズ", token: "oversized fit" },
      { label: "ハイウエスト", token: "high waist" },
    ],
  },
  {
    id: "material",
    label: "素材",
    hint: "布の質感",
    items: [
      { label: "コットン", token: "soft cotton" },
      { label: "リネン", token: "linen" },
      { label: "サテン", token: "satin" },
      { label: "レース", token: "lace" },
      { label: "チュール", token: "tulle" },
      { label: "デニム", token: "denim" },
      { label: "コーデュロイ", token: "corduroy" },
      { label: "リブニット", token: "ribbed knit" },
      { label: "ツイード", token: "tweed" },
      { label: "シフォン", token: "sheer chiffon" },
    ],
  },
  {
    id: "detail",
    label: "ディテール",
    hint: "飾り・金具",
    items: [
      { label: "リボン", token: "ribbon tie" },
      { label: "フリル", token: "frills" },
      { label: "レース飾り", token: "lace trim" },
      { label: "刺しゅう", token: "embroidery" },
      { label: "ポケット", token: "patch pockets" },
      { label: "金ボタン", token: "gold buttons" },
      { label: "パールボタン", token: "pearl buttons" },
      { label: "ベルト", token: "belted waist" },
      { label: "プリント柄", token: "graphic print" },
    ],
  },
  {
    id: "color",
    label: "色",
    hint: "配色のヒント",
    items: [
      { label: "パステルピンク", token: "pastel pink" },
      { label: "アイボリー", token: "ivory" },
      { label: "セージグリーン", token: "sage green" },
      { label: "ネイビー", token: "navy" },
      { label: "バーガンディ", token: "burgundy" },
      { label: "スカイブルー", token: "sky blue" },
      { label: "ラベンダー", token: "lavender" },
      { label: "チャコール", token: "charcoal" },
      { label: "モノトーン", token: "monochrome palette" },
    ],
  },
  {
    id: "mood",
    label: "雰囲気",
    hint: "コーデ名に入れてもOK",
    items: [
      { label: "ガーリー", token: "girly" },
      { label: "カジュアル", token: "casual" },
      { label: "クラシック", token: "classic" },
      { label: "ストリート", token: "street" },
      { label: "ファンタジー", token: "fantasy" },
      { label: "春", token: "spring" },
      { label: "夏", token: "summer" },
      { label: "秋", token: "autumn" },
      { label: "冬", token: "winter" },
      { label: "カフェ", token: "cafe" },
      { label: "海", token: "marine" },
      { label: "お花", token: "floral print" },
    ],
  },
];

const NAME_KEYWORD_TOKENS: Array<[RegExp, string]> = [
  [/春|spring|さくら|桜|sakura/i, "spring"],
  [/夏|summer|海|marine|beach/i, "summer marine"],
  [/秋|autumn|fall|紅葉/i, "autumn"],
  [/冬|winter|雪|snow/i, "winter"],
  [/カフェ|cafe|喫茶|tea time/i, "cafe"],
  [/ガーリー|girly|少女|リボン|ribbon|bow/i, "girly"],
  [/カジュアル|casual|デイリー|daily/i, "casual"],
  [/クラシック|classic|レトロ|retro|昭和/i, "classic"],
  [/ストリート|street|スポーツ|sporty|スポーティ/i, "street"],
  [/ファンタジー|fantasy|魔法|magic|星|starry/i, "fantasy"],
  [/森|forest|自然|nature|ボタニカル|botanical/i, "botanical"],
  [/夜|night|ナイト|midnight/i, "night"],
  [/モノトーン|monotone|白黒|black and white/i, "monochrome palette"],
  [/パステル|pastel/i, "pastel colors"],
  [/リボン|ribbon|bow/i, "ribbon accents"],
  [/レース|lace/i, "lace trim"],
  [/フリル|frill|ruffle/i, "frills"],
  [/花|floral|フラワー|flower/i, "floral print"],
  [/チェック|plaid|gingham|格子/i, "check pattern"],
  [/ニット|knit|編み/i, "knit texture"],
];

/** Read Japanese or English mood words from a coordinate name. */
export function derivePresetTokens(name: string, limit = 6): string {
  const tokens: string[] = [];
  for (const [pattern, token] of NAME_KEYWORD_TOKENS) {
    if (pattern.test(name) && !tokens.includes(token)) tokens.push(token);
    if (tokens.length >= limit) break;
  }
  return tokens.join(", ");
}

/** Translate a Japanese coordinate name/notes into English prompt tags. */
export function translateCoordinatePrompt(...parts: Array<string | undefined>): string {
  return translateJaToEnPrompt(parts.filter(Boolean).join(" ")).text;
}

function uniqueTokens(parts: Array<string | undefined>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    for (const token of part.split(",")) {
      const value = token.trim();
      if (!value) continue;
      const key = value.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(value);
    }
  }
  return result;
}

/** Merge comma-separated prompt parts while removing exact duplicates. */
export function mergePromptTokens(...parts: Array<string | undefined>): string {
  return uniqueTokens(parts).join(", ");
}

/** Keep complete comma-separated tags inside a character budget. */
export function limitPromptTokens(value: string, maxChars: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxChars) return trimmed;
  const parts = trimmed.split(",").map((part) => part.trim()).filter(Boolean);
  const kept: string[] = [];
  let length = 0;
  for (const part of parts) {
    const addition = kept.length ? part.length + 2 : part.length;
    if (length + addition > maxChars) break;
    kept.push(part);
    length += addition;
  }
  return kept.length ? kept.join(", ") : trimmed.slice(0, maxChars).trim();
}

const CATEGORY_COMPOSITION_HINTS: Partial<Record<Category, string>> = {
  tops: "symmetrical sleeves, no mannequin",
  outer: "symmetrical sleeves, no mannequin",
  inner: "no mannequin",
  bottoms: "no legs, no mannequin",
  shoes: "matching pair of shoes, side by side, no feet, no legs",
  socks: "matching pair of socks, side by side, no feet, no legs",
  head: "isolated fashion accessory, no head",
  bag: "isolated handbag, full strap visible",
  jewelry: "isolated jewelry piece, no neck, no skin",
};

const HAS_JAPANESE_RE = /[\u3040-\u30ff\u3400-\u9fff\uff66-\uff9f]/;

const HUMAN_NOUNS = "humans?|persons?|people|bodies|body|characters?|mannequins?|models?";

/**
 * Remove words that make CLIP draw a character instead of a garment. The
 * Japanese dictionary still translates コーデ as "coordinate" for the normal
 * prompt panel, but the on-device clothing generator must only see clothing
 * terms. Negations alone are not reliable in SD-Turbo.
 */
export function garmentOnlyText(value?: string): string {
  if (!value) return "";
  return value
    .replace(new RegExp(`\\b(no|without)\\s+(?:${HUMAN_NOUNS})\\b`, "gi"), "")
    .replace(/\b(coordinates?|outfits?)\b/gi, "clothing")
    .replace(new RegExp(`\\b(?:${HUMAN_NOUNS})\\b`, "gi"), "")
    .replace(/\s*,\s*,+/g, ", ")
    .replace(/^[\s,]+|[,\s]+$/g, "")
    .trim();
}

/** Convert any Japanese segments inside free-form input while keeping pure English intact. */
function normalizeDescriptionSegments(raw: string): string {
  if (!HAS_JAPANESE_RE.test(raw)) return raw;
  return raw
    .split(",")
    .map((segment) => {
      const trimmed = segment.trim();
      if (!trimmed) return "";
      return HAS_JAPANESE_RE.test(trimmed) ? translateCoordinatePrompt(trimmed) : trimmed;
    })
    .filter(Boolean)
    .join(", ");
}

/**
 * Build the clothing prompt. The fixed world-view style comes first so CLIP
 * preserves it, followed by the garment text. The worker re-appends
 * `STYLE_ANCHOR`, the composition anchor and the human-free guard, so a long
 * description cannot drop the wardrobe art direction.
 */
export function composeClothingPrompt(options: {
  description: string;
  name?: string;
  paletteColor?: string;
  category?: Category;
}): string {
  const normalizedDescription = garmentOnlyText(
    normalizeDescriptionSegments(options.description.trim()),
  );
  const description = limitPromptTokens(normalizedDescription, MAX_DESCRIPTION_CHARS);
  const subject = [options.name || "", options.description.trim()].join(" ");
  const preset = garmentOnlyText(derivePresetTokens(subject));
  const translated = garmentOnlyText(
    options.name?.trim() ? translateCoordinatePrompt(options.name) : "",
  );
  const categoryHint = garmentOnlyText(
    options.category ? CATEGORY_COMPOSITION_HINTS[options.category] : undefined,
  );
  return uniqueTokens([
    STYLE_ANCHOR,
    description,
    translated,
    preset,
    categoryHint,
    options.paletteColor,
    QUALITY_ANCHOR,
    HUMAN_FREE_GUARD,
  ]).join(", ");
}

/**
 * Pack a clothing prompt into CLIP's 77-token window (`[49406, ..., 49407, 0...]`)
 * using raw content token IDs (without embedded BOS/EOS markers) while reserving
 * room at the end for `STYLE_ANCHOR`, `QUALITY_ANCHOR` and `HUMAN_FREE_GUARD`.
 */
export function buildClothingTokenIds(
  encodeRaw: (text: string) => number[],
  prompt: string,
): Int32Array {
  const ids = new Int32Array(77);
  const clean = prompt
    .split(HUMAN_FREE_GUARD).join(", ")
    .split(STYLE_ANCHOR).join(", ")
    .split(QUALITY_ANCHOR).join(", ")
    .replace(/,(\s*,)+/g, ",")
    .replace(/^,\s*|,\s*$/g, "")
    .trim();
  const tailText = clean
    ? `, ${STYLE_ANCHOR}, ${QUALITY_ANCHOR}, ${HUMAN_FREE_GUARD}`
    : `${STYLE_ANCHOR}, ${QUALITY_ANCHOR}, ${HUMAN_FREE_GUARD}`;
  const suffix = encodeRaw(tailText).slice(0, 75);
  const budget = Math.max(0, 75 - suffix.length);
  const content = clean ? encodeRaw(clean).slice(0, budget) : [];
  let offset = 0;
  ids[offset++] = 49406;
  ids.set(content, offset);
  offset += content.length;
  ids.set(suffix, offset);
  offset += suffix.length;
  ids[offset] = 49407;
  return ids;
}

/** Append a suggestion chip without creating duplicates. */
export function appendPromptToken(current: string, token: string): string {
  const words = current
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const additions = token
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !words.includes(part.toLowerCase()));
  if (!additions.length) return current.trim();
  const trimmed = current.trim().replace(/,\s*$/, "");
  return trimmed ? `${trimmed}, ${additions.join(", ")}` : additions.join(", ");
}
