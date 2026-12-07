import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import PromptSuggestionGuide from "../components/PromptSuggestionGuide.vue";
import {
  HUMAN_FREE_GUARD,
  MAX_DESCRIPTION_CHARS,
  QUALITY_ANCHOR,
  STYLE_ANCHOR,
  appendPromptToken,
  buildClothingTokenIds,
  composeClothingPrompt,
  derivePresetTokens,
  garmentOnlyText,
  limitPromptTokens,
  translateCoordinatePrompt,
} from "../utils/generationPrompt";
import { translateJaToEnPrompt } from "../utils/jaEnPrompt";

describe("clothing generation prompt", () => {
  it("keeps the default wardrobe style and always guards against people and backgrounds", () => {
    const prompt = composeClothingPrompt({
      description: "pastel spring cafe, ribbon-tie blouse, soft cotton",
      name: "春のカフェ",
      paletteColor: "dusty pink",
    });
    expect(prompt.startsWith(STYLE_ANCHOR)).toBe(true);
    expect(prompt).toContain("pastel spring cafe, ribbon-tie blouse, soft cotton");
    expect(prompt).toContain("no humans");
    expect(prompt).toContain("no person");
    expect(prompt).toContain("plain white background");
    expect(prompt).toContain("flat layout");
    expect(prompt).toContain("single garment");
    expect(prompt).toContain(QUALITY_ANCHOR);
    expect(prompt).toContain("dusty pink");
    expect(prompt.endsWith(HUMAN_FREE_GUARD)).toBe(true);
  });

  it("caps free-form descriptions while keeping the fixed quality anchors", () => {
    const long = Array.from({ length: 60 }, (_, i) => `detail${i}`).join(", ");
    const prompt = composeClothingPrompt({ description: long });
    expect(prompt.length).toBeGreaterThan(MAX_DESCRIPTION_CHARS);
    expect(prompt).not.toContain("detail59");
    expect(prompt.startsWith(STYLE_ANCHOR)).toBe(true);
    expect(prompt).toContain(QUALITY_ANCHOR);
    expect(prompt.endsWith(HUMAN_FREE_GUARD)).toBe(true);
  });

  it("derives English theme tokens from a Japanese coordinate name", () => {
    expect(derivePresetTokens("春のカフェ")).toContain("spring");
    expect(derivePresetTokens("春のカフェ")).toContain("cafe");
    expect(derivePresetTokens("夏の海コーデ")).toContain("summer marine");
    expect(derivePresetTokens("モノトーン")).toContain("monochrome palette");
  });

  it("keeps complete tags when trimming a long Ollama translation", () => {
    const limited = limitPromptTokens(
      "spring, cafe, girly, coordinate, ribbon-tie blouse, puff sleeves, soft cotton",
      42,
    );
    expect(limited).toBe("spring, cafe, girly, coordinate");
    expect(limited.length).toBeLessThanOrEqual(42);
    expect(limitPromptTokens("black, pleated skirt", 160)).toBe("black, pleated skirt");
  });

  it("translates a whole Japanese coordinate into English prompt tags", () => {
    expect(translateCoordinatePrompt("春のカフェのガーリーコーデ")).toBe(
      "spring, cafe, girly, coordinate",
    );
    expect(translateCoordinatePrompt("黒のプリーツスカート")).toBe(
      "black, pleated skirt",
    );
    expect(translateCoordinatePrompt("白いパフスリーブのブラウス")).toBe(
      "white, puff sleeves, blouse",
    );
    expect(translateCoordinatePrompt("大きめリボンのシフォンワンピース")).toContain(
      "oversized",
    );
    expect(translateCoordinatePrompt("pastel pink, ribbon tie")).toBe(
      "pastel pink, ribbon tie",
    );
    const unknown = translateJaToEnPrompt("春の謎素材コーデ");
    expect(unknown.text).toContain("spring");
    expect(unknown.untranslated.join("")).toContain("謎素材");
  });

  it("includes coordinate-derived tags in the composed prompt without character cues", () => {
    const prompt = composeClothingPrompt({
      description: "ribbon-tie blouse",
      name: "春のカフェのガーリーコーデ",
    });
    expect(prompt).toContain("spring");
    expect(prompt).toContain("cafe");
    expect(prompt).toContain("girly");
    expect(prompt).not.toContain("coordinate");
    expect(prompt).not.toContain("outfit");
    expect(prompt).toContain("clothing");
    expect(prompt.endsWith(HUMAN_FREE_GUARD)).toBe(true);
  });

  it("removes outfit and character words before they reach CLIP", () => {
    expect(
      garmentOnlyText("girly coordinate, outfit, person, body, mannequin, model"),
    ).toBe("girly clothing, clothing");
    expect(garmentOnlyText("symmetrical sleeves, no mannequin")).toBe(
      "symmetrical sleeves",
    );
    const prompt = composeClothingPrompt({
      description: "coordinate, person, body, hoodie, cotton",
      name: "ガーリーコーデ",
    });
    const positive = prompt.replace(HUMAN_FREE_GUARD, "");
    expect(positive).not.toContain("coordinate");
    expect(positive).not.toContain("person");
    expect(positive).not.toContain("body");
    expect(positive).toContain("clothing");
    expect(positive).toContain("hoodie");
    expect(prompt).toContain("clothing only");
    expect(prompt).toContain("empty clothes");
  });

  it("uses the default wardrobe illustration style for every prompt", () => {
    const prompt = composeClothingPrompt({
      description: "pastel ribbon blouse",
      name: "水彩のワンピース",
    });
    expect(prompt.startsWith(STYLE_ANCHOR)).toBe(true);
    expect(prompt).toContain("empty clothes");
    expect(prompt).toContain("flat 2d clothing item");
    expect(prompt).toContain("cel shading");
    expect(prompt).toContain("clean outline");
    expect(prompt).toContain("flat colors");
    expect(prompt).not.toContain("watercolor");
    expect(prompt).not.toContain("photorealistic");
    expect(prompt).not.toMatch(/\bflat lay\b/);
    expect(prompt).not.toContain("chibi");
    const positive = prompt.replace(HUMAN_FREE_GUARD, "");
    expect(positive).not.toContain("person");
    expect(positive).not.toContain("body");
  });

  it("appends suggestion tokens without duplicates", () => {
    expect(appendPromptToken("puff sleeves", "ribbon tie")).toBe("puff sleeves, ribbon tie");
    expect(appendPromptToken("puff sleeves, ribbon tie", "ribbon tie")).toBe("puff sleeves, ribbon tie");
    expect(
      appendPromptToken(
        "simple illustration, clean lineart",
        "simple illustration, clean lineart, flat colors",
      ),
    ).toBe("simple illustration, clean lineart, flat colors");
  });

  it("renders Japanese suggestion chips that emit their English token", async () => {
    const wrapper = mount(PromptSuggestionGuide);
    const simple = wrapper
      .findAll("button")
      .find((button) => button.text().includes("シンプル"));
    expect(simple).toBeDefined();
    expect(simple!.classes()).toContain("recommended");
    const ribbon = wrapper
      .findAll("button")
      .find((button) => button.text().includes("リボン"));
    expect(ribbon).toBeDefined();
    await ribbon!.trigger("click");
    expect(wrapper.emitted("pick")?.[0]).toEqual(["ribbon tie"]);
    wrapper.unmount();
  });

  it("translates Japanese segments inside description and adds category framing", () => {
    const shoesPrompt = composeClothingPrompt({
      description: "いちご, リボン, A-line silhouette",
      name: "春のガーリーコーデ",
      category: "shoes",
    });
    expect(shoesPrompt).toContain("A-line silhouette");
    expect(shoesPrompt).toContain("ribbon");
    expect(shoesPrompt).not.toMatch(/[\u3040-\u30ff\u3400-\u9fff]/);
    expect(shoesPrompt).toContain("matching pair of shoes");
    expect(shoesPrompt.endsWith(HUMAN_FREE_GUARD)).toBe(true);
  });

  it("packs CLIP token IDs with exactly one BOS and one EOS while preserving anchors", () => {
    const vocab = new Map<string, number>();
    let nextId = 100;
    const encodeRaw = (text: string) =>
      text
        .split(/(\s+|,)/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((word) => {
          if (!vocab.has(word)) vocab.set(word, nextId++);
          return vocab.get(word)!;
        });

    const longPrompt = composeClothingPrompt({
      description: Array.from({ length: 40 }, (_, i) => `frill${i}`).join(", "),
    });
    const ids = buildClothingTokenIds(encodeRaw, longPrompt);
    expect(ids).toHaveLength(77);
    expect(ids[0]).toBe(49406);
    expect([...ids].filter((id) => id === 49406)).toHaveLength(1);
    expect([...ids].filter((id) => id === 49407)).toHaveLength(1);

    const styleIds = encodeRaw(STYLE_ANCHOR);
    const anchorIds = encodeRaw(QUALITY_ANCHOR);
    const guardIds = encodeRaw(HUMAN_FREE_GUARD);
    const eosIndex = ids.indexOf(49407);
    expect(eosIndex).toBeGreaterThan(styleIds.length + anchorIds.length + guardIds.length);
    expect([...ids]).toEqual(expect.arrayContaining(styleIds));
    expect([...ids]).toEqual(expect.arrayContaining(anchorIds));
    const tailSlice = [...ids.slice(eosIndex - guardIds.length, eosIndex)];
    expect(tailSlice).toEqual(guardIds);
  });
});
