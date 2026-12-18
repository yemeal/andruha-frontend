import { shallowRef } from "vue";
import { motionMilliseconds } from "./motion";

// Останавливаем беззвучные превью, пока открыт просмотр вложения или ссылки.
export const activeViewer = shallowRef<HTMLDialogElement>();

// Масштаб одинаков по обеим осям. В мозаике часть исходного кадра
// скрыта за границами ячейки, поэтому отдельно меняем область обрезки.
function thumbnailFrame(tile: HTMLElement, target: DOMRect) {
  const box = tile.getBoundingClientRect();
  if (!box.width || !box.height || !target.width || !target.height) return;
  const album = tile.parentElement!;
  const single =
    album.classList.contains("single") ||
    getComputedStyle(tile).objectFit === "contain";
  const fit = single ? Math.min : Math.max;
  const scale = fit(box.width / target.width, box.height / target.height);
  const x = box.left + box.width / 2 - target.left - target.width / 2;
  const y = box.top + box.height / 2 - target.top - target.height / 2;
  const insetX = Math.max(0, (target.width - box.width / scale) / 2);
  const insetY = Math.max(0, (target.height - box.height / scale) / 2);
  // В группе с подписью автора скруглена сама мозаика, в остальных
  // сообщениях контур задаёт внешняя граница сообщения.
  const outline =
    tile instanceof HTMLImageElement
      ? tile
      : (tile.closest(".shared-grid") ??
        (parseFloat(getComputedStyle(album).borderTopLeftRadius)
          ? album
          : (tile.closest(".album-bubble") ?? album)));
  const bounds = outline.getBoundingClientRect();
  const style = getComputedStyle(outline);
  const corner = (dx: number, dy: number, radius: string) =>
    Math.abs(dx) < 1 && Math.abs(dy) < 1
      ? parseFloat(radius) / scale + "px"
      : "0px";
  const radii = [
    corner(
      box.left - bounds.left,
      box.top - bounds.top,
      style.borderTopLeftRadius,
    ),
    corner(
      box.right - bounds.right,
      box.top - bounds.top,
      style.borderTopRightRadius,
    ),
    corner(
      box.right - bounds.right,
      box.bottom - bounds.bottom,
      style.borderBottomRightRadius,
    ),
    corner(
      box.left - bounds.left,
      box.bottom - bounds.bottom,
      style.borderBottomLeftRadius,
    ),
  ].join(" ");
  return {
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
    clipPath: `inset(${insetY}px ${insetX}px round ${radii})`,
    // В конце сворачивания миниатюра под окном уже должна быть видна.
    opacity: 0,
  };
}

export function mediaMotionEnabled() {
  return (
    !document.hidden &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
    typeof Element.prototype.animate === "function"
  );
}

// Беззвучное превью могло дойти до середины ролика. На время перехода
// совмещаем его последний кадр с видео, которое запускается с начала.
function capturePreview(tile: HTMLElement, frame: HTMLElement) {
  const preview = tile.querySelector("video");
  const canvas = frame.querySelector("canvas");
  if (
    !canvas ||
    !preview ||
    preview.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
  )
    return;
  const context = canvas.getContext("2d");
  if (!context) return;
  canvas.width = Math.min(
    preview.videoWidth,
    Math.max(tile.clientWidth, frame.clientWidth),
  );
  canvas.height = Math.round(
    (canvas.width * preview.videoHeight) / preview.videoWidth,
  );
  context.drawImage(preview, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function animateMedia(
  dialog: HTMLDialogElement,
  tile: HTMLElement | undefined,
  opening: boolean,
  finish: () => void,
) {
  if (!mediaMotionEnabled()) return;
  const frame = dialog.querySelector<HTMLElement>(
    ".photo-stage > img, .video-player, .photo-stage > .ui-skeleton",
  );
  const style = getComputedStyle(dialog);
  const duration = motionMilliseconds(
    style,
    opening ? "--chat-motion-page" : "--chat-motion-dialog",
  );
  if (!duration) return;
  const small =
    tile && frame && thumbnailFrame(tile, frame.getBoundingClientRect());
  if (!small && opening) return;
  const preview =
    small && tile && frame ? capturePreview(tile, frame) : undefined;
  const easing = style
    .getPropertyValue(opening ? "--chat-motion-spring" : "--chat-motion-ease")
    .trim();
  const animations: Animation[] = [];
  function run(element: Element, frames: Keyframe[], id: string) {
    const animation = element.animate(opening ? frames : frames.reverse(), {
      id,
      duration,
      easing,
      fill: "both",
    });
    animations.push(animation);
    return animation;
  }
  const motion =
    small && frame
      ? run(
          frame,
          [
            small,
            {
              transform: "translate(0px, 0px) scale(1)",
              clipPath: "inset(0px 0px round 0px)",
              opacity: 1,
            },
          ],
          "media-zoom",
        )
      : run(dialog, [{ opacity: 0 }, { opacity: style.opacity }], "media-fade");
  if (preview)
    run(
      preview,
      [{ opacity: 1 }, { opacity: 0 }, { opacity: 0 }],
      "media-preview",
    );
  if (small) {
    run(
      dialog,
      [
        { backgroundColor: "transparent" },
        { backgroundColor: style.backgroundColor },
      ],
      "media-backdrop",
    );
    for (const control of dialog.querySelectorAll(
      "header, footer, .video-controls",
    )) {
      const opacity = getComputedStyle(control).opacity;
      run(
        control,
        [{ opacity: 0 }, { opacity: 0 }, { opacity }],
        "media-controls",
      );
    }
  }
  function cancel() {
    motion.onfinish = null;
    for (const animation of animations) animation.cancel();
    if (preview) preview.width = preview.height = 0;
  }
  motion.onfinish = () => {
    finish();
    cancel();
  };
  return {
    cancel,
    reverse() {
      for (const animation of animations) animation.reverse();
    },
  };
}
