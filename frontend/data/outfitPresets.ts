import type { Catalog, Category, Garment, PresetAudience } from "~/types/wardrobe";

/**
 * Ready-made "cute" coordinates.
 *
 * The presets double as prompt recipes for the on-device clothing generator:
 * `promptTokens` describes colors, materials and details without naming a
 * garment type, so the tokens stay valid for whichever base garment the user
 * picked. `themeTokens` adds the coordinate word used by batch generation.
 */
export interface OutfitPreset {
  id: string;
  name: string;
  /** Short Japanese caption shown on the preset card. */
  tagline: string;
  /** One-sentence mood used as the idea text for Ollama recommendations. */
  description: string;
  audience: PresetAudience;
  style: string;
  paletteId: string;
  itemIds: string[];
  /** Japanese drawing memo so the generated brief stays readable. */
  notes: string;
  /** Comma-separated English tags for the single-garment prompt. */
  promptTokens: string;
  /** Comma-separated English tags for the one-coordinate batch theme. */
  themeTokens: string;
  /** Short English tag summary shown on the prompt recipe chip. */
  promptPreview: string;
}

export interface OutfitPromptRecipe {
  id: string;
  label: string;
  preview: string;
  paletteId: string;
  tokens: string;
  themeTokens: string;
}

export interface ResolvedOutfitPreset {
  preset: OutfitPreset;
  items: Garment[];
  missingIds: string[];
  palette: string[];
}

