/** SD-Turbo's single Euler step, following Microsoft's ONNX WebGPU example. */
export const SIGMA = 14.6146;
export const VAE_SCALE = 0.18215;

/**
 * SD-Turbo is distilled for 1–4 steps. A single step is the fastest path but
 * gives the model almost no chance to correct colour and silhouette mistakes,
 * so two steps is the quality/consistency default for garment generation.
 */
export const DEFAULT_TEXT_STEPS = 2;
export const MAX_TEXT_STEPS = 4;

export interface DiffusionStep {
  time: number;
  sigma: number;
  next: number;
}

let trainingSigmas: number[] | null = null;

/**
 * The pinned scaled-linear training beta schedule. Text-to-image and img2img
 * share it so a seed behaves the same way in both pipelines.
 */
export function diffusionSigmas(): number[] {
  if (trainingSigmas) return trainingSigmas;
  let product = 1;
  trainingSigmas = Array.from({ length: 1000 }, (_, i) => {
    const beta = (Math.sqrt(0.00085) + (Math.sqrt(0.012) - Math.sqrt(0.00085)) * i / 999) ** 2;
    product *= 1 - beta;
    return Math.sqrt((1 - product) / product);
  });
  return trainingSigmas;
}

/**
 * Multi-step text-to-image schedule. It starts at the noisiest timestep and
 * walks toward sigma 0, so 1 step reproduces the original single-step result
 * exactly while 2–4 steps let the UNet refine the garment.
 */
export function textToImageSchedule(steps = DEFAULT_TEXT_STEPS): DiffusionStep[] {
  const count = Math.round(steps);
  if (!Number.isFinite(steps) || count < 1 || count > MAX_TEXT_STEPS) {
    throw new Error("Invalid text-to-image schedule");
  }
  const sigmas = diffusionSigmas();
  const timesteps = Array.from(
    { length: count },
    (_, i) => Math.round(1000 - i * 1000 / count) - 1,
  );
  return timesteps.map((time, i) => ({
    time,
    sigma: sigmas[time]!,
    next: i === timesteps.length - 1 ? 0 : sigmas[timesteps[i + 1]!]!,
  }));
}

/** One deterministic Euler update on a sigma schedule. */
export function schedulerStep(
  latents: Float32Array,
  prediction: Float32Array,
  sigma: number,
  next: number,
) {
  if (latents.length !== prediction.length) throw new Error("Latent shape mismatch");
  return latents.map((value, i) => value + prediction[i]! * (next - sigma));
}

/** Normalise a latent by the current sigma before passing it to the UNet. */
export function scaleForSigma(sigma = SIGMA) {
  return Math.sqrt(sigma * sigma + 1);
}

