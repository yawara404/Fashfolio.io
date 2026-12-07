/// <reference lib="webworker" />
// Pipeline adapted from Microsoft's MIT-licensed ONNX Runtime SD-Turbo example.
// https://github.com/microsoft/onnxruntime-inference-examples/tree/main/js/sd-turbo
import * as ort from "onnxruntime-web/webgpu";
import { Tokenizer } from "@huggingface/tokenizers";
import {
  DEFAULT_TEXT_STEPS,
  latentNoise,
  decodePixels,
  removeWhiteBackdrop,
  schedulerStep,
  scaleForSigma,
  textToImageSchedule,
  VAE_SCALE,
} from "../utils/diffusion";
import { imageSchedule, imageLatents, imageEulerStep, imageLatentInput, imageTensor, toFloat16, fromFloat16 } from "../utils/img2img";
import { chunkedModel, fileModel, hasCachedModel, hasCachedModelChunks, MODEL_CACHE_NAME, ModelStorageError } from "../utils/modelCache";
import { DIFFUSION_ENCODER_FILE, DIFFUSION_MODEL_FILES, DIFFUSION_MODEL_URL, DIFFUSION_TOKENIZER_URL } from "../utils/diffusionModelFiles";
import { buildClothingTokenIds } from "../utils/generationPrompt";

