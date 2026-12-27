<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { TextAlignStart } from "@lucide/vue";
import { linkParts } from "../../messaging/links";
import Section from "./Section.vue";

const props = defineProps<{ text: string }>();
const expanded = ref(false);
const clipped = ref(false);
const content = ref<HTMLElement>();
const parts = computed(() => linkParts(props.text));
watch(
  () => props.text,
  () => {
    expanded.value = false;
  },
);
watch(
  [content, () => props.text],
  ([node], _, cleanup) => {
    if (!node) return;
    const measure = () => {
      clipped.value =
        node.scrollHeight >
        3 * parseFloat(getComputedStyle(node).lineHeight) + 1;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    cleanup(() => observer.disconnect());
  },
  { flush: "post" },
);
</script>

<template>
  <Section class="details profile-information group-description" animate-height>
    <div class="detail public-bio">
      <TextAlignStart aria-hidden="true" />
      <span>
        <small>о группе</small>
        <span ref="content" class="bio" :class="{ collapsed: !expanded }"
          ><template v-for="(part, i) in parts" :key="i"
            ><a
              v-if="part.url"
              :href="part.url.href"
              target="_blank"
              rel="noopener noreferrer"
              >{{ part.text }}</a
            ><template v-else>{{ part.text }}</template></template
          ></span
        >
        <button
          v-if="clipped"
          type="button"
          class="description-toggle"
          :aria-expanded="expanded"
          @click="expanded = !expanded"
        >
          {{ expanded ? "свернуть" : "ещё" }}
        </button>
      </span>
    </div>
  </Section>
</template>
<style scoped>
.profile-pane .group-description {
  margin: 0 0 var(--gutter);
  width: 100%;
}
.group-description .bio {
  display: block;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  user-select: text;
  -webkit-user-select: text;
}
.group-description .bio.collapsed {
  max-height: 4.5em;
  overflow: hidden;
}
.group-description a,
.description-toggle {
  color: var(--violet-dark);
}
.description-toggle {
  display: block;
  background: none;
  border: 0;
  padding: 4px 12px 4px 0;
  font: inherit;
  font-weight: 600;
  min-height: 36px;
}
</style>
