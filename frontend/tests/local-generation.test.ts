import "fake-indexeddb/auto";
import { Blob as NodeBlob } from "node:buffer";
import { describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { nextTick } from "vue";
import LocalGenerationDialog from "../components/LocalGenerationDialog.vue";
import MannequinPreview from "../components/MannequinPreview.vue";
import { useWardrobe } from "../composables/useWardrobe";
import { useDeviceGeneration } from "../composables/useDeviceGeneration";
import { latentNoise, eulerStep, decodePixels, removeWhiteBackdrop, diffusionSigmas, textToImageSchedule, DEFAULT_TEXT_STEPS, SIGMA, VAE_SCALE } from "../utils/diffusion";
import { writeLocalGarment, readLocalGarments, deleteLocalGarment } from "../utils/localWardrobe";
import { localPrompt } from "../utils/localPrompt";
import { STYLE_ANCHOR } from "../utils/generationPrompt";
import catalogJSON from "../data/wardrobe.json";
import type { Catalog, Garment } from "../types/wardrobe";
const catalog = catalogJSON as Catalog;
describe("on-device diffusion processing", () => {
  it("reproduces noise by seed and applies SD-Turbo's single Euler step", () => {
    const a = latentNoise(42);
    expect(a).toEqual(latentNoise(42));
    expect(a).not.toEqual(latentNoise(43));
    expect(a.every(Number.isFinite)).toBe(true);
    const noise = Float32Array.from([1, 2, -3]);
    const prediction = Float32Array.from([0.1, 0, -0.5]);
    const output = eulerStep(noise, prediction);
    expect(output[0]).toBeCloseTo((1 - SIGMA * prediction[0]!) / VAE_SCALE, 5);
    expect(output[1]).toBeCloseTo(2 / VAE_SCALE, 5);
    expect(() => eulerStep(noise, new Float32Array(1))).toThrow();
  });
  it("decodes planar RGB output and clamps values", () => {
    expect([...decodePixels(Float32Array.from([-2, 2, 0]), 1, 1)]).toEqual([0, 255, 128, 255]);
  });
  it("builds a multi-step schedule that matches the original one-step pipeline", () => {
    expect(diffusionSigmas()).toHaveLength(1000);
    expect(DEFAULT_TEXT_STEPS).toBe(2);
    const one = textToImageSchedule(1);
    expect(one).toHaveLength(1);
    expect(one[0]!.time).toBe(999);
    expect(one[0]!.sigma).toBeCloseTo(SIGMA, 3);
    expect(one[0]!.next).toBe(0);
    const two = textToImageSchedule(2);
    expect(two.map((step) => step.time)).toEqual([999, 499]);
    expect(two[0]!.sigma).toBeGreaterThan(two[1]!.sigma);
    expect(two[1]!.next).toBe(0);
    const four = textToImageSchedule(4);
    expect(four.map((step) => step.time)).toEqual([999, 749, 499, 249]);
    expect(() => textToImageSchedule(0)).toThrow();
    expect(() => textToImageSchedule(5)).toThrow();
  });
  it("removes the near-white antialiased edge without touching the source", () => {
    const width = 5, height = 5;
    const input = new Uint8ClampedArray(width * height * 4).fill(255);
    const set = (x: number, y: number, r: number, g: number, b: number) => {
      const i = (y * width + x) * 4;
      input[i] = r; input[i + 1] = g; input[i + 2] = b; input[i + 3] = 255;
    };
    for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) set(x, y, 60, 60, 70);
    set(1, 1, 230, 230, 230);
    const { pixels, crop } = removeWhiteBackdrop(input, width, height);
    const edgeAlpha = pixels[(1 * width + 1) * 4 + 3]!;
    expect(edgeAlpha).toBe(0);
    expect(pixels[(2 * width + 2) * 4 + 3]).toBe(255);
    expect(input[(1 * width + 1) * 4 + 3]).toBe(255);
    expect(crop).toEqual({ x: 1, y: 1, width: 3, height: 3 });
  });
  it("removes off-white paper backgrounds and isolated corner specks on 64x64+ outputs", () => {
    const width = 64, height = 64;
    const input = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      input[i * 4] = 230;
      input[i * 4 + 1] = 228;
      input[i * 4 + 2] = 224;
      input[i * 4 + 3] = 255;
    }
    // Draw a 20x20 pink garment block in the center (400 pixels > 200).
    for (let y = 22; y < 42; y++) {
      for (let x = 22; x < 42; x++) {
        const p = (y * width + x) * 4;
        input[p] = 235; input[p + 1] = 165; input[p + 2] = 185; input[p + 3] = 255;
      }
    }
    // Add a 2-pixel stray dark corner speck at (2, 61)-(3, 61).
    for (const sx of [2, 3]) {
      const sp = (61 * width + sx) * 4;
      input[sp] = 90; input[sp + 1] = 90; input[sp + 2] = 95; input[sp + 3] = 255;
    }
    const { pixels, crop } = removeWhiteBackdrop(input, width, height);
    expect(pixels[3]).toBe(0);
    expect(pixels[(61 * width + 2) * 4 + 3]).toBe(0);
    expect(crop).toEqual({ x: 22, y: 22, width: 20, height: 20 });
  });
  it("removes a light gray studio gradient and its soft shadow", () => {
    const width = 64, height = 64;
    const input = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      const shade = Math.round(242 - (y / (height - 1)) * 32);
      for (let x = 0; x < width; x++) {
        const p = (y * width + x) * 4;
        input[p] = Math.min(255, shade + 2);
        input[p + 1] = shade;
        input[p + 2] = shade;
        input[p + 3] = 255;
      }
    }
    const paint = (x: number, y: number, r: number, g: number, b: number) => {
      const p = (y * width + x) * 4;
      input[p] = r; input[p + 1] = g; input[p + 2] = b; input[p + 3] = 255;
    };
    // Soft shadow below the garment, still connected to the border.
    for (let y = 42; y < 48; y++) for (let x = 20; x < 44; x++) paint(x, y, 190, 190, 192);
    // Pink garment with a dark outline.
    for (let y = 24; y < 42; y++) for (let x = 22; x < 42; x++) paint(x, y, 235, 165, 185);
    for (let y = 24; y < 42; y++) { paint(22, y, 80, 70, 90); paint(41, y, 80, 70, 90); }
    for (let x = 22; x < 42; x++) { paint(x, 24, 80, 70, 90); paint(x, 41, 80, 70, 90); }

    const { pixels, crop } = removeWhiteBackdrop(input, width, height);
    expect(pixels[3]).toBe(0);
    expect(pixels[(44 * width + 32) * 4 + 3]).toBe(0);
    expect(pixels[(33 * width + 32) * 4 + 3]).toBe(255);
    expect(crop).toEqual({ x: 22, y: 24, width: 20, height: 18 });
  });

  it("keeps a gray garment opaque while removing its gray background", () => {
    const width = 64, height = 64;
    const input = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      input[i * 4] = 226; input[i * 4 + 1] = 226; input[i * 4 + 2] = 228; input[i * 4 + 3] = 255;
    }
    const paint = (x: number, y: number, r: number, g: number, b: number) => {
      const p = (y * width + x) * 4;
      input[p] = r; input[p + 1] = g; input[p + 2] = b; input[p + 3] = 255;
    };
    for (let y = 22; y < 44; y++) for (let x = 22; x < 42; x++) paint(x, y, 184, 184, 188);
    for (let y = 22; y < 44; y++) { paint(22, y, 70, 70, 78); paint(41, y, 70, 70, 78); }
    for (let x = 22; x < 42; x++) { paint(x, 22, 70, 70, 78); paint(x, 43, 70, 70, 78); }

    const { pixels, crop } = removeWhiteBackdrop(input, width, height);
    expect(pixels[3]).toBe(0);
    expect(pixels[(33 * width + 32) * 4 + 3]).toBe(255);
    expect(pixels[(33 * width + 32) * 4]).toBe(184);
    expect(crop).toEqual({ x: 22, y: 22, width: 20, height: 22 });
  });

  it("removes the border background while preserving enclosed white fabric", () => {
    const width = 7, height = 7;
    const input = new Uint8ClampedArray(width * height * 4).fill(255);
    for (let y = 1; y <= 5; y++) for (let x = 1; x <= 5; x++) {
      if (x === 1 || x === 5 || y === 1 || y === 5) {
        const i = (y * width + x) * 4; input[i] = 60; input[i + 1] = 60; input[i + 2] = 70;
      }
    }
    const { pixels, crop } = removeWhiteBackdrop(input, width, height);
    expect(pixels[3]).toBe(0);
    expect(pixels[(3 * width + 3) * 4 + 3]).toBe(255);
    expect(crop).toEqual({ x: 1, y: 1, width: 5, height: 5 });
    expect(input[3]).toBe(255);
    expect(() => removeWhiteBackdrop(new Uint8ClampedArray(16).fill(255), 2, 2)).toThrow("輪郭");
  });
  it("persists PNG blobs and metadata without persisting expired object URLs", async () => {
    const item: Garment = { ...catalog.items[0]!, id: "local-test", source: "local-diffusion", baseId: catalog.items[0]!.id, imageUrl: "blob:temporary", seed: 42 };
    const image = new NodeBlob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }) as Blob;
    await writeLocalGarment({ item, image });
    const saved = (await readLocalGarments()).find((r) => r.item.id === item.id)!;
    expect(saved.item.seed).toBe(42);
    expect(saved.item.imageUrl).toBeUndefined();
    expect(saved.image.size).toBe(image.size);
    expect(saved.image.type).toBe("image/png");
    await deleteLocalGarment(item.id);
    expect((await readLocalGarments()).some((r) => r.item.id === item.id)).toBe(false);
  });
  it("composes custom clothing prompts and source links without a server", () => {
    const item = { ...catalog.items[0]!, id: "local-generated", name: "生成したブラウス", name_en: "pink blouse with star buttons" };
    const result = localPrompt([item], catalog.palettes.find(p => p.id === "petal")!.colors, "星のコーデ", "袖は短く", "girly", catalog);
    expect(result.brief_ja).toContain("生成したブラウス");
    expect(result.brief_ja).toContain("袖は短く");
    expect(result.positive).toContain("star buttons");
    expect(result.positive).toContain("dusty pink");
    expect(result.references[0]!.item_id).toBe("local-generated");
    expect(result.references[0]!.danbooru).toContain("rating%3Ag");
  });
  it("switches between standard and high GPU modes and persists the choice", () => {
    setActivePinia(createPinia());
    localStorage.clear();
    const device = useDeviceGeneration();
    expect(device.qualityMode).toBe("high");
    expect(device.lowMemory).toBe(false);

    device.setQualityMode("standard");
    expect(device.qualityMode).toBe("standard");
    expect(device.lowMemory).toBe(true);
    expect(localStorage.getItem("fashfolio-diffusion-quality-mode")).toBe("standard");

    device.setQualityMode("high");
    expect(device.qualityMode).toBe("high");
    expect(device.lowMemory).toBe(false);
    expect(localStorage.getItem("fashfolio-diffusion-quality-mode")).toBe("high");
    device.$dispose();
  });

  it("renders the two GPU modes and switches from the dialog", async () => {
    setActivePinia(createPinia());
    const wardrobe = useWardrobe();
    wardrobe.catalog = JSON.parse(JSON.stringify(catalog)) as Catalog;
    wardrobe.activeCategory = "tops";
    wardrobe.selections = { tops: "ribbon-blouse" };
    const device = useDeviceGeneration();
    device.supported = true;
    vi.spyOn(device, "detect").mockResolvedValue(undefined);

    const wrapper = mount(LocalGenerationDialog, { props: { open: true } });
    await nextTick();
    const modes = wrapper.findAll(".generation-quality-mode");
    expect(modes).toHaveLength(2);
    expect(modes[1]!.classes()).toContain("active");

    await modes[0]!.trigger("click");
    expect(device.qualityMode).toBe("standard");
    expect(modes[0]!.classes()).toContain("active");
    expect(wrapper.text()).toContain("省メモリ・8GB向け");
    const presetShape = wrapper.find<HTMLInputElement>(".generation-preset-shape input");
    expect(presetShape.exists()).toBe(true);
    expect(presetShape.element.checked).toBe(true);

    wrapper.unmount();
    device.$dispose();
  });

  it("passes the preset shape to the worker as an img2img reference", () => {
    setActivePinia(createPinia());
    const posted: Array<Record<string, unknown>> = [];
    class MockWorker {
      onmessage: ((event: { data: Record<string, unknown> }) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      postMessage(message: Record<string, unknown>) { posted.push(message); }
      terminate() {}
    }
    vi.stubGlobal("Worker", MockWorker);
    const device = useDeviceGeneration();
    device.supported = true;
    const reference = new NodeBlob(["reference"], { type: "image/png" }) as unknown as Blob;
    device.generate("clothing prompt", 7, true, { base: catalog.items[0]!, prompt: "clothing prompt", name: "テスト", colors: [] }, 2, reference);
    expect(posted[0]?.type).toBe("generate");
    expect(posted[0]?.reference).toBe(reference);
    device.$dispose();
    vi.unstubAllGlobals();
  });

  it("initializes base garment, name and description and keeps inputs editable even when opened during background preparation", async () => {
    setActivePinia(createPinia());
    const wardrobe = useWardrobe();
    wardrobe.catalog = JSON.parse(JSON.stringify(catalog)) as Catalog;
    wardrobe.activeCategory = "tops";
    wardrobe.selections.tops = "ribbon-blouse";
    const device = useDeviceGeneration();
    device.supported = true;
    device.busy = true;
    device.phase = "prepare";
    device.message = "モデルを準備中";
    vi.spyOn(device, "detect").mockResolvedValue(undefined);
    const wrapper = mount(LocalGenerationDialog, { props: { open: false } });
    await wrapper.setProps({ open: true });
    await nextTick();
    expect(device.dialogOpen).toBe(true);
    const baseTrigger = wrapper.find<HTMLButtonElement>("#generation-base");
    const nameInput = wrapper.find<HTMLInputElement>("#generation-name");
    const descInput = wrapper.find<HTMLTextAreaElement>("#generation-description");
    expect(baseTrigger.attributes("data-base-id")).toBe("ribbon-blouse");
    expect(baseTrigger.text()).toContain("リボンタイブラウス");
    expect(baseTrigger.element.disabled).toBe(false);
    expect(nameInput.element.value).toBe("オリジナルリボンタイブラウス");
    expect(nameInput.element.disabled).toBe(false);
    expect(descInput.element.value).toContain("ribbon-tie blouse");
    expect(descInput.element.disabled).toBe(false);

    await baseTrigger.trigger("click");
    await nextTick();
    const bottomsTab = wrapper.findAll(".base-picker-categories button").find((btn) => btn.text().includes("ボトムス"));
    expect(bottomsTab).toBeDefined();
    await bottomsTab!.trigger("click");
    await nextTick();
    const skirtCard = wrapper.find('[data-picker-item="pleated-skirt"]');
    expect(skirtCard.exists()).toBe(true);
    await skirtCard.trigger("click");
    await nextTick();
    expect(baseTrigger.attributes("data-base-id")).toBe("pleated-skirt");
    expect(nameInput.element.value).toContain("プリーツ");
    expect(descInput.element.value).toContain("pleated");
    wrapper.unmount();
  });

  it("supports batch coordinate slot configuration, theme editing, and per-slot base picking", async () => {
    setActivePinia(createPinia());
    const wardrobe = useWardrobe();
    wardrobe.catalog = JSON.parse(JSON.stringify(catalog)) as Catalog;
    wardrobe.style = "girly";
    wardrobe.selections = { tops: "ribbon-blouse", bottoms: "pleated-skirt", shoes: "mary-janes", head: "ribbon-clip" };
    const device = useDeviceGeneration();
    device.supported = true;

    const wrapper = mount(LocalGenerationDialog, { props: { open: true } });
    await nextTick();

    const batchTab = wrapper.findAll('.generation-mode-tabs button').find((btn) => btn.text().includes("1コーデまとめて生成"));
    expect(batchTab).toBeDefined();
    await batchTab!.trigger("click");
    await nextTick();

    const topsRow = wrapper.find('[data-batch-slot="tops"]');
    const bottomsRow = wrapper.find('[data-batch-slot="bottoms"]');
    const outerRow = wrapper.find('[data-batch-slot="outer"]');
    expect(topsRow.find<HTMLInputElement>('input[type="checkbox"]').element.checked).toBe(true);
    expect(bottomsRow.find<HTMLInputElement>('input[type="checkbox"]').element.checked).toBe(true);
    expect(outerRow.find<HTMLInputElement>('input[type="checkbox"]').element.checked).toBe(false);

    // Toggle outer on and swap its base via the scoped base picker dialog.
    await outerRow.find('.batch-slot-base').trigger("click");
    await nextTick();
    const pickerTabs = wrapper.findAll<HTMLButtonElement>(".base-picker-categories button");
    const topsPickerTab = pickerTabs.find((btn) => btn.text().includes("トップス"));
    expect(topsPickerTab?.element.disabled).toBe(true);
    const outerItem = wrapper.find('[data-picker-item]');
    expect(outerItem.exists()).toBe(true);
    await outerItem.trigger("click");
    await nextTick();
    expect(outerRow.find<HTMLInputElement>('input[type="checkbox"]').element.checked).toBe(true);

    // Disable shoes so 4 parts (outer, tops, bottoms, head) remain enabled.
    const shoesCheck = wrapper.find<HTMLInputElement>('[data-batch-slot="shoes"] input[type="checkbox"]');
    await shoesCheck.setValue(false);
    await nextTick();
    expect(wrapper.find(".batch-slots-header small").text()).toContain("4点");
    wrapper.unmount();
  });

  it("guides English prompts with suggestion chips and derives a preset theme from the coordinate name", async () => {
    setActivePinia(createPinia());
    const wardrobe = useWardrobe();
    wardrobe.catalog = JSON.parse(JSON.stringify(catalog)) as Catalog;
    wardrobe.style = "girly";
    wardrobe.activeCategory = "tops";
    wardrobe.selections = { tops: "ribbon-blouse", bottoms: "pleated-skirt", shoes: "mary-janes" };
    const device = useDeviceGeneration();
    device.supported = true;
    vi.spyOn(device, "detect").mockResolvedValue(undefined);

    const wrapper = mount(LocalGenerationDialog, { props: { open: true } });
    await nextTick();

    const description = wrapper.find<HTMLTextAreaElement>("#generation-description");
    await wrapper.find<HTMLInputElement>("#generation-name").setValue("春のカフェのブラウス");
    await nextTick();
    expect(description.element.value).toContain("spring");
    expect(description.element.value).toContain("cafe");
    const puff = wrapper
      .findAll(".prompt-guide-chips button")
      .find((button) => button.text().includes("パフスリーブ"));
    expect(puff).toBeDefined();
    await puff!.trigger("click");
    expect(description.element.value).toContain("puff sleeves");
    expect(wrapper.text()).toContain("図鑑のように服単体を正面配置");

    await wrapper
      .findAll(".generation-mode-tabs button")
      .find((button) => button.text().includes("1コーデまとめて生成"))!
      .trigger("click");
    await nextTick();
    await wrapper.find<HTMLInputElement>("#batch-outfit-name").setValue("春のカフェ");
    await nextTick();
    const theme = wrapper.find<HTMLTextAreaElement>("#batch-theme");
    expect(theme.element.value).toContain("spring");
    expect(theme.element.value).toContain("cafe");
    wrapper.unmount();
  });

  it("swaps the dictionary preview for an Ollama translation when integrations are ready", async () => {
    setActivePinia(createPinia());
    const wardrobe = useWardrobe();
    wardrobe.catalog = JSON.parse(JSON.stringify(catalog)) as Catalog;
    wardrobe.activeCategory = "tops";
    wardrobe.selections = { tops: "ribbon-blouse" };
    wardrobe.integrations = {
      ollama: { connected: true, ready: true, model: "gemma3:4b", models: ["gemma3:4b"] },
      pinterest: { configured: false, scope: "" },
      danbooru: { configured: false, authenticated: false },
    };
    const device = useDeviceGeneration();
    device.supported = true;
    vi.spyOn(device, "detect").mockResolvedValue(undefined);
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/integrations") return wardrobe.integrations;
      if (url === "/api/translate-prompt") {
        return {
          positive: "spring, cafe, ollama blouse",
          untranslated: [],
          engine: "ollama",
          model: "gemma3:4b",
          notice: null,
        };
      }
      throw new Error(`unexpected fetch: ${url}`);
    });
    vi.stubGlobal("$fetch", fetchMock);
    vi.useFakeTimers();
    try {
      const wrapper = mount(LocalGenerationDialog, { props: { open: true } });
      await nextTick();
      await wrapper.find<HTMLInputElement>("#generation-name").setValue("春のカフェのブラウス");
      await nextTick();
      await vi.advanceTimersByTimeAsync(1000);
      await nextTick();
      const description = wrapper.find<HTMLTextAreaElement>("#generation-description");
      expect(description.element.value).toContain("ollama blouse");
      expect(wrapper.find(".prompt-engine").text()).toContain("Ollama英訳");
      expect(wrapper.find(".prompt-unknown").exists()).toBe(false);
      wrapper.unmount();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("runs sequential batch generation, survives recoverable cutout errors, regenerates items, cancels cleanly, and equips the full outfit", async () => {
    const postedPrompts: Array<{ prompt: string; seed: number; cutout: boolean; steps?: number }> = [];
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    let workerInstanceCount = 0;
    let terminated = false;

    class MockWorker {
      onmessage: ((event: { data: Record<string, unknown> }) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      constructor() { workerInstanceCount++; }
      postMessage(msg: { type: string; prompt?: string; seed?: number; cutout?: boolean; steps?: number }) {
        if (msg.type === "generate") {
          postedPrompts.push({ prompt: msg.prompt || "", seed: msg.seed || 1, cutout: !!msg.cutout, steps: msg.steps });
          const callIndex = postedPrompts.length;
          queueMicrotask(() => {
            if (callIndex === 2) {
              this.onmessage?.({ data: { type: "error", message: "白背景の透過に失敗しました。", recoverable: true } });
              return;
            }
            const blob = new NodeBlob([`png-${callIndex}`], { type: "image/png" }) as unknown as Blob;
            this.onmessage?.({ data: { type: "result", image: blob, seed: msg.seed || 1, duration: 1.2 } });
          });
        }
      }
      terminate() { terminated = true; }
    }

    vi.stubGlobal("Worker", MockWorker);
    vi.stubGlobal("OffscreenCanvas", class {});
    Object.defineProperty(navigator, "gpu", {
      configurable: true,
      value: { requestAdapter: async () => ({ features: new Set(["shader-f16"]) }) },
    });
    let blobSeq = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      const url = `blob:batch-${++blobSeq}`;
      createdUrls.push(url);
      return url;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
      revokedUrls.push(url);
    });

    try {
      setActivePinia(createPinia());
      const wardrobe = useWardrobe();
      wardrobe.catalog = JSON.parse(JSON.stringify(catalog)) as Catalog;
      wardrobe.style = "girly";
      wardrobe.activeCategory = "bag";
      wardrobe.selections = { tops: "ribbon-blouse", bottoms: "pleated-skirt", shoes: "mary-janes" };
      wardrobe.locks = ["shoes"];
      const device = useDeviceGeneration();
      device.supported = true;

      const wrapper = mount(LocalGenerationDialog, { props: { open: true } });
      await nextTick();
      await wrapper.findAll('.generation-mode-tabs button').find((btn) => btn.text().includes("1コーデまとめて生成"))!.trigger("click");
      await nextTick();

      await wrapper.find<HTMLInputElement>("#batch-outfit-name").setValue("春のカフェ");
      await wrapper.find<HTMLTextAreaElement>("#batch-theme").setValue("pastel spring cafe");
      await wrapper.find<HTMLInputElement>("#batch-seed").setValue(100);
      await nextTick();
      const topPrompt = wrapper.find<HTMLTextAreaElement>("#batch-prompt-tops");
      expect(topPrompt.exists()).toBe(true);
      expect(topPrompt.attributes("placeholder")).toContain("pastel spring cafe");
      await topPrompt.setValue("pastel pink hoodie with frills");
      await nextTick();

      const runBtn = wrapper.findAll(".generation-primary-actions button").find((btn) => btn.text().includes("1コーデまとめて生成"));
      expect(runBtn).toBeDefined();
      await runBtn!.trigger("click");

      // Wait for all 3 queued microtask completions.
      await vi.waitFor(() => {
        expect(device.busy).toBe(false);
        expect(device.batchResults).toHaveLength(3);
      });

      expect(workerInstanceCount).toBe(1);
      expect(terminated).toBe(false);
      expect(device.ready).toBe(true);
      expect(postedPrompts.map((p) => p.seed)).toEqual([100, 101, 102]);
      expect(postedPrompts.map((p) => p.steps)).toEqual([DEFAULT_TEXT_STEPS, DEFAULT_TEXT_STEPS, DEFAULT_TEXT_STEPS]);
      expect(postedPrompts[0]!.prompt.startsWith(STYLE_ANCHOR)).toBe(true);
      expect(postedPrompts[0]!.prompt).toContain("pastel pink hoodie with frills");
      expect(postedPrompts[0]!.prompt).not.toContain("pastel spring cafe");
      expect(postedPrompts[1]!.prompt).toContain("pastel spring cafe");
      expect(postedPrompts[0]!.prompt).toContain("no humans");
      expect(postedPrompts[0]!.prompt).toContain("plain white background");
      expect(postedPrompts[0]!.prompt).toContain("flat layout");
      expect(postedPrompts[0]!.prompt).toContain("cel shading");
      expect(device.batchResults[0]!.preview).toBe("blob:batch-1");
      expect(device.batchResults[1]!.error).toContain("白背景の透過に失敗");
      expect(device.batchResults[2]!.preview).toBe("blob:batch-2");

      // Regenerate the failed second card (bottoms).
      const regenButtons = wrapper.findAll(".batch-result-card .batch-result-actions button");
      expect(regenButtons).toHaveLength(3);
      await regenButtons[1]!.trigger("click");
      await vi.waitFor(() => {
        expect(device.busy).toBe(false);
        expect(device.batchResults[1]!.preview).toBe("blob:batch-3");
      });

      // Add & wear all 3 generated items together (shoes is locked, so saved without overriding lock).
      const addAllBtn = wrapper.find(".batch-result-panel .generation-add");
      expect(addAllBtn.exists()).toBe(true);
      await addAllBtn.trigger("click");
      await vi.waitFor(() => {
        expect(device.batchResults.every((r) => r.added)).toBe(true);
      });

      const localItems = wardrobe.catalog.items.filter((i) => i.source === "local-diffusion");
      expect(localItems).toHaveLength(3);
      expect(localItems.every((i) => i.name.startsWith("春のカフェ・"))).toBe(true);
      expect(wardrobe.selections.tops).toBe(localItems[0]!.id);
      expect(wardrobe.selections.bottoms).toBe(localItems[1]!.id);
      expect(wardrobe.selections.shoes).toBe("mary-janes");
      expect(wardrobe.activeCategory).toBe("tops");
      expect(wardrobe.toast).toContain("3点");

      // Cancel mid-batch tears down worker & clears progress cleanly, and clearBatchResults revokes URLs.
      const prevRevokedCount = revokedUrls.length;
      device.clearBatchResults();
      expect(revokedUrls.length).toBe(prevRevokedCount + 3);
      expect(createdUrls.length).toBeGreaterThanOrEqual(3);

      device.generateBatch([{
        base: catalog.items[0]!,
        name: "テスト",
        prompt: "test garment",
        seed: 7,
        cutout: true,
        colors: ["#FFFFFF"],
      }]);
      expect(device.busy).toBe(true);
      device.cancel();
      expect(terminated).toBe(true);
      expect(device.busy).toBe(false);
      expect(device.phase).toBe("idle");

      wrapper.unmount();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  it("renders generated local socks on the mannequin and keeps GPU worker alive on recoverable single-part errors", async () => {
    const socksBase = catalog.items.find((i) => i.category === "socks") as Garment;
    const localSocks: Garment = {
      ...socksBase,
      id: "local-socks-1",
      baseId: socksBase.id,
      source: "local-diffusion",
      imageUrl: "blob:local-socks",
    };
    const mannequin = mount(MannequinPreview, {
      props: { heads: 5, gender: "girl", pose: "relax", selected: [localSocks], palette: [], dressed: true, guides: false, paletteColors: false },
    });
    const sockImg = mannequin.find('image[data-part="socks"]');
    expect(sockImg.exists()).toBe(true);
    expect(sockImg.attributes("href")).toBe("blob:local-socks");
    mannequin.unmount();

    let terminated = false;
    class RecoverableMockWorker {
      onmessage: ((event: { data: Record<string, unknown> }) => void) | null = null;
      onerror: ((event: unknown) => void) | null = null;
      postMessage(msg: { type: string }) {
        if (msg.type === "generate") {
          queueMicrotask(() => {
            this.onmessage?.({ data: { type: "error", message: "白背景の透過に失敗しました。", recoverable: true } });
          });
        }
      }
      terminate() { terminated = true; }
    }
    vi.stubGlobal("Worker", RecoverableMockWorker);
    try {
      setActivePinia(createPinia());
      const device = useDeviceGeneration();
      device.supported = true;
      device.ready = true;
      device.generate("ribbed socks", 42, true, { base: socksBase, prompt: "ribbed socks", name: "オリジナル靴下", colors: [] });
      await vi.waitFor(() => expect(device.busy).toBe(false));
      expect(terminated).toBe(false);
      expect(device.ready).toBe(true);
      expect(device.error).toContain("白背景の透過");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("releases an idle worker after background generation and reuses cached readiness and previews", async () => {
    const workers: TestWorker[] = [];
    class TestWorker {
      onmessage: ((event: { data: Record<string, unknown> }) => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();

      constructor() { workers.push(this); }
    }
    vi.stubGlobal("Worker", TestWorker);
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:idle-test");
    vi.useFakeTimers();
    const pinia = createPinia();
    setActivePinia(pinia);
    const device = useDeviceGeneration();
    const metadata = { base: catalog.items[0]!, name: "テスト", prompt: "test garment", colors: [] };
    try {
      await device.initialize();
      device.supported = true;
      device.dialogOpen = true;
      device.generate(metadata.prompt, 42, false, metadata);
      await nextTick();
      device.dialogOpen = false;
      await vi.advanceTimersByTimeAsync(15_000);
      expect(workers[0]!.terminate).not.toHaveBeenCalled();

      const image = new Blob(["png"], { type: "image/png" });
      workers[0]!.onmessage?.({ data: { type: "result", image, seed: 42, duration: 1 } });
      await nextTick();
      await vi.advanceTimersByTimeAsync(14_999);
      expect(workers[0]!.terminate).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(workers[0]!.terminate).toHaveBeenCalledOnce();
      expect(device.ready).toBe(true);
      expect(device.preview).toBe("blob:idle-test");

      device.dialogOpen = true;
      device.generate(metadata.prompt, 43, false, metadata);
      expect(workers).toHaveLength(2);
      device.releaseMemory();
      expect(workers[1]!.terminate).not.toHaveBeenCalled();
      workers[1]!.onmessage?.({ data: { type: "result", image, seed: 43, duration: 1 } });
      device.releaseMemory();
      expect(workers[1]!.terminate).toHaveBeenCalledOnce();
      expect(device.preview).toBe("blob:idle-test");

      device.modelCached = true;
      localStorage.setItem("fashfolio-diffusion-model-ready", "1");
      vi.stubGlobal("caches", { delete: vi.fn().mockResolvedValue(true) });
      await device.clearCache();
      expect(device.modelCached).toBe(false);
      expect(localStorage.getItem("fashfolio-diffusion-model-ready")).toBeNull();
    } finally {
      device.$dispose();
      vi.useRealTimers();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});
