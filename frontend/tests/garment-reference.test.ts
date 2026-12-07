import { describe, expect, it } from "vitest";
import catalog from "../data/wardrobe.json";
import { catalogArtworkSize } from "../utils/catalogArtwork";
import { garmentReferenceRect } from "../utils/garmentReference";
import type { Catalog, Garment } from "../types/wardrobe";

const wardrobe = catalog as Catalog;
const item = (id: string) => wardrobe.items.find((entry) => entry.id === id)!;

describe("preset garment reference", () => {
  it("reads the authored viewBox so the reference is not distorted", () => {
    expect(catalogArtworkSize(item("ankle-boots"))).toEqual({ width: 240, height: 260 });
  });

  it("fits portrait and square garments inside the padded 512 canvas", () => {
    const portrait = garmentReferenceRect(240, 260);
    expect(portrait.y).toBe(32);
    expect(portrait.x).toBeGreaterThan(32);
    expect(portrait.width / portrait.height).toBeCloseTo(240 / 260, 5);
    expect(portrait.width).toBeLessThanOrEqual(448);
    expect(portrait.height).toBeLessThanOrEqual(448);

    const square = garmentReferenceRect(512, 512);
    expect(square.x).toBe(32);
    expect(square.y).toBe(32);
    expect(square.width).toBe(448);
    expect(square.height).toBe(448);
  });

  it("has no preset size for locally generated raster garments", () => {
    const generated: Garment = { ...item("ribbon-blouse"), id: "local-123", source: "local-diffusion" };
    expect(catalogArtworkSize(generated)).toBeUndefined();
  });
});