export function latentNoise(seed: number, size = 4 * 64 * 64) {
  let state = seed >>> 0 || 1;
  const random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) + 1) / 4294967297;
  };
  return Float32Array.from({ length: size }, () =>
    Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random()) * SIGMA,
  );
}
export function scaleLatents(data: Float32Array, sigma = SIGMA) {
  const divisor = scaleForSigma(sigma);
  return data.map((v) => v / divisor);
}
export function eulerStep(noise: Float32Array, prediction: Float32Array) {
  return schedulerStep(noise, prediction, SIGMA, 0).map((v) => v / VAE_SCALE);
}
export function decodePixels(data: Float32Array, width = 512, height = 512) {
  const size = width * height;
  const rgba = new Uint8ClampedArray(size * 4);
  for (let i = 0; i < size; i++) {
    for (let c = 0; c < 3; c++)
      rgba[i * 4 + c] = Math.round(Math.max(0, Math.min(1, data[c * size + i]! / 2 + 0.5)) * 255);
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

function estimatePaperBorder(pixels: Uint8ClampedArray, width: number, height: number): [number, number, number] | null {
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  let borderTotal = 0;
  const sample = (index: number) => {
    borderTotal++;
    const p = index * 4;
    const r = pixels[p]!, g = pixels[p + 1]!, b = pixels[p + 2]!;
    const min = Math.min(r, g, b), max = Math.max(r, g, b);
    // Include off-white, warm gray and light studio backdrops. The old
    // strict threshold missed the soft gray gradients SD-Turbo often draws.
    if (min >= 184 && max - min <= 40) {
      rs.push(r); gs.push(g); bs.push(b);
    }
  };
  for (let x = 0; x < width; x++) {
    sample(x);
    if (height > 1) sample((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    sample(y * width);
    if (width > 1) sample(y * width + width - 1);
  }
  if (!borderTotal || rs.length < borderTotal * 0.45) return null;
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = rs.length >> 1;
  return [rs[mid]!, gs[mid]!, bs[mid]!];
}

function despeckleIsolatedDust(pixels: Uint8ClampedArray, width: number, height: number) {
  if (width < 64 || height < 64) return;
  let totalOpaque = 0;
  for (let i = 0; i < width * height; i++) {
    if (pixels[i * 4 + 3]! > 0) totalOpaque++;
  }
  if (totalOpaque <= 200) return;
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const component: number[] = [];
  for (let i = 0; i < width * height; i++) {
    if (seen[i] || pixels[i * 4 + 3] === 0) continue;
    seen[i] = 1;
    component.length = 0;
    let top = 0;
    stack[top++] = i;
    while (top > 0) {
      const cur = stack[--top]!;
      component.push(cur);
      const x = cur % width;
      const neighbors = [
        x > 0 ? cur - 1 : -1,
        x < width - 1 ? cur + 1 : -1,
        cur >= width ? cur - width : -1,
        cur < width * (height - 1) ? cur + width : -1,
      ];
      for (const n of neighbors) {
        if (n >= 0 && !seen[n] && pixels[n * 4 + 3]! > 0) {
          seen[n] = 1;
          stack[top++] = n;
        }
      }
    }
    if (component.length <= 4) {
      for (const idx of component) pixels[idx * 4 + 3] = 0;
    }
  }
}

/** Remove only near-white pixels connected to the border. White fabric stays opaque. */
export function removeWhiteBackdrop(input: Uint8ClampedArray, width: number, height: number, threshold = 238) {
  const pixels = new Uint8ClampedArray(input);
  const paper = estimatePaperBorder(pixels, width, height);
  const visited = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let start = 0, end = 0;
  function visit(index: number) {
    if (visited[index]) return;
    visited[index] = 1;
    const p = index * 4;
    const r = pixels[p]!, g = pixels[p + 1]!, b = pixels[p + 2]!;
    const min = Math.min(r, g, b), max = Math.max(r, g, b);
    const chroma = max - min;
    const isPureWhiteBackdrop = min >= threshold && chroma <= 24;
    const isPaperBackdrop = paper !== null
      && min >= 148
      && chroma <= 52
      && Math.max(Math.abs(r - paper[0]), Math.abs(g - paper[1]), Math.abs(b - paper[2])) <= 68;
    // SD-Turbo often paints a light gray studio sweep with a soft shadow.
    // Remove border-connected neutral lights even when the border median is
    // pulled darker by the vignette, while leaving coloured fabric intact.
    const isStudioBackdrop = min >= 168 && chroma <= 40;
    if (!isPureWhiteBackdrop && !isPaperBackdrop && !isStudioBackdrop) return;
    pixels[p + 3] = 0;
    queue[end++] = index;
  }
  for (let x = 0; x < width; x++) { visit(x); visit((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { visit(y * width); visit(y * width + width - 1); }
  while (start < end) {
    const i = queue[start++]!, x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < width * (height - 1)) visit(i + width);
  }
  despeckleIsolatedDust(pixels, width, height);
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (pixels[(y * width + x) * 4 + 3]! > 0) {
      left = Math.min(left, x); top = Math.min(top, y);
      right = Math.max(right, x); bottom = Math.max(bottom, y);
    }
  }
  if (right < left) throw new Error("衣装の輪郭が見つかりませんでした。説明を変えて再生成してください。");
  return { pixels, crop: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } };
}
