<script setup lang="ts">
import { ref, onMounted, onUnmounted } from "vue";
import { RouterLink } from "vue-router";
import type Lenis from "lenis";
import { ArrowDown, Menu } from "@lucide/vue";
import { checkSession, passSession } from "../sessionCheck";
import DialogueSwipeGame from "../components/DialogueSwipeGame.vue";
import MemeSpoiler from "../components/MemeSpoiler.vue";
import { backSwipe, mobileLayout } from "../ui/mobileNavigation";

const menuOpen = ref(false);
const menuSwipe = backSwipe(
  () => menuOpen.value,
  () => {
    menuOpen.value = false;
  },
);
const isAuthenticated = ref<boolean | null>(null);
type SnackKind = "berries" | "beetle" | "egg" | "apple";
type Snack = {
  id: string;
  kind: SnackKind;
  name: string;
  phrases: string[];
  response: string;
  positions: [number, number][];
  position: number;
  hidden: boolean;
  x?: number;
  y?: number;
  travelMs?: number;
  dragging?: boolean;
  suppressClick?: boolean;
  stealing?: boolean;
  facingRight?: boolean;
};
const snacks = ref<Snack[]>([
  {
    id: "berries-1",
    kind: "berries",
    name: "ягоды",
    phrases: ["мы не свидетели", "отпусти коллег", "нас было трое"],
    response: "ягоды требуют адвоката.",
    positions: [
      [6, 15],
      [16, 53],
      [4, 34],
    ],
    position: 0,
    hidden: false,
  },
  {
    id: "beetle-1",
    kind: "beetle",
    name: "жука",
    phrases: [
      "сейчас утащу",
      "шесть лап. ноль совести.",
      "вы ничего не видели",
    ],
    response: "жук подал жалобу в шесть инстанций.",
    positions: [
      [62, 10],
      [73, 51],
      [48, 5],
    ],
    position: 0,
    hidden: false,
  },
  {
    id: "egg-1",
    kind: "egg",
    name: "яйцо",
    phrases: [
      "я хрупкий, но дерзкий",
      "никаких омлетов",
      "без резких движений",
    ],
    response: "яйцо отказалось давать показания.",
    positions: [
      [10, 32],
      [22, 12],
      [57, 67],
    ],
    position: 0,
    hidden: false,
  },
  {
    id: "apple-1",
    kind: "apple",
    name: "яблоко",
    phrases: ["я не эмодзи", "упал по собственному желанию", "не надкусывай"],
    response: "яблоко ушло в корзину добровольно.",
    positions: [
      [63, 34],
      [47, 35],
      [12, 72],
    ],
    position: 0,
    hidden: false,
  },
  {
    id: "berries-2",
    kind: "berries",
    name: "ягоды",
    phrases: ["нас тут не было", "это всё жук", "план провалился"],
    response: "вторая партия ягод тоже молчит.",
    positions: [
      [43, 18],
      [71, 28],
      [35, 73],
    ],
    position: 0,
    hidden: false,
  },
]);
const delivered = ref(0);
const swatted = ref(0);
const stolen = ref(0);
const targetFoodId = ref<string | null>(null);
const activeSpeaker = ref("berries-1");
const phraseCycle = ref(0);
const feedback = ref("");
const board = ref<HTMLElement | null>(null);
const foxTarget = ref<HTMLElement | null>(null);
const draggingFood = ref(false);
const overFox = ref(false);
const foodNearFox = ref(false);
const foxEating = ref(false);
let lenis: Lenis | null = null;
let disposed = false;
let frame = 0;
let observer: IntersectionObserver | null = null;
let speechTimer = 0;
let feedbackTimer = 0;
let mouthTimer = 0;
const respawnTimers: number[] = [];
const moveTimers = new Map<string, number>();
let boardObserver: ResizeObserver | null = null;
let gameObserver: IntersectionObserver | null = null;
let gameActive = false;
let dragState: {
  id: string;
  pointerId: number;
  startPointerX: number;
  startPointerY: number;
  startX: number;
  startY: number;
  moved: boolean;
} | null = null;

