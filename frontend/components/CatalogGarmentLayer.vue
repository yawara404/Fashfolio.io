<template>
  <g :data-art-source="item.id" :data-pose-generated="rig.pose.id" :data-waist-fit="tucked || undefined">
    <FittedHosiery v-if="rasterHosiery" :item="item" />
    <template v-else>
    <defs>
      <image v-for="part in parts" :key="part.key" :id="`${id}-image-${part.key}`" data-catalog-art="" :data-part="item.imageUrl ? item.category : undefined" :href="part.url" v-bind="imageBounds" />
      <clipPath v-for="(piece,i) in pieces" :id="`${id}-tile-${i}`" :key="i"><polygon :points="piece.clip" /></clipPath>
      <template v-for="(piece,i) in pieces" :key="`region-${i}`"><clipPath v-if="piece.region" :id="`${id}-region-${i}`"><polygon :points="piece.region" /></clipPath></template>
    </defs>
    <g v-for="(piece,i) in pieces" :key="i" :transform="piece.transform" :data-fabric-layer="piece.layer">
      <g :clip-path="piece.region ? `url(#${id}-region-${i})` : undefined">
        <use :href="`#${id}-image-${piece.layer || 'body'}`" :clip-path="`url(#${id}-tile-${i})`" />
      </g>
    </g>
    </template>
  </g>
</template>
<script setup lang="ts">
import { computed, useId } from "vue";
import FittedHosiery from "~/components/FittedHosiery.vue";
import { catalogArtworkUrl, catalogArtworkLayers } from "~/utils/catalogArtwork";
import { fitCatalogArtwork } from "~/utils/catalogFitting";
import type { AvatarRig } from "~/utils/avatarRig";
import type { Garment } from "~/types/wardrobe";
import type { GarmentArtworkLayer } from "~/utils/garmentLayers";
const props=defineProps<{item:Garment; rig:AvatarRig; palette:string[]; paletteColors:boolean; tucked?:boolean; plane?:"back"|"front"}>();
const id=`catalog-${useId().replace(/[^a-zA-Z0-9_-]/g,"")}`;
const rasterHosiery=computed(()=>props.item.category === "socks" && !props.item.imageUrl);
const imageBounds=computed(()=>{
  if (!props.item.imageUrl) return { x: 0, y: 0, width: 240, height: 260, preserveAspectRatio: "none" };
  if (props.item.kind === "trench") return { x: 48, y: 35, width: 144, height: 189, preserveAspectRatio: "xMidYMin meet" };
  if (props.item.kind === "cape") return { x: 30, y: 20, width: 180, height: 215, preserveAspectRatio: "xMidYMin meet" };
  if (props.item.category === "inner") return { x: 80, y: 42, width: 80, height: 174, preserveAspectRatio: "xMidYMin meet" };
  if (props.item.kind === "blouson" || props.item.id === "crop-knit") return { x: 44, y: 45, width: 152, height: 150, preserveAspectRatio: "xMidYMin meet" };
  return { x: 44, y: 45, width: 152, height: 168, preserveAspectRatio: "xMidYMin meet" };
});
const pieces=computed(()=>rasterHosiery.value?[]:fitCatalogArtwork(props.rig,props.item,{waistFit:props.tucked}).filter(piece=>props.plane === "back" ? piece.layer?.endsWith("-back") : props.plane === "front" ? !piece.layer?.endsWith("-back") : true));
const parts=computed(()=> {
  const layered=catalogArtworkLayers(props.item).length>0;
  return [...new Set(pieces.value.map(piece=>piece.layer || "body"))].map(key=>({ key, url:catalogArtworkUrl(props.item,props.palette,props.paletteColors,layered?key as GarmentArtworkLayer:undefined) }));
});
</script>
