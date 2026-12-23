import { nextTick, shallowRef } from "vue";

export function useProfilePhotoViewer() {
  const photoViewer = shallowRef<{
    url: string;
    thumbnail: HTMLImageElement;
    origin: HTMLElement;
  }>();

  function openPhoto(origin: HTMLElement) {
    const thumbnail = origin.querySelector<HTMLImageElement>(
      ".chat-avatar img.photo-ready",
    );
    if (!thumbnail?.complete || !thumbnail.naturalWidth) return false;
    photoViewer.value = {
      url: thumbnail.currentSrc || thumbnail.src,
      thumbnail,
      origin,
    };
    return true;
  }

  function closePhoto() {
    const origin = photoViewer.value?.origin;
    photoViewer.value = undefined;
    void nextTick(() => {
      if (origin?.isConnected) origin.focus({ preventScroll: true });
    });
  }

  return { photoViewer, openPhoto, closePhoto };
}
