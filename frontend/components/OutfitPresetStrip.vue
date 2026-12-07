<template>
  <section class="outfit-presets" aria-labelledby="outfit-presets-title">
    <div class="section-label">
      <span id="outfit-presets-title"><Sparkles :size="14" />かわいいコーデ例</span>
      <span class="preset-count">{{ presets.length }} looks</span>
    </div>
    <p class="preset-lead">
      ワンタップでパーツ・配色・作画メモをセット。ロック中の部位はそのまま残します。
    </p>
    <div class="preset-scroll">
      <button
        v-for="preset in presets"
        :key="preset.id"
        type="button"
        class="preset-card"
        :class="{ active: isActive(preset) }"
        :aria-pressed="isActive(preset)"
        :data-preset-id="preset.id"
        :title="preset.description"
        :disabled="!!applyingId"
        @click="apply(preset)"
      >
        <span class="preset-swatches" aria-hidden="true">
          <i v-for="color in paletteOf(preset)" :key="color" :style="{ background: color }" />
        </span>
        <strong>{{ preset.name }}</strong>
        <small>{{ preset.tagline }}</small>
        <em>{{ preset.itemIds.length }} parts</em>
      </button>
    </div>
  </section>
</template>
<script setup lang="ts">
import { computed, ref } from "vue";
import { Sparkles } from "lucide-vue-next";
import { useWardrobe } from "~/composables/useWardrobe";
import { OUTFIT_PRESETS, type OutfitPreset } from "~/data/outfitPresets";

const wardrobe = useWardrobe();
const presets = OUTFIT_PRESETS;
const applyingId = ref("");
const selectedIds = computed(
  () => new Set(Object.values(wardrobe.selections).filter(Boolean)),
);
function paletteOf(preset: OutfitPreset) {
  const palette = wardrobe.catalog.palettes.find((entry) => entry.id === preset.paletteId);
  return palette?.colors || ["#D7D7DE"];
}
function isActive(preset: OutfitPreset) {
  if (wardrobe.paletteId !== preset.paletteId) return false;
  const ids = preset.itemIds.filter((id) =>
    wardrobe.catalog.items.some((item) => item.id === id),
  );
  return (
    ids.length > 0 &&
    ids.length === selectedIds.value.size &&
    ids.every((id) => selectedIds.value.has(id))
  );
}
async function apply(preset: OutfitPreset) {
  if (applyingId.value) return;
  applyingId.value = preset.id;
  try {
    await wardrobe.applyOutfitPreset(preset);
  } finally {
    applyingId.value = "";
  }
}
</script>