export const OUTFIT_PRESETS: OutfitPreset[] = [
  {
    id: "strawberry-milk",
    name: "いちごミルク",
    tagline: "甘すぎないピンクの王道ガーリー",
    description: "リボンブラウスとティアードスカートを淡いピンクでまとめた、春の定番コーデ。",
    audience: "womens",
    style: "girly",
    paletteId: "petal",
    itemIds: [
      "cotton-camisole",
      "white-tights",
      "ribbon-blouse",
      "tiered-skirt",
      "knee-socks",
      "mary-janes",
      "ribbon-clip",
      "frill-tote",
      "pearl-necklace",
    ],
    notes: "リボンは少し大きめに、袖はふんわりと。スカートは腰から柔らかく広がるティアード。小物はパールで統一。",
    promptTokens: "pastel pink, strawberry milk palette, sweet girly, ribbon, frills, soft cotton",
    themeTokens: "pastel pink, strawberry milk palette, sweet girly, ribbon, frills, soft cotton, clothing",
    promptPreview: "pastel pink · ribbon · frills",
  },
  {
    id: "spring-cafe",
    name: "春のカフェ",
    tagline: "レースとアイボリーのやさしいクラシック",
    description: "レースカラーのブラウスにアイボリーのロングスカートを合わせた、春のカフェコーデ。",
    audience: "womens",
    style: "classic",
    paletteId: "sage",
    itemIds: [
      "cotton-camisole",
      "ankle-socks",
      "lace-blouse",
      "long-skirt",
      "loafers",
      "beret",
      "basket-bag",
      "pearl-necklace",
    ],
    notes: "レースカラーを主役に、アイボリーとセージで春らしく。スカートは足首まで落ちるAライン。",
    promptTokens: "spring cafe, ivory, sage green, lace trim, A-line silhouette, maxi length, soft linen",
    themeTokens: "spring cafe, ivory, sage green, lace trim, A-line silhouette, maxi length, soft linen, clothing",
    promptPreview: "spring cafe · lace · sage",
  },
  {
    id: "rainy-library",
    name: "雨の日の図書館",
    tagline: "トレンチとバーガンディのシックな秋",
    description: "ベルト付きトレンチに黒タイツとプリーツスカートを合わせた、雨の日の図書館コーデ。",
    audience: "womens",
    style: "classic",
    paletteId: "classic",
    itemIds: [
      "cotton-camisole",
      "black-tights",
      "rib-knit",
      "trench",
      "pleated-skirt",
      "ankle-boots",
      "round-glasses",
      "crossbody",
      "pearl-necklace",
    ],
    notes: "トレンチのベルトは軽く結ぶ。プリーツは落ち着いた丈で、黒タイツとショートブーツを合わせる。",
    promptTokens: "rainy day, burgundy, taupe, navy, double-breasted, belted waist, knife pleats, wool texture",
    themeTokens: "rainy day, burgundy, taupe, navy, double-breasted, belted waist, knife pleats, wool texture, clothing",
    promptPreview: "rainy day · trench · burgundy",
  },
  {
    id: "sailor-summer",
    name: "セーラー夏休み",
    tagline: "空色とミントのマリンガーリー",
    description: "セーラーカラーにハイウエストショートパンツを合わせた、夏の海辺コーデ。",
    audience: "womens",
    style: "girly",
    paletteId: "sky",
    itemIds: [
      "cotton-camisole",
      "sailor-top",
      "tailored-shorts",
      "crew-socks",
      "sneakers",
      "bucket-hat",
      "canvas-tote",
      "ribbon-choker",
    ],
    notes: "セーラーカラーは白、ショートパンツはハイウエスト。日差しに映える空色とミントで軽やかに。",
    promptTokens: "summer marine, sky blue, pale yellow, mint green, navy trim, white piping, high waist fit, crisp cotton",
    themeTokens: "summer marine, sky blue, pale yellow, mint green, navy trim, white piping, high waist fit, crisp cotton, clothing",
    promptPreview: "marine · sky blue · sailor",
  },
  {
    id: "lounge-cafe",
    name: "おうちカフェ",
    tagline: "ゆるニットとショートパンツのくつろぎ",
    description: "クロップドニットにドルフィンパンツを合わせた、おうちカフェのゆるカワコーデ。",
    audience: "womens",
    style: "casual",
    paletteId: "petal",
    itemIds: [
      "cotton-camisole",
      "crop-knit",
      "dolphin-shorts",
      "ankle-socks",
      "sandals",
      "flower-clip",
      "drawstring",
      "flower-earrings",
    ],
    notes: "クロップド丈のニットは肩を落としてゆるく。足元はサンダルで軽やかに、花モチーフで甘さを足す。",
    promptTokens: "loungewear, relaxed fit, soft knit, flower motif, pastel colors, light cotton",
    themeTokens: "loungewear, relaxed fit, soft knit, flower motif, pastel colors, light cotton, clothing",
    promptPreview: "loungewear · soft knit · pastel",
  },
  {
    id: "midnight-mono",
    name: "真夜中のモノトーン",
    tagline: "ダークガーリーな夜の装い",
    description: "レースブラウスと黒のロングスカートにパイピングジャケットを羽織った、夜のモノトーンコーデ。",
    audience: "womens",
    style: "classic",
    paletteId: "mono",
    itemIds: [
      "cotton-camisole",
      "black-tights",
      "lace-blouse",
      "piped-cardigan",
      "long-skirt",
      "ankle-boots",
      "handbag",
      "ribbon-choker",
    ],
    notes: "レースブラウスに黒のロングスカート。パイピングのラインを効かせ、小物はシルバーで統一。",
    promptTokens: "midnight, dark girly, charcoal, muted violet, lace texture, long length, silver accents",
    themeTokens: "midnight, dark girly, charcoal, muted violet, lace texture, long length, silver accents, clothing",
    promptPreview: "midnight · charcoal · lace",
  },
  {
    id: "sweet-street",
    name: "甘辛ストリート",
    tagline: "オーバーサイズTにカーゴパンツ",
    description: "オーバーサイズTシャツにカーゴパンツ、配色パーカーを合わせた甘辛ストリートコーデ。",
    audience: "womens",
    style: "street",
    paletteId: "mono",
    itemIds: [
      "cotton-tank",
      "graphic-tee",
      "zip-hoodie",
      "cargo-pants",
      "crew-socks",
      "sneakers",
      "backpack",
      "headphones",
      "hoop-earrings",
    ],
    notes: "Tシャツはオーバーサイズ、カーゴは足首でたるませる。配色はモノトーンで辛口にまとめる。",
    promptTokens: "street style, monochrome, oversized fit, graphic print, utility pockets, color-block panels, sporty",
    themeTokens: "street style, monochrome, oversized fit, graphic print, utility pockets, color-block panels, sporty, clothing",
    promptPreview: "street · oversized · monochrome",
  },
  {
    id: "fairy-forest",
    name: "おとぎの森",
    tagline: "マントと花モチーフのファンタジー",
    description: "スタンドカラーのマントにティアードスカートを合わせた、森のファンタジーコーデ。",
    audience: "womens",
    style: "fantasy",
    paletteId: "sage",
    itemIds: [
      "cotton-camisole",
      "white-tights",
      "lace-blouse",
      "long-cape",
      "tiered-skirt",
      "long-boots",
      "flower-clip",
      "drawstring",
      "flower-earrings",
    ],
    notes: "マントは立ち襟を立てて。スカートは花びらのようなティアード、足元はロングブーツで物語らしく。",
    promptTokens: "fairy tale, fantasy, sage green, botanical, stand collar, flowing drape, tiered layers, flower motif",
    themeTokens: "fairy tale, fantasy, sage green, botanical, stand collar, flowing drape, tiered layers, flower motif, clothing",
    promptPreview: "fantasy · cape · botanical",
  },
  {
    id: "flower-picnic",
    name: "花摘みピクニック",
    tagline: "パステルと花柄の休日",
    description: "短めニットと風になびくロングスカートを合わせた、花摘みピクニックの休日コーデ。",
    audience: "womens",
    style: "girly",
    paletteId: "petal",
    itemIds: [
      "cotton-camisole",
      "crop-knit",
      "long-skirt",
      "ankle-socks",
      "sandals",
      "beret",
      "basket-bag",
      "flower-earrings",
    ],
    notes: "花摘みに合う、風になびくロングスカート。ニットは短めにしてウエストを高く見せる。",
    promptTokens: "spring picnic, pastel colors, floral print, soft knit, flowing hem, woven texture",
    themeTokens: "spring picnic, pastel colors, floral print, soft knit, flowing hem, woven texture, clothing",
    promptPreview: "picnic · floral · pastel",
  },
  {
    id: "campus-blazer",
    name: "放課後ブレザー",
    tagline: "少年のクラシックなキャンパスコーデ",
    description: "オックスフォードシャツにブレザーとスラックスを合わせた、放課後のキャンパスコーデ。",
    audience: "mens",
    style: "classic",
    paletteId: "classic",
    itemIds: [
      "cotton-tank",
      "mens-shirt",
      "mens-blazer",
      "straight-slacks",
      "ankle-socks",
      "loafers",
      "round-glasses",
      "crossbody",
      "pendant",
    ],
    notes: "シャツの襟をすっきり合わせ、ブレザーは第一ボタンだけ留める。スラックスはセンタープレスを強調。",
    promptTokens: "classic campus, navy, burgundy, oxford cotton, tailored structure, center crease, wool texture",
    themeTokens: "classic campus, navy, burgundy, oxford cotton, tailored structure, center crease, wool texture, clothing",
    promptPreview: "campus · blazer · navy",
  },
];