function moveSnack(snack: Snack, travelMs = 0) {
  const field = board.value;
  const item = field?.querySelector<HTMLElement>(
    `[data-snack-id="${snack.id}"]`,
  );
  if (!field || !item) return;
  const edge = 14;
  const minY = 54;
  const maxX = Math.max(edge, field.clientWidth - item.offsetWidth - edge);
  const maxY = Math.max(minY, field.clientHeight - item.offsetHeight - edge);
  snack.travelMs = travelMs;
  snack.x = edge + Math.random() * (maxX - edge);
  snack.y = minY + Math.random() * (maxY - minY);
}
function scheduleHunt(snack: Snack, delay: number) {
  if (!gameActive) return;
  const timer = window.setTimeout(() => {
    if (!gameActive) return;
    const field = board.value;
    const beetle = field?.querySelector<HTMLElement>(
      `[data-snack-id="${snack.id}"]`,
    );
    const foods = snacks.value.filter(
      (food) =>
        food.kind !== "beetle" &&
        !food.hidden &&
        !food.dragging &&
        !food.stealing,
    );
    const food = foods[Math.floor(Math.random() * foods.length)];
    const foodElement =
      food && field?.querySelector<HTMLElement>(`[data-snack-id="${food.id}"]`);
    if (!field || !beetle || !food || !foodElement || snack.hidden) {
      scheduleHunt(snack, 900);
      return;
    }
    const fieldRect = field.getBoundingClientRect();
    const beetleRect = beetle.getBoundingClientRect();
    const foodRect = foodElement.getBoundingClientRect();
    const maxX = Math.max(14, field.clientWidth - beetle.offsetWidth - 14);
    const maxY = Math.max(54, field.clientHeight - beetle.offsetHeight - 14);
    const x = Math.min(
      maxX,
      Math.max(
        14,
        foodRect.left -
          fieldRect.left +
          foodRect.width / 2 -
          beetle.offsetWidth / 2,
      ),
    );
    const y = Math.min(
      maxY,
      Math.max(
        54,
        foodRect.top -
          fieldRect.top +
          foodRect.height / 2 -
          beetle.offsetHeight / 2,
      ),
    );
    const travelMs = 3700 + Math.random() * 1700;
    snack.facingRight = x > beetleRect.left - fieldRect.left;
    snack.travelMs = travelMs;
    snack.x = x;
    snack.y = y;
    targetFoodId.value = food.id;
    activeSpeaker.value = snack.id;
    const arrival = window.setTimeout(() => {
      if (!gameActive) return;
      if (
        !snack.hidden &&
        targetFoodId.value === food.id &&
        !food.hidden &&
        !food.dragging &&
        !food.stealing
      ) {
        const currentBeetle = beetle.getBoundingClientRect();
        const currentFood = foodElement.getBoundingClientRect();
        const distance = Math.hypot(
          currentBeetle.left +
            currentBeetle.width / 2 -
            currentFood.left -
            currentFood.width / 2,
          currentBeetle.top +
            currentBeetle.height / 2 -
            currentFood.top -
            currentFood.height / 2,
        );
        if (distance < 100) stealFood(food, snack);
      }
      targetFoodId.value = null;
      scheduleHunt(snack, 850);
    }, travelMs + 80);
    moveTimers.set(snack.id, arrival);
  }, delay);
  moveTimers.set(snack.id, timer);
}
function startDrag(event: PointerEvent, snack: Snack) {
  if (!board.value || snack.hidden || snack.stealing || snack.kind === "beetle")
    return;
  event.preventDefault();
  const item = event.currentTarget as HTMLElement;
  const itemRect = item.getBoundingClientRect();
  const boardRect = board.value.getBoundingClientRect();
  const timer = moveTimers.get(snack.id);
  if (timer !== undefined) window.clearTimeout(timer);
  moveTimers.delete(snack.id);
  snack.x = itemRect.left - boardRect.left;
  snack.y = itemRect.top - boardRect.top;
  snack.travelMs = 0;
  dragState = {
    id: snack.id,
    pointerId: event.pointerId,
    startPointerX: event.clientX,
    startPointerY: event.clientY,
    startX: snack.x,
    startY: snack.y,
    moved: false,
  };
  draggingFood.value = true;
  item.setPointerCapture(event.pointerId);
}
function dragSnack(event: PointerEvent, snack: Snack) {
  if (
    !dragState ||
    dragState.id !== snack.id ||
    dragState.pointerId !== event.pointerId ||
    !board.value
  )
    return;
  const dx = event.clientX - dragState.startPointerX;
  const dy = event.clientY - dragState.startPointerY;
  if (!dragState.moved && Math.hypot(dx, dy) < 6) return;
  dragState.moved = true;
  snack.dragging = true;
  const item = event.currentTarget as HTMLElement;
  const maxX = Math.max(14, board.value.clientWidth - item.offsetWidth - 14);
  const maxY = Math.max(54, board.value.clientHeight - item.offsetHeight - 14);
  const nextX = Math.min(maxX, Math.max(14, dragState.startX + dx));
  const nextY = Math.min(maxY, Math.max(54, dragState.startY + dy));
  snack.x = nextX;
  snack.y = nextY;
  const targetRect = foxTarget.value?.getBoundingClientRect();
  overFox.value = Boolean(
    targetRect &&
    event.clientX >= targetRect.left &&
    event.clientX <= targetRect.right &&
    event.clientY >= targetRect.top &&
    event.clientY <= targetRect.bottom,
  );
  if (targetRect) {
    const boardRect = board.value.getBoundingClientRect();
    const foodX = boardRect.left + nextX + item.offsetWidth / 2;
    const foodY = boardRect.top + nextY + item.offsetHeight / 2;
    const distance = Math.hypot(
      Math.max(targetRect.left - foodX, 0, foodX - targetRect.right),
      Math.max(targetRect.top - foodY, 0, foodY - targetRect.bottom),
    );
    foodNearFox.value = distance < 80;
  }
}
function endDrag(event: PointerEvent, snack: Snack) {
  if (
    !dragState ||
    dragState.id !== snack.id ||
    dragState.pointerId !== event.pointerId
  )
    return;
  const moved = dragState.moved;
  dragState = null;
  snack.dragging = false;
  draggingFood.value = false;
  const foxRect = foxTarget.value?.getBoundingClientRect();
  const droppedOnFox = Boolean(
    moved &&
    foxRect &&
    event.clientX >= foxRect.left &&
    event.clientX <= foxRect.right &&
    event.clientY >= foxRect.top &&
    event.clientY <= foxRect.bottom,
  );
  overFox.value = false;
  foodNearFox.value = false;
  if (moved) {
    snack.suppressClick = true;
    window.setTimeout(() => {
      snack.suppressClick = false;
    }, 0);
  }
  if (droppedOnFox) deliverFood(snack);
}

