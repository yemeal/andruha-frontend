import { createApp, h, ref } from "vue";
import "./mention-demo.js";
import "./loading-demo.js";
import {
  failedFrame,
  loadFrame,
  mediaFrame,
  releaseFrame,
} from "../../src/messaging/mediaFrame";

// Автономный пример для дизайн-бука. В приложении эти копии создаёт Object Storage.
const host = document.querySelector("#media-demo-viewer");
const demo = document.querySelector(".media-example");
let opened = false;

async function show(tile) {
  if (opened) return;
  opened = true;
  const image = tile.querySelector("img");
  const size = Number(tile.dataset.size);
  const delay = document.querySelector("[name=media-delay]:checked").value;
  const controller = new AbortController();
  const { signal } = controller;
  const { default: MediaViewer } =
    await import("../../src/components/MediaViewer.vue");
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  canvas.getContext("2d").drawImage(image, 0, 0, size, size);
  const poster = canvas.toDataURL("image/webp", 0.8);
  const source = await (await fetch(image.src)).blob();
  const frame = ref(
    mediaFrame({
      objectId: "demo",
      mediaType: source.type,
      fileName: image.alt + ".webp",
      sizeBytes: source.size,
    }),
  );
  let timer;
  async function load(first) {
    await loadFrame(
      frame.value,
      async (_dialog, _message, _object, _signal, _variant, onSource) => {
        onSource?.("network");
        await new Promise((resolve) => {
          timer = setTimeout(resolve, first ? Number(delay) || 1400 : 800);
          signal.addEventListener("abort", resolve, { once: true });
        });
        if (first && delay === "error") throw new Error("демо");
        return source;
      },
      "book",
      "demo",
      signal,
    );
  }
  const viewer = createApp({
    setup: () => () =>
      h(
        MediaViewer,
        {
          kind: frame.value.kind,
          attachment: frame.value,
          thumbnail: tile,
          poster,
          onRetry: () => load(false),
          onError: () => failedFrame(frame.value),
          onClosed() {
            clearTimeout(timer);
            controller.abort();
            viewer.unmount();
            releaseFrame(frame.value);
            opened = false;
            tile.focus({ preventScroll: true });
          },
        },
        {
          footer: () =>
            h(
              "span",
              { role: "status" },
              frame.value.error
                ? "не удалось загрузить оригинал"
                : frame.value.url
                  ? "оригинал · " + image.naturalWidth + " px"
                  : (size === 320 ? "thumbnail" : "preview") +
                    " · " +
                    size +
                    " px · загружаем оригинал…",
            ),
        },
      ),
  });
  void load(true);
  viewer.mount(host);
}

for (const tile of demo.querySelectorAll("button[data-size]")) {
  tile.addEventListener("click", () =>
    show(tile).catch(() => {
      opened = false;
      host.textContent = "не удалось открыть пример";
    }),
  );
}

function loadChatExample() {
  if (location.hash === "#components") void import("./chat-demo.js");
}
window.addEventListener("hashchange", loadChatExample);
loadChatExample();