const MODEL = DIFFUSION_MODEL_URL;
const TOKENIZER = DIFFUSION_TOKENIZER_URL;
const CACHE = MODEL_CACHE_NAME;
const definitions = DIFFUSION_MODEL_FILES;
type SessionKey = "text" | "unet" | "vae" | "encoder";
const sessions: Partial<Record<SessionKey, ort.InferenceSession>> = {};
let tokenizer: Tokenizer | undefined;
let runtimeReady = false;
let lowMemory = true;
let canStoreWeights = true;
const send = (data: Record<string, unknown>) => self.postMessage(data);
function status(message: string, progress?: number) { send({ type: "status", message, progress }); }
async function fetchWeight(key: string, path: string, size: number, storeOnly = false) {
  status(`${key}のモデルを準備中`);
  const url = `${MODEL}/${path}`;
  const sources = [`/model-assets/${key}?revision=ace89b7d2cd849f9a73914cdbb8a3ea60c853dd1`, url];
  const progress = (received: number, total: number, saving?: boolean) => {
    status(`${key} ${Math.round(received / 1e6)} / ${Math.round(total / 1e6)} MB${saving ? " · 保存中" : ""}`, received / total);
  };
  const warning = () => send({ type: "warning", message: "モデルを保存できませんでした。次回は再取得が必要です。" });
  let cache: Cache | undefined;
  try { cache = await caches.open(CACHE); } catch { /* OPFS may still be available. */ }
  if (!storeOnly && cache && await hasCachedModelChunks(cache, url, size)) {
    return chunkedModel(url, size, cache, progress, warning, undefined, sources);
  }
  if (!storeOnly && !canStoreWeights && !(await hasCachedModel(url, size))) {
    return chunkedModel(url, size, undefined, progress, warning, undefined, sources);
  }
  let opfsQuotaFailed = false;
  const file = await fileModel(url, size, cache, progress, () => { opfsQuotaFailed = true; }, sources, storeOnly);
  if (file) return file;
  if (opfsQuotaFailed && storeOnly) throw new ModelStorageError();
  if (!cache && !storeOnly) warning();
  return chunkedModel(url, size, opfsQuotaFailed ? undefined : cache, progress, warning, undefined, sources, storeOnly);
}
async function fetchCached(url: string, label: string) {
  let cache: Cache | undefined;
  try { cache = await caches.open(CACHE); } catch { /* Private mode can disable Cache Storage. */ }
  const cached = await cache?.match(url);
  if (cached) { status(label + "をキャッシュから読み込み中"); return cached.arrayBuffer(); }
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`${label}を取得できません（HTTP ${response.status}）。接続を確認してください。`);
  const total = Number(response.headers.get("content-length"));
  const reader = response.body.getReader();
  let buffer = total ? new Uint8Array(total) : new Uint8Array(0);
  let received = 0, lastUpdate = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (received + value.length > buffer.length) {
      const expanded = new Uint8Array(Math.max(received + value.length, buffer.length * 2, 65536));
      expanded.set(buffer); buffer = expanded;
    }
    buffer.set(value, received); received += value.length;
    if (performance.now() - lastUpdate > 200) {
      status(`${label} ${Math.round(received / 1e6)} / ${Math.round(total / 1e6)} MB`, total ? received / total : undefined);
      lastUpdate = performance.now();
    }
  }
  const data = received === buffer.length ? buffer.buffer : buffer.buffer.slice(0, received);
  if (cache) {
    try { await cache.put(url, new Response(data, { headers: { "Content-Type": "application/octet-stream" } })); }
    catch { send({ type: "warning", message: "モデルをキャッシュできませんでした。次回は再取得が必要です。" }); }
  }
  return data;
}
function sessionOptions(dimensions: Record<string, number>): ort.InferenceSession.SessionOptions {
  return {
    executionProviders: ["webgpu"],
    enableMemPattern: false,
    enableCpuMemArena: false,
    freeDimensionOverrides: dimensions,
    extra: {
      session: {
        disable_prepacking: "1",
        use_device_allocator_for_initializers: "1",
        use_ort_model_bytes_directly: "1",
        use_ort_model_bytes_for_initializers: "1",
      },
    },
  };
}
async function prepareRuntime() {
  if (runtimeReady && tokenizer) return;
  const gpu = (navigator as WorkerNavigator & { gpu?: { requestAdapter(): Promise<{ features: Set<string> } | null> } }).gpu;
  const adapter = await gpu?.requestAdapter();
  if (!adapter?.features.has("shader-f16")) throw new Error("この端末ではWebGPU（shader-f16）が利用できません。対応するPCのChrome / Edgeで開いてください。");
  ort.env.wasm.wasmPaths = new URL("/ort/", self.location.origin).href;
  ort.env.wasm.numThreads = 1;
  const tokenizerJSON = JSON.parse(new TextDecoder().decode(await fetchCached(`${TOKENIZER}/tokenizer.json`, "語彙データ")));
  const config = JSON.parse(new TextDecoder().decode(await fetchCached(`${TOKENIZER}/tokenizer_config.json`, "語彙設定")));
  tokenizer = new Tokenizer(tokenizerJSON, config);
  runtimeReady = true;
}
async function ensureSession(key: SessionKey): Promise<ort.InferenceSession> {
  const existing = sessions[key];
  if (existing) return existing;
  let definition: { key: string; path: string; size: number };
  let dimensions: Record<string, number>;
  if (key === "encoder") {
    definition = DIFFUSION_ENCODER_FILE;
    dimensions = { batch_size: 1, num_channels: 3, height: 512, width: 512 };
  } else {
    const found = definitions.find((entry) => entry.key === key);
    if (!found) throw new Error(`モデル定義が見つかりません（${key}）。`);
    definition = found;
    dimensions = { ...found.dimensions };
  }
  const bytes = await fetchWeight(definition.key, definition.path, definition.size);
  if (bytes === true) throw new Error("保存したモデルを読み込めません。");
  status(`${definition.key}をGPUに準備中`);
  const session = await ort.InferenceSession.create(bytes, sessionOptions(dimensions));
  sessions[key] = session;
  return session;
}
async function releaseSession(key: SessionKey) {
  const session = sessions[key];
  if (!session) return;
  // Remove the session before releasing so a queued generation cannot reuse it.
  delete sessions[key];
  try { await session.release(); } catch { /* Best-effort GPU memory release. */ }
}
async function releaseAllSessions() {
  for (const key of ["text", "unet", "vae", "encoder"] as const) await releaseSession(key);
}
async function releaseAfterUse(key: SessionKey) {
  if (lowMemory) await releaseSession(key);
}
async function prepare() {
  await prepareRuntime();
  if (!lowMemory) {
    for (const definition of definitions) await ensureSession(definition.key as SessionKey);
    return;
  }
  // Low-memory mode: keep the weights in the browser cache, but do not keep
  // any large inference session on the GPU while the dialog is idle.
  for (const definition of definitions) {
    const url = `${MODEL}/${definition.path}`;
    if (await hasCachedModel(url, definition.size)) continue;
    try {
      await fetchWeight(definition.key, definition.path, definition.size, true);
    } catch (error) {
      if (!(error instanceof ModelStorageError)) throw error;
      canStoreWeights = false;
      send({ type: "warning", message: "ブラウザにモデルを保存できませんでした。生成時に必要なモデルを取得します。" });
      return false;
    }
  }
  return true;
}
function input(session: SessionKey, name: string, data: Float32Array | Int32Array, dimensions: number[]) {
  const metadata = sessions[session]!.inputMetadata[sessions[session]!.inputNames.indexOf(name)];
  const type = metadata?.isTensor ? metadata.type : undefined;
  if (type === "float16") return new ort.Tensor("float16", toFloat16(Float32Array.from(data)), dimensions);
  if (type === "int64") return new ort.Tensor("int64", BigInt64Array.from(data, v => BigInt(v)), dimensions);
  if (type === "int32") return new ort.Tensor("int32", Int32Array.from(data), dimensions);
  return new ort.Tensor("float32", Float32Array.from(data), dimensions);
}
async function floats(tensor: ort.Tensor) {
  const data = await tensor.getData();
  const view = data as Float32Array | Uint16Array;
  return tensor.type === "float16" ? fromFloat16(new Uint16Array(view.buffer, view.byteOffset, view.byteLength / 2)) : Float32Array.from(data as Float32Array);
}
function embeddingTensor(session: ort.InferenceSession, data: Float32Array, dimensions: readonly number[]) {
  const metadata = session.inputMetadata[session.inputNames.indexOf("encoder_hidden_states")];
  if (metadata?.isTensor && metadata.type === "float32") {
    return new ort.Tensor("float32", Float32Array.from(data), [...dimensions]);
  }
  return new ort.Tensor("float16", toFloat16(Float32Array.from(data)), [...dimensions]);
}
/**
 * Reserve room for the fixed composition anchor and clothing/background guard.
 * The free-form text is truncated first, so every result keeps a centred,
 * fully visible single garment even when a long description fills the
 * 77-token CLIP window.
 */