function showFeedback(message: string) {
  feedback.value = message;
  window.clearTimeout(feedbackTimer);
  feedbackTimer = window.setTimeout(() => {
    feedback.value = "";
  }, 1900);
}
function deliverFood(snack: Snack) {
  delivered.value += 1;
  snack.hidden = true;
  foxEating.value = true;
  window.clearTimeout(mouthTimer);
  mouthTimer = window.setTimeout(() => {
    foxEating.value = false;
  }, 220);
  showFeedback(snack.response);
  respawnTimers.push(
    window.setTimeout(() => {
      snack.x = undefined;
      snack.y = undefined;
      snack.travelMs = 0;
      snack.hidden = false;
    }, 950),
  );
}
function stealFood(food: Snack, beetle: Snack) {
  stolen.value += 1;
  food.stealing = true;
  food.travelMs = 360;
  food.x = beetle.x;
  food.y = beetle.y;
  showFeedback(`жук стащил ${food.name}. хлопай быстрее.`);
  respawnTimers.push(
    window.setTimeout(() => {
      food.hidden = true;
      respawnTimers.push(
        window.setTimeout(() => {
          food.x = undefined;
          food.y = undefined;
          food.travelMs = 0;
          food.stealing = false;
          food.hidden = false;
        }, 900),
      );
    }, 370),
  );
}
function swatBeetle(snack: Snack) {
  swatted.value += 1;
  snack.hidden = true;
  showFeedback("жук был предупреждён. не помогло.");
  const timer = moveTimers.get(snack.id);
  if (timer !== undefined) window.clearTimeout(timer);
  moveTimers.delete(snack.id);
  targetFoodId.value = null;
  respawnTimers.push(
    window.setTimeout(() => {
      moveSnack(snack);
      snack.hidden = false;
      if (
        gameActive &&
        !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      )
        scheduleHunt(snack, 1000);
    }, 950),
  );
}
function handleSnackClick(snack: Snack, event: MouseEvent) {
  if (snack.suppressClick) {
    snack.suppressClick = false;
    return;
  }
  if (snack.hidden || snack.stealing) return;
  if (snack.kind === "beetle") swatBeetle(snack);
  else if (event.detail === 0) deliverFood(snack);
  else showFeedback("кликом лиса не накормишь. тащи вниз.");
}
function positionFor(snack: Snack) {
  const [left, top] = snack.positions[snack.position]!;
  return {
    left: snack.x === undefined ? `${left}%` : `${snack.x}px`,
    top: snack.y === undefined ? `${top}%` : `${snack.y}px`,
    "--travel-duration": `${snack.travelMs ?? 0}ms`,
  };
}
function tick(time: number) {
  lenis?.raf(time);
  frame = requestAnimationFrame(tick);
}
onMounted(() => {
  checkSession()
    .then((user) => {
      if (disposed) return;
      if (user) passSession(user);
      isAuthenticated.value = !!user;
    })
    .catch(() => {
      isAuthenticated.value = false;
    });
  const beetle = snacks.value.find((snack) => snack.kind === "beetle");
  if (beetle) moveSnack(beetle);
  if (board.value) {
    gameObserver = new IntersectionObserver(
      (entries) => {
        const visible = entries[0]?.isIntersecting ?? false;
        if (visible === gameActive) return;
        gameActive = visible;
        if (
          visible &&
          beetle &&
          !beetle.hidden &&
          !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ) {
          scheduleHunt(beetle, 1200);
        } else if (!visible && beetle) {
          const timer = moveTimers.get(beetle.id);
          if (timer !== undefined) window.clearTimeout(timer);
          moveTimers.delete(beetle.id);
          targetFoodId.value = null;
          beetle.travelMs = 0;
          const rect = board.value?.getBoundingClientRect();
          const element = board.value?.querySelector<HTMLElement>(
            `[data-snack-id="${beetle.id}"]`,
          );
          if (rect && element) {
            const itemRect = element.getBoundingClientRect();
            beetle.x = itemRect.left - rect.left;
            beetle.y = itemRect.top - rect.top;
          }
        }
      },
      { threshold: 0.15 },
    );
    gameObserver.observe(board.value);
    boardObserver = new ResizeObserver(() => {
      if (beetle) moveSnack(beetle);
      for (const snack of snacks.value) {
        if (
          snack.kind === "beetle" ||
          snack.x === undefined ||
          snack.y === undefined ||
          !board.value
        )
          continue;
        const item = board.value.querySelector<HTMLElement>(
          `[data-snack-id="${snack.id}"]`,
        );
        if (!item) continue;
        snack.x = Math.min(
          snack.x,
          Math.max(14, board.value.clientWidth - item.offsetWidth - 14),
        );
        snack.y = Math.min(
          snack.y,
          Math.max(54, board.value.clientHeight - item.offsetHeight - 14),
        );
      }
    });
    boardObserver.observe(board.value);
  }
  speechTimer = window.setInterval(() => {
    if (!gameActive || document.hidden) return;
    const index = snacks.value.findIndex(
      (snack) => snack.id === activeSpeaker.value,
    );
    activeSpeaker.value = snacks.value[(index + 1) % snacks.value.length]!.id;
    phraseCycle.value += 1;
  }, 2800);
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    if (!mobileLayout.matches && window.matchMedia("(pointer: fine)").matches) {
      void import("lenis")
        .then(({ default: Lenis }) => {
          if (disposed) return;
          lenis = new Lenis({
            duration: 1.18,
            smoothWheel: true,
            wheelMultiplier: 0.85,
          });
          frame = requestAnimationFrame(tick);
        })
        .catch(() => {
          /* Оставляем нативную прокрутку. */
        });
    }
    observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer?.unobserve(entry.target);
          }
        }),
      { threshold: 0.16 },
    );
    document
      .querySelectorAll(".reveal")
      .forEach((node) => observer?.observe(node));
  }
});
onUnmounted(() => {
  disposed = true;
  moveTimers.forEach(window.clearTimeout);
  boardObserver?.disconnect();
  gameObserver?.disconnect();
  window.clearInterval(speechTimer);
  window.clearTimeout(feedbackTimer);
  window.clearTimeout(mouthTimer);
  respawnTimers.forEach(window.clearTimeout);
  cancelAnimationFrame(frame);
  lenis?.destroy();
  observer?.disconnect();
});
</script>

