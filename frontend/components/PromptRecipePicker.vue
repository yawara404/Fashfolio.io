<template>
  <details class="prompt-guide prompt-recipes" open>
    <summary>
      <Wand2 :size="13" />コーデ例から英語プロンプト
      <span>まとめて追加</span>
    </summary>
    <p class="prompt-guide-lead">
      可愛いコーデ例の色・素材・ディテールをまとめて追加します。すでにあるタグは重複しません。
    </p>
    <div class="prompt-recipe-grid">
      <button
        v-for="recipe in recipes"
        :key="recipe.id"
        type="button"
        :disabled="disabled"
        :title="tokenFor(recipe)"
        :data-recipe-id="recipe.id"
        @click="$emit('pick', tokenFor(recipe))"
      >
        <span class="prompt-recipe-swatches" aria-hidden="true">
          <i
            v-for="color in paletteOf(recipe.paletteId)"
            :key="color"
            :style="{ background: color }"
          />
        </span>
        <strong>{{ recipe.label }}</strong>
        <small>{{ recipe.preview }}</small>
      </button>
    </div>
  </details>
</template>
<script setup lang="ts">
import { Wand2 } from "lucide-vue-next";
import { useWardrobe } from "~/composables/useWardrobe";
import {
  OUTFIT_PROMPT_RECIPES,
  type OutfitPromptRecipe,
} from "~/data/outfitPresets";

const props = withDefaults(
  defineProps<{ disabled?: boolean; mode?: "description" | "theme" }>(),
  { disabled: false, mode: "description" },
);
defineEmits<{ pick: [token: string] }>();
const wardrobe = useWardrobe();
const recipes = OUTFIT_PROMPT_RECIPES;
function paletteOf(paletteId: string) {
  const palette = wardrobe.catalog.palettes.find((entry) => entry.id === paletteId);
  return palette?.colors || ["#D7D7DE"];
}
function tokenFor(recipe: OutfitPromptRecipe) {
  return props.mode === "theme" ? recipe.themeTokens : recipe.tokens;
}
</script>
