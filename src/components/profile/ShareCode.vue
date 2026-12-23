<script setup>
import { ref, computed } from "vue";
import {
  ChevronRight,
  Copy,
  Download,
  Link,
  Palette,
  Share2,
  LockKeyhole,
} from "@lucide/vue";
import QrArt from "./QrArt.vue";
import Section from "./Section.vue";
const props = defineProps({ person: Object, link: String, settings: Object });
const emit = defineEmits(["visit", "notify", "copy"]);
const preview = ref();
const fileName = computed(() => "andruha-" + props.person.nick + ".png");
const canShare =
  !!navigator.share &&
  !!navigator.canShare?.({
    files: [new File([""], "profile.png", { type: "image/png" })],
  });
function download(blob) {
  const a = document.createElement("a");
  a.download = fileName.value;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function save() {
  try {
    download(await preview.value.png());
  } catch {
    emit("notify", "не удалось сохранить qr-код", true);
  }
}
async function copyCode() {
  try {
    if (!window.ClipboardItem || !navigator.clipboard?.write) throw Error();
    await navigator.clipboard.write([
      new ClipboardItem({ "image/png": preview.value.png() }),
    ]);
    emit("notify", "qr-код скопирован");
  } catch {
    emit("notify", "не удалось скопировать. сохрани qr-код как картинку", true);
  }
}
async function share() {
  if (!canShare) return save();
  try {
    const file = new File([await preview.value.png()], fileName.value, {
      type: "image/png",
    });
    await navigator.share({
      files: [file],
      title: "@" + props.person.nick,
      text: props.link,
    });
  } catch (err) {
    if (err.name !== "AbortError")
      emit("notify", "не удалось поделиться. сохрани картинку", true);
  }
}
</script>
<template>
  <div class="body-stack qr-stack" v-if="link">
    <QrArt
      ref="preview"
      :nick="person.nick"
      :link="link"
      :settings="settings"
    />
    <Section class="qr-actions">
      <button
        class="row"
        data-profile-focus="qrstyle"
        @click="emit('visit', 'qrstyle')"
      >
        <Palette /><span>изменить фон</span><ChevronRight class="chevron" />
      </button>
      <button class="row" @click="copyCode">
        <Copy /><span>скопировать qr-код</span>
      </button>
      <button class="row" @click="emit('copy', link, 'ссылка скопирована')">
        <Link /><span>скопировать ссылку</span>
      </button>
      <button class="row" v-if="canShare" @click="save">
        <Download /><span>сохранить картинку</span>
      </button>
    </Section>
    <footer class="action-dock">
      <button data-ui-button="primary" class="primary" @click="share">
        <Share2 v-if="canShare" /><Download v-else />{{
          canShare ? "поделиться" : "сохранить qr-код"
        }}
      </button>
    </footer>
  </div>
  <div class="body-stack" v-else>
    <Section class="qr-unavailable">
      <LockKeyhole />
      <h2>поиск по нику выключен</h2>
      <p class="hint">
        чтобы тебе могли написать по qr-коду, разреши поиск по нику в
        приватности.
      </p>
      <button
        data-ui-button="primary"
        class="primary"
        @click="emit('visit', 'privacy')"
        data-profile-focus="privacy"
      >
        открыть приватность
      </button>
    </Section>
  </div>
</template>