function clothingPromptIds(prompt: string) {
  return buildClothingTokenIds(
    (text) => tokenizer!.encode(text, { add_special_tokens: false }).ids,
    prompt,
  );
}
async function generate(prompt: string, seed: number, cutout: boolean, steps = DEFAULT_TEXT_STEPS) {
  await prepareRuntime();
  const schedule = textToImageSchedule(steps);
  const started = performance.now();
  const textTensors: ort.Tensor[] = [];
  const unetTensors: ort.Tensor[] = [];
  const vaeTensors: ort.Tensor[] = [];
  try {
    status("1 / 3 衣装の説明を読み取り中");
    const ids = clothingPromptIds(prompt);
    const textSession = await ensureSession("text");
    const textInput = input("text", "input_ids", ids, [1, 77]);
    textTensors.push(textInput);
    const text = await textSession.run({ input_ids: textInput });
    textTensors.push(...Object.values(text));
    const hiddenTensor = text.last_hidden_state!;
    const hiddenDimensions = hiddenTensor.dims;
    const hiddenData = await floats(hiddenTensor);
    // The embedding is copied to a small CPU tensor so the text encoder can be
    // released before the much larger UNet is loaded.
    for (const tensor of textTensors) tensor.dispose();
    textTensors.length = 0;
    await releaseAfterUse("text");

    const unetSession = await ensureSession("unet");
    const hidden = embeddingTensor(unetSession, hiddenData, hiddenDimensions);
    unetTensors.push(hidden);
    status("2 / 3 この端末のGPUで衣装を描画中");
    // Start from seeded Gaussian noise and let the UNet refine it over the
    // requested number of Euler steps.
    let latents = latentNoise(seed);
    for (const [index, step] of schedule.entries()) {
      if (schedule.length > 1) {
        status(
          `2 / 3 この端末のGPUで衣装を描画中（${index + 1}/${schedule.length}）`,
          (index + 1) / schedule.length,
        );
      }
      // Step tensors are released immediately so multi-step generation does not
      // accumulate several 64x64 UNet outputs in GPU memory.
      const stepTensors: ort.Tensor[] = [];
      try {
        const sample = input("unet", "sample", latents.map((value) => value / scaleForSigma(step.sigma)), [1, 4, 64, 64]);
        stepTensors.push(sample);
        const timestep = input("unet", "timestep", Int32Array.from([step.time]), [1]);
        stepTensors.push(timestep);
        const output = await unetSession.run({
          sample,
          timestep,
          encoder_hidden_states: hidden,
        });
        stepTensors.push(...Object.values(output));
        const predictionData = await floats(output.out_sample!);
        latents = schedulerStep(latents, predictionData, step.sigma, step.next);
      } finally {
        for (const tensor of stepTensors) tensor.dispose();
      }
    }
    hidden.dispose();
    unetTensors.length = 0;
    await releaseAfterUse("unet");

    status("3 / 3 色と輪郭を仕上げ中");
    const vaeSession = await ensureSession("vae");
    const vaeInput = input("vae", "latent_sample", latents.map((value) => value / VAE_SCALE), [1, 4, 64, 64]);
    vaeTensors.push(vaeInput);
    const decoded = await vaeSession.run({ latent_sample: vaeInput });
    vaeTensors.push(...Object.values(decoded));
    const sample = decoded.sample!;
    const rgba = decodePixels(await floats(sample));
    for (const tensor of vaeTensors) tensor.dispose();
    vaeTensors.length = 0;
    await releaseAfterUse("vae");

    let pixels: Uint8ClampedArray;
    let crop: { x: number; y: number; width: number; height: number };
    if (cutout) {
      try {
        ({ pixels, crop } = removeWhiteBackdrop(rgba, 512, 512));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        send({ type: "error", message, recoverable: true });
        return;
      }
    } else {
      pixels = rgba;
      crop = { x: 0, y: 0, width: 512, height: 512 };
    }
    const full = new OffscreenCanvas(512, 512);
    full.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels), 512, 512), 0, 0);
    const canvas = new OffscreenCanvas(crop.width, crop.height);
    canvas.getContext("2d")!.drawImage(full, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
    const image = await canvas.convertToBlob({ type: "image/png" });
    send({ type: "result", image, seed, duration: Math.round((performance.now() - started) / 1000) });
  } finally {
    for (const tensor of textTensors) tensor.dispose();
    for (const tensor of unetTensors) tensor.dispose();
    for (const tensor of vaeTensors) tensor.dispose();
    if (lowMemory) await releaseAllSessions();
  }
}
/**
 * img2img from the preset garment shape. The preset is rasterised on a white
 * background, encoded with the VAE, then two trailing Euler steps refine the
 * colour and details while the silhouette stays anchored to the wardrobe SVG.
 */
