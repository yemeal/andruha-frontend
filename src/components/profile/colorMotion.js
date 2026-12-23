import { nextTick } from "vue";

// Анимируем область цвета, не трансформируя всю страницу и закреплённые кнопки.
export function colorMotion(editor) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const ease = "cubic-bezier(.33,.07,.2,1)";
  let key,
    from,
    scrollTop = 0;
  function swatch() {
    return editor.value
      ?.querySelector(
        '.banner-options:not([inert]) [data-pick="' + key + '"] .custom-sample',
      )
      ?.getBoundingClientRect();
  }
  function remember(value) {
    key = value;
    from = swatch();
    scrollTop = editor.value.closest(".screen-content").scrollTop;
  }
  function morph(el, opening) {
    const plane = el.querySelector(".color-plane");
    const box = plane.getBoundingClientRect();
    const dot = opening ? from : swatch();
    const radius = 13;
    const clamp = (n, limit) => Math.max(radius, Math.min(limit - radius, n));
    const x = clamp(
      dot ? dot.left + dot.width / 2 - box.left : box.width / 2,
      box.width,
    );
    const cy = dot ? dot.top + dot.height / 2 - box.top : box.height;
    const y = clamp(cy, box.height);
    const duration = opening ? 370 : 295;
    const clip =
      "inset(" +
      [y - radius, box.width - x - radius, box.height - y - radius, x - radius]
        .map((v) => v + "px")
        .join(" ") +
      " round 22px)";
    const delta = cy - y;
    const frames = [
      {
        clipPath: clip,
        transform: "translateY(" + delta + "px)",
        opacity: 0.68,
      },
      {
        clipPath: "inset(0px 0px 0px 0px round 20px)",
        transform: "translateY(0px)",
        opacity: 1,
      },
    ];
    const flow = opening ? frames : frames.reverse();
    const mask = plane.animate(flow, { duration, easing: ease, fill: "both" });
    for (const element of el.querySelectorAll(
      "h2,.spectrum,.hex-value,.ui-field-error",
    )) {
      const resting = { opacity: 1, transform: "translateY(0px)" };
      const hidden = { opacity: 0, transform: "translateY(6px)" };
      element.animate(opening ? [hidden, resting] : [resting, hidden], {
        duration: opening ? 235 : 135,
        delay: opening ? 88 : 0,
        easing: ease,
        fill: opening ? "backwards" : "both",
      });
    }
    return mask;
  }
  function enter(el, done) {
    const isPicker = el.classList.contains("color-editor");
    if (!isPicker)
      editor.value.closest(".screen-content").scrollTop = scrollTop;
    if (reduced.matches || !el.animate) {
      done();
      return;
    }
    const anim = isPicker
      ? morph(el, true)
      : el.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 225,
          delay: 74,
          easing: ease,
          fill: "backwards",
        });
    anim.finished.then(() => {
      done();
      anim.cancel();
    }, done);
  }
  function leave(el, done) {
    if (reduced.matches || !el.animate) {
      done();
      return;
    }
    el.inert = true;
    const { offsetTop, offsetLeft, offsetWidth, offsetHeight } = el;
    Object.assign(el.style, {
      position: "absolute",
      top: offsetTop + "px",
      left: offsetLeft + "px",
      width: offsetWidth + "px",
      height: offsetHeight + "px",
      marginInline: "0",
      pointerEvents: "none",
    });
    const isPicker = el.classList.contains("color-editor");
    if (isPicker) el.style.zIndex = 2;
    nextTick(() => {
      if (!el.isConnected) {
        done();
        return;
      }
      const anim = isPicker
        ? morph(el, false)
        : el.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 164,
            easing: ease,
            fill: "both",
          });
      anim.finished.then(done, done);
    });
  }
  return { enter, leave, remember };
}