export const OUTFIT_PROMPT_RECIPES: OutfitPromptRecipe[] = OUTFIT_PRESETS.map(
  (preset) => ({
    id: preset.id,
    label: preset.name,
    preview: preset.promptPreview,
    paletteId: preset.paletteId,
    tokens: preset.promptTokens,
    themeTokens: preset.themeTokens,
  }),
);

/** Resolve a preset against the catalog without throwing on stale IDs. */
export function resolveOutfitPreset(
  preset: OutfitPreset,
  catalog: Catalog,
): ResolvedOutfitPreset {
  const items = preset.itemIds.flatMap((id) => {
    const item = catalog.items.find((candidate) => candidate.id === id);
    return item ? [item] : [];
  });
  const missingIds = preset.itemIds.filter(
    (id) => !catalog.items.some((candidate) => candidate.id === id),
  );
  const palette =
    catalog.palettes.find((candidate) => candidate.id === preset.paletteId)
      ?.colors || [];
  return { preset, items, missingIds, palette };
}

/**
 * Turn preset item IDs into category selections. Locked categories are
 * skipped so a preset never overwrites a garment the user pinned.
 */
export function outfitPresetSelections(
  preset: OutfitPreset,
  catalog: Catalog,
  locked: Category[] = [],
): { selections: Partial<Record<Category, string>>; skipped: Category[] } {
  const lockedSet = new Set(locked);
  const selections: Partial<Record<Category, string>> = {};
  const skipped: Category[] = [];
  for (const id of preset.itemIds) {
    const item = catalog.items.find((candidate) => candidate.id === id);
    if (!item) continue;
    if (lockedSet.has(item.category)) {
      if (!skipped.includes(item.category)) skipped.push(item.category);
      continue;
    }
    selections[item.category] = item.id;
  }
  return { selections, skipped };
}