async function generateFromReference(
  prompt: string,
  seed: number,
  cutout: boolean,
  reference: Blob,
  steps = DEFAULT_TEXT_STEPS,
) {
  await prepareRuntime();
  const started = performance.now();
  const encoderTensors: ort.Tensor[] = [];
  const textTensors: ort.Tensor[] = [];
  const unetTensors: ort.Tensor[] = [];
  const vaeTensors: ort.Tensor[] = [];
  try {
    status("1 / 4 プリセットの服型を読み取り中");
    const canvas = new OffscreenCanvas(512, 512), ctx = canvas.getContext("2d")!;
    const bitmap = await createImageBitmap(reference);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, 512, 512);
    ctx.drawImage(bitmap, 0, 0, 512, 512);
    bitmap.close();
    const original = ctx.getImageData(0, 0, 512, 512).data;
    const encoderSession = await ensureSession("encoder");
    const encoderInput = input("encoder", "sample", imageTensor(original), [1, 3, 512, 512]);
    encoderTensors.push(encoderInput);
    const encoded = await encoderSession.run({ sample: encoderInput });
    encoderTensors.push(...Object.values(encoded));
    const source = await floats(encoded.latent_sample!);
    for (const tensor of encoderTensors) tensor.dispose();
    encoderTensors.length = 0;
    await releaseAfterUse("encoder");

    status("2 / 4 服の形を保ちながら色と質感を描画中");
    const ids = clothingPromptIds(prompt);
    const textSession = await ensureSession("text");
    const textInput = input("text", "input_ids", ids, [1, 77]);
    textTensors.push(textInput);
    const text = await textSession.run({ input_ids: textInput });
    textTensors.push(...Object.values(text));
    const hiddenTensor = text.last_hidden_state!;
    const hiddenDimensions = hiddenTensor.dims;
    const hiddenData = await floats(hiddenTensor);
    for (const tensor of textTensors) tensor.dispose();
    textTensors.length = 0;
    await releaseAfterUse("text");

    const unetSession = await ensureSession("unet");
    const hidden = embeddingTensor(unetSession, hiddenData, hiddenDimensions);
    unetTensors.push(hidden);
    const noise = latentNoise(seed);
    const strength = steps <= 1 ? 0.35 : steps === 2 ? 0.5 : steps === 3 ? 0.65 : 0.75;
    const schedule = imageSchedule(4, strength);
    let latents = imageLatents(source, noise, schedule[0]!.sigma);
    for (const [index, step] of schedule.entries()) {
      status(`2 / 4 服の形を保ちながら描画中（${index + 1}/${schedule.length}）`, (index + 1) / schedule.length);
      const stepTensors: ort.Tensor[] = [];
      try {
        const sample = input("unet", "sample", imageLatentInput(latents, step.sigma), [1, 4, 64, 64]);
        stepTensors.push(sample);
        const timestep = input("unet", "timestep", Int32Array.from([step.time]), [1]);
        stepTensors.push(timestep);
        const output = await unetSession.run({ sample, timestep, encoder_hidden_states: hidden });
        stepTensors.push(...Object.values(output));
        latents = imageEulerStep(latents, await floats(output.out_sample!), step.sigma, step.next);
      } finally {
        for (const tensor of stepTensors) tensor.dispose();
      }
    }
    hidden.dispose();
    unetTensors.length = 0;
    await releaseAfterUse("unet");

    status("3 / 4 色と輪郭を仕上げ中");
    const vaeSession = await ensureSession("vae");
    const vaeInput = input("vae", "latent_sample", latents.map((value) => value / VAE_SCALE), [1, 4, 64, 64]);
    vaeTensors.push(vaeInput);
    const decoded = await vaeSession.run({ latent_sample: vaeInput });
    vaeTensors.push(...Object.values(decoded));
    const rgba = decodePixels(await floats(decoded.sample!));
    for (const tensor of vaeTensors) tensor.dispose();
    vaeTensors.length = 0;
    await releaseAfterUse("vae");

    let pixels: Uint8ClampedArray;
    let crop: { x: number; y: number; width: number; height: number };
    if (cutout) {
      try {
        ({ pixels, crop } = removeWhiteBackdrop(rgba, 512, 512));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        send({ type: "error", message, recoverable: true });
        return;
      }
    } else {
      pixels = rgba;
      crop = { x: 0, y: 0, width: 512, height: 512 };
    }
    status("4 / 4 生成した服を保存中");
    const full = new OffscreenCanvas(512, 512);
    full.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels), 512, 512), 0, 0);
    const cropped = new OffscreenCanvas(crop.width, crop.height);
    cropped.getContext("2d")!.drawImage(full, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height);
    const image = await cropped.convertToBlob({ type: "image/png" });
    send({ type: "result", image, seed, duration: Math.round((performance.now() - started) / 1000) });
  } finally {
    for (const tensor of encoderTensors) tensor.dispose();
    for (const tensor of textTensors) tensor.dispose();
    for (const tensor of unetTensors) tensor.dispose();
    for (const tensor of vaeTensors) tensor.dispose();
    if (lowMemory) await releaseAllSessions();
  }
}