<template>
  <main class="landing" v-on="menuSwipe">
    <section class="hero grain" aria-labelledby="hero-title">
      <header class="site-header">
        <RouterLink
          tabindex="-1"
          class="brand brand-light"
          to="/"
          aria-label="андрюха, главная страница"
          >андрюха<span class="brand-dot">.</span></RouterLink
        >
        <nav :class="['site-links', { open: menuOpen }]" aria-label="навигация">
          <a tabindex="-1" href="#feeling" @click="menuOpen = false">мемы</a>
          <a tabindex="-1" href="#dialogue-game" @click="menuOpen = false"
            >разобрать диалоги</a
          >
          <a tabindex="-1" href="#grove" @click="menuOpen = false"
            >лисий ужин</a
          >
        </nav>
        <div class="header-actions">
          <div v-if="isAuthenticated === false" class="header-guest-actions">
            <RouterLink tabindex="-1" class="header-login" to="/login"
              >вход</RouterLink
            >
            <RouterLink tabindex="-1" class="header-register" to="/register"
              >регистрация</RouterLink
            >
          </div>
          <RouterLink
            tabindex="-1"
            v-else-if="isAuthenticated"
            class="header-register"
            to="/app"
            :replace="mobileLayout.matches"
            ><span class="header-chats-full">перейти к чатам</span
            ><span class="header-chats-short">к чатам</span></RouterLink
          ><button
            tabindex="-1"
            class="mobile-menu"
            aria-label="открыть меню"
            :aria-expanded="menuOpen"
            @click="menuOpen = !menuOpen"
          >
            <Menu :size="24" />
          </button>
        </div>
      </header>
      <div class="hero-stage">
        <div class="hero-copy">
          <h1 id="hero-title">ловит даже<br /><span>на парковке</span></h1>
          <p class="hero-lede">с Андрюхой вы не будете одиноки</p>
          <div class="hero-cta">
            <RouterLink
              tabindex="-1"
              v-if="isAuthenticated !== null"
              class="primary-cta"
              :replace="isAuthenticated && mobileLayout.matches"
              :to="isAuthenticated ? '/app' : '/register'"
              >{{
                isAuthenticated ? "перейти к чатам" : "зарегистрироваться"
              }}</RouterLink
            >
          </div>
        </div>
        <div class="hero-art">
          <div class="orbit orbit-one" />
          <div class="orbit orbit-two" />
          <picture>
            <source
              media="(max-width: 430px)"
              srcset="/art/fox-hero-720.webp"
            />
            <img
              src="/art/fox-hero.webp"
              srcset="/art/fox-hero-720.webp 720w, /art/fox-hero.webp 1254w"
              sizes="(max-width: 780px) 550px, (max-width: 1150px) 68vw, min(57vw, 930px)"
              width="1254"
              height="1254"
              fetchpriority="high"
              alt="белоснежный мелованный лис сидит с хвостом позади туловища"
              class="hero-fox"
            />
          </picture>
          <div class="fox-note">я не подслушиваю. ну... почти)</div>
        </div>
        <a tabindex="-1" class="scroll-cue" href="#feeling"
          >к мемам <ArrowDown :size="17" aria-hidden="true"
        /></a>
      </div>
    </section>
    <section
      id="feeling"
      class="feeling-section"
      aria-labelledby="feeling-title"
    >
      <div class="feeling-main">
        <div class="feeling-copy">
          <h2 id="feeling-title">
            можно<br />скинуть<br /><span>мем...</span>
            <small>(желательно смешной)</small>
          </h2>
          <div class="feeling-aside">
            <p>
              контекст можно прислать потом. или вообще никогда — тут как
              пойдёт.
            </p>
          </div>
        </div>
        <div class="meme-position meme-position--yurt">
          <MemeSpoiler
            src="/art/meme-yurt.webp"
            label="мем с юртой"
            alt="Мем: «Погоди, мне надо обдумать это в своей пиздатой адидас Y-3 юрте»."
          />
        </div>
        <div class="meme-position meme-position--reaction">
          <MemeSpoiler
            src="/art/meme-reaction.webp"
            label="мем с невозмутимым взглядом"
            alt="Мем: женщина в шляпе смотрит с невозмутимым выражением лица."
          />
        </div>
        <div class="meme-position meme-position--think">
          <MemeSpoiler
            src="/art/meme-think.webp"
            label="мем «думайте»"
            alt="Мем: памятник перед зданием с подписью «думайте»."
          />
        </div>
      </div>
      <div class="floating-messages" aria-hidden="true">
        <span class="floating-bubble bubble-one">ты это видел?</span
        ><span class="floating-bubble bubble-two">удаляй</span
        ><span class="floating-bubble bubble-three">поздно.</span>
      </div>
    </section>
    <DialogueSwipeGame />
    <section id="grove" class="pond-section" aria-labelledby="pond-title">
      <div class="pond-heading reveal">
        <h2 id="pond-title">можно<br />накормить<br /><em>андрюху...</em></h2>
        <p>
          андрюха долго следил за твоими переписками и очень проголодался.
          накорми его всякой всячиной, да следи, чтобы жук-навозник её не утащил
          (хлопни его как следует).
        </p>
        <p class="game-hint" role="status">
          лису: {{ delivered }} · жуков: {{ swatted }} · украдено: {{ stolen }}
        </p>
      </div>
      <div
        ref="board"
        class="pond grain"
        aria-label="мини-игра: передай еду лису и хлопни жука"
      >
        <button
          tabindex="-1"
          v-for="snack in snacks"
          :key="snack.id"
          :class="[
            'game-snack',
            `snack-${snack.kind}`,
            { 'snack-hidden': snack.hidden },
            { 'is-dragging': snack.dragging },
            { 'snack-targeted': targetFoodId === snack.id },
            { 'snack-stealing': snack.stealing },
            { 'facing-right': snack.facingRight },
          ]"
          :style="positionFor(snack)"
          :data-snack-id="snack.id"
          :aria-label="
            snack.kind === 'beetle'
              ? 'хлопнуть жука'
              : `дать ${snack.name} лису`
          "
          :disabled="snack.hidden || snack.stealing"
          @mouseenter="activeSpeaker = snack.id"
          @focus="activeSpeaker = snack.id"
          @pointerdown="startDrag($event, snack)"
          @pointermove="dragSnack($event, snack)"
          @pointerup="endDrag($event, snack)"
          @pointercancel="endDrag($event, snack)"
          @dragstart.prevent
          @click="handleSnackClick(snack, $event)"
        >
          <span
            v-if="activeSpeaker === snack.id && !snack.hidden"
            class="snack-speech"
            aria-hidden="true"
            >{{ snack.phrases[phraseCycle % snack.phrases.length] }}</span
          >
          <span class="snack-art">
            <template v-if="snack.kind === 'beetle'">
              <img
                class="beetle-frame beetle-frame-one"
                src="/art/snack-beetle-1.webp"
                alt=""
                draggable="false"
                loading="lazy"
                fetchpriority="low"
              />
              <img
                class="beetle-frame beetle-frame-two"
                src="/art/snack-beetle-2.webp"
                alt=""
                draggable="false"
                loading="lazy"
                fetchpriority="low"
              />
              <img
                class="beetle-frame beetle-frame-three"
                src="/art/snack-beetle-3.webp"
                alt=""
                draggable="false"
                loading="lazy"
                fetchpriority="low"
              />
            </template>
            <img
              v-else
              :src="`/art/snack-${snack.kind}.webp`"
              alt=""
              draggable="false"
              loading="lazy"
              fetchpriority="low"
            />
          </span>
        </button>
        <div
          ref="foxTarget"
          :class="[
            'fox-target',
            {
              'fox-target-ready': draggingFood,
              'fox-target-over': overFox,
              'fox-target-hungry': foodNearFox || foxEating,
            },
          ]"
          aria-label="лис ждёт еду здесь"
        >
          <img
            class="fox-sprite-idle"
            src="/art/fox-front.webp"
            alt="белоснежный лис ждёт угощения"
            loading="lazy"
            fetchpriority="low"
          />
          <img
            class="fox-sprite-open"
            src="/art/fox-front-open.webp"
            alt=""
            aria-hidden="true"
            loading="lazy"
            fetchpriority="low"
          />
        </div>
        <div v-if="feedback" class="game-feedback" role="status">
          {{ feedback }}
        </div>
      </div>
    </section>
    <section class="closing-section grain" aria-labelledby="closing-title">
      <div class="closing-inner">
        <div class="closing-copy">
          <h2 id="closing-title">всё, пора<br />писать.</h2>
          <RouterLink
            tabindex="-1"
            v-if="isAuthenticated !== null"
            class="closing-button"
            :replace="isAuthenticated && mobileLayout.matches"
            :to="isAuthenticated ? '/app' : '/register'"
            >{{
              isAuthenticated ? "перейти к чатам" : "зарегистрироваться"
            }}</RouterLink
          >
        </div>
        <img
          class="closing-fox"
          src="/art/fox-sleeping.webp"
          width="840"
          height="840"
          alt="андрюха свернулся клубком и отдыхает"
          loading="lazy"
          fetchpriority="low"
        />
      </div>
    </section>
    <footer class="landing-footer">
      <RouterLink tabindex="-1" class="brand" to="/"
        >андрюха<span class="brand-dot">.</span></RouterLink
      >
      <span class="footer-note">тут можно без повода.</span>
      <span>© {{ new Date().getFullYear() }} андрюха</span>
    </footer>
  </main>
</template>
