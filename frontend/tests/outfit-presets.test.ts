import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { flushPromises, mount } from "@vue/test-utils";
import catalogJSON from "../data/wardrobe.json";
import {
  OUTFIT_PRESETS,
  OUTFIT_PROMPT_RECIPES,
  outfitPresetSelections,
  resolveOutfitPreset,
} from "../data/outfitPresets";
import { useWardrobe } from "../composables/useWardrobe";
import OutfitPresetStrip from "../components/OutfitPresetStrip.vue";
import PromptRecipePicker from "../components/PromptRecipePicker.vue";
import type { Catalog, Category } from "../types/wardrobe";

const catalog = catalogJSON as Catalog;
const outfit = (id: string) => OUTFIT_PRESETS.find((preset) => preset.id === id)!;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  setActivePinia(createPinia());
  vi.stubGlobal("$fetch", vi.fn().mockRejectedValue(new Error("offline")));
});

afterEach(() => {
  useWardrobe().$dispose();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("cute outfit presets", () => {
  it("reference existing garments, unique categories and known palettes", () => {
    expect(OUTFIT_PRESETS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(OUTFIT_PRESETS.map((preset) => preset.id)).size).toBe(
      OUTFIT_PRESETS.length,
    );
    expect(new Set(OUTFIT_PRESETS.map((preset) => preset.name)).size).toBe(
      OUTFIT_PRESETS.length,
    );
    for (const preset of OUTFIT_PRESETS) {
      const resolved = resolveOutfitPreset(preset, catalog);
      expect(resolved.missingIds, preset.id).toEqual([]);
      expect(resolved.items.length, preset.id).toBeGreaterThanOrEqual(8);
      expect(resolved.palette, preset.id).toHaveLength(5);
      const categories = resolved.items.map((item) => item.category);
      expect(new Set(categories).size, `${preset.id} duplicate category`).toBe(
        categories.length,
      );
      expect(preset.notes.trim().length, preset.id).toBeGreaterThan(0);
      expect(preset.promptTokens.split(",").length, preset.id).toBeGreaterThanOrEqual(5);
      expect(preset.themeTokens, preset.id).toContain("clothing");
      expect(preset.promptTokens, preset.id).not.toMatch(/[\u3040-\u30ff\u3400-\u9fff]/);
      expect(preset.promptTokens, preset.id).not.toMatch(
        /\b(skirts?|blouses?|coats?|jackets?|pants?|shorts?|shoes?|boots?|bags?|shirts?|capes?|cardigans?|tights|socks?|camisoles?|tees?)\b/i,
      );
    }
  });

  it("exposes one prompt recipe per outfit with a shorter description set", () => {
    expect(OUTFIT_PROMPT_RECIPES).toHaveLength(OUTFIT_PRESETS.length);
    for (const recipe of OUTFIT_PROMPT_RECIPES) {
      expect(recipe.label.length).toBeGreaterThan(0);
      expect(recipe.preview.length).toBeGreaterThan(0);
      expect(recipe.tokens.length).toBeLessThan(recipe.themeTokens.length);
    }
  });

  it("applies a preset, keeps locked categories and regenerates the prompt", async () => {
    const store = useWardrobe();
    await store.initialize();
    store.toggleLock("tops");
    const lockedTop = store.selections.tops;
    const preset = outfit("strawberry-milk");

    const result = await store.applyOutfitPreset(preset);

    expect(result.applied).toBeGreaterThan(0);
    expect(store.title).toBe(preset.name);
    expect(store.notes).toBe(preset.notes);
    expect(store.idea).toBe(preset.description);
    expect(store.style).toBe(preset.style);
    expect(store.paletteId).toBe(preset.paletteId);
    expect(store.selections.tops).toBe(lockedTop);
    expect(store.selections.bottoms).toBe("tiered-skirt");
    expect(store.selections.head).toBe("ribbon-clip");
    expect(store.result).not.toBeNull();
    expect(store.resultIsStale).toBe(false);
    expect(store.toast).toContain("ロック中のトップス");
  });

  it("drops selections that are not part of the preset", async () => {
    const store = useWardrobe();
    await store.initialize();
    store.choose(catalog.items.find((item) => item.id === "trench")!);
    expect(store.selections.outer).toBe("trench");

    await store.applyOutfitPreset(outfit("sailor-summer"));

    const preset = outfit("sailor-summer");
    const expected = new Set(preset.itemIds);
    expect(store.selections.outer).toBeUndefined();
    for (const id of Object.values(store.selections)) {
      expect(expected.has(id!)).toBe(true);
    }
  });

  it("skips locked categories in the pure resolver", () => {
    const preset = outfit("spring-cafe");
    const locked: Category[] = ["tops"];
    const { selections, skipped } = outfitPresetSelections(
      preset,
      catalog,
      locked,
    );
    expect(selections.tops).toBeUndefined();
    expect(selections.bottoms).toBe("long-skirt");
    expect(skipped).toEqual(["tops"]);
  });
});

describe("prompt recipe picker", () => {
  it("renders one chip per outfit and emits the full description token set", async () => {
    useWardrobe().seedDefaults();
    const wrapper = mount(PromptRecipePicker);
    const cards = wrapper.findAll(".prompt-recipe-grid button");
    expect(cards).toHaveLength(OUTFIT_PROMPT_RECIPES.length);
    await cards[0]!.trigger("click");
    expect(wrapper.emitted("pick")?.[0]).toEqual([
      OUTFIT_PROMPT_RECIPES[0]!.tokens,
    ]);
    wrapper.unmount();
  });

  it("emits coordinate-oriented theme tokens in theme mode", async () => {
    useWardrobe().seedDefaults();
    const wrapper = mount(PromptRecipePicker, { props: { mode: "theme" } });
    await wrapper.find(".prompt-recipe-grid button").trigger("click");
    expect(wrapper.emitted("pick")?.[0]).toEqual([
      OUTFIT_PROMPT_RECIPES[0]!.themeTokens,
    ]);
    wrapper.unmount();
  });
});

describe("outfit preset strip", () => {
  it("shows every cute coordinate and applies one on click", async () => {
    const store = useWardrobe();
    store.seedDefaults();
    const wrapper = mount(OutfitPresetStrip);
    const cards = wrapper.findAll(".preset-card");
    expect(cards).toHaveLength(OUTFIT_PRESETS.length);

    await wrapper.find('[data-preset-id="campus-blazer"]').trigger("click");
    await flushPromises();

    expect(store.title).toBe(outfit("campus-blazer").name);
    expect(store.selections.outer).toBe("mens-blazer");
    expect(
      wrapper.find('[data-preset-id="campus-blazer"]').classes(),
    ).toContain("active");
    wrapper.unmount();
  });
});