async function renderTryOn(prompt: string, seed: number, reference: Blob, mask: Blob) {
  await prepareRuntime();
  const started = performance.now();
  const encoderTensors: ort.Tensor[] = [];
  const textTensors: ort.Tensor[] = [];
  const unetTensors: ort.Tensor[] = [];
  const vaeTensors: ort.Tensor[] = [];
  try {
    const canvas = new OffscreenCanvas(512, 512), ctx = canvas.getContext("2d")!;
    const bitmap = await createImageBitmap(reference);
    ctx.drawImage(bitmap, 0, 0, 512, 512); bitmap.close();
    const original = ctx.getImageData(0, 0, 512, 512).data;
    const maskBitmap = await createImageBitmap(mask);
    ctx.clearRect(0, 0, 512, 512); ctx.drawImage(maskBitmap, 0, 0, 512, 512); maskBitmap.close();
    const maskPixels = ctx.getImageData(0, 0, 512, 512).data;

    status("1 / 4 元の服の色・柄とポーズを読み取り中");
    const encoderSession = await ensureSession("encoder");
    const encoderInput = input("encoder", "sample", imageTensor(original), [1, 3, 512, 512]);
    encoderTensors.push(encoderInput);
    const encoded = await encoderSession.run({ sample: encoderInput });
    encoderTensors.push(...Object.values(encoded));
    const encodedLatent = encoded.latent_sample!;
    const source = await floats(encodedLatent);
    for (const tensor of encoderTensors) tensor.dispose();
    encoderTensors.length = 0;
    await releaseAfterUse("encoder");

    const ids = new Int32Array(77);
    const rawTokens = tokenizer!.encode(prompt, { add_special_tokens: false }).ids.slice(0, 75);
    ids[0] = 49406;
    ids.set(rawTokens, 1);
    ids[rawTokens.length + 1] = 49407;
    const textSession = await ensureSession("text");
    const textInput = input("text", "input_ids", ids, [1, 77]);
    textTensors.push(textInput);
    const text = await textSession.run({ input_ids: textInput });
    textTensors.push(...Object.values(text));
    const hiddenTensor = text.last_hidden_state!;
    const hiddenDimensions = hiddenTensor.dims;
    const hiddenData = await floats(hiddenTensor);
    for (const tensor of textTensors) tensor.dispose();
    textTensors.length = 0;
    await releaseAfterUse("text");

    const unetSession = await ensureSession("unet");
    const hidden = embeddingTensor(unetSession, hiddenData, hiddenDimensions);
    unetTensors.push(hidden);
    const noise = latentNoise(seed), schedule = imageSchedule();
    let latents = imageLatents(source, noise, schedule[0]!.sigma);
    for (const [i, step] of schedule.entries()) {
      status(`2 / 4 ポーズに合わせて服を描き直し中（${i + 1}/${schedule.length}）`, (i + 1) / schedule.length);
      const stepTensors: ort.Tensor[] = [];
      try {
        const sample = input("unet", "sample", imageLatentInput(latents, step.sigma), [1, 4, 64, 64]);
        stepTensors.push(sample);
        const timestep = input("unet", "timestep", Int32Array.from([step.time]), [1]);
        stepTensors.push(timestep);
        const output = await unetSession.run({ sample, timestep, encoder_hidden_states: hidden });
        stepTensors.push(...Object.values(output));
        latents = imageEulerStep(latents, await floats(output.out_sample!), step.sigma, step.next);
      } finally {
        for (const tensor of stepTensors) tensor.dispose();
      }
      // Re-noise the unchanged context at each step, so it conditions the clothes
      // without allowing the face, hands, or hair to drift between denoise steps.
      const context = imageLatents(source, noise, step.next);
      for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
        let alpha = 0;
        for (let dy = 0; dy < 8; dy++) for (let dx = 0; dx < 8; dx++) alpha += maskPixels[((y * 8 + dy) * 512 + x * 8 + dx) * 4 + 3]!;
        const weight = alpha / (64 * 255);
        for (let c = 0; c < 4; c++) { const index = c * 4096 + y * 64 + x; latents[index] = latents[index]! * weight + context[index]! * (1 - weight); }
      }
    }
    hidden.dispose();
    unetTensors.length = 0;
    await releaseAfterUse("unet");

    status("3 / 4 服のしわと布の落ち方を仕上げ中");
    const vaeSession = await ensureSession("vae");
    const vaeInput = input("vae", "latent_sample", latents.map(v => v / VAE_SCALE), [1, 4, 64, 64]);
    vaeTensors.push(vaeInput);
    const decoded = await vaeSession.run({ latent_sample: vaeInput });
    vaeTensors.push(...Object.values(decoded));
    const decodedSample = decoded.sample!;
    const rgba = decodePixels(await floats(decodedSample));
    for (const tensor of vaeTensors) tensor.dispose();
    vaeTensors.length = 0;
    await releaseAfterUse("vae");

    // Only garment pixels are returned. The app always keeps the original face,
    // hair, skin and background; they are never replaced by generated pixels.
    for (let i = 0; i < 512 * 512; i++) rgba[i * 4 + 3] = maskPixels[i * 4 + 3]!;
    status("4 / 4 生成した服を保存中");
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), 512, 512), 0, 0);
    const image = await canvas.convertToBlob({ type: "image/png" });
    send({ type: "tryon-result", image, seed, duration: Math.round((performance.now() - started) / 1000) });
  } finally {
    for (const tensor of encoderTensors) tensor.dispose();
    for (const tensor of textTensors) tensor.dispose();
    for (const tensor of unetTensors) tensor.dispose();
    for (const tensor of vaeTensors) tensor.dispose();
    if (lowMemory) await releaseAllSessions();
  }
}
let queue = Promise.resolve();
type WorkerMessage = {
  type: string;
  prompt?: string;
  seed?: number;
  cutout?: boolean;
  steps?: number;
  reference?: Blob;
  mask?: Blob;
  lowMemory?: boolean;
};
self.onmessage = (event: MessageEvent<WorkerMessage>) => {
  queue = queue.then(async () => {
    try {
      lowMemory = event.data.lowMemory !== false;
      if (event.data.type === "prepare") {
        const cached = await prepare();
        send({ type: "ready", cached: cached !== false });
      }
      else if (event.data.type === "generate") {
        if (event.data.reference) await generateFromReference(event.data.prompt ?? "", event.data.seed ?? 1, !!event.data.cutout, event.data.reference, event.data.steps ?? DEFAULT_TEXT_STEPS);
        else await generate(event.data.prompt ?? "", event.data.seed ?? 1, !!event.data.cutout, event.data.steps ?? DEFAULT_TEXT_STEPS);
      }
      else if (event.data.type === "tryon") await renderTryOn(event.data.prompt ?? "", event.data.seed ?? 1, event.data.reference!, event.data.mask!);
    } catch (error) {
      send({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  });
};
