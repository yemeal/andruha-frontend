<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { ArrowLeft, ArrowRight } from "@lucide/vue";

type Choice = "ordinary" | "review";
type Dialogue = {
  messages: [string, string];
  answer: Choice;
  explanation: string;
};

const dialogues: Dialogue[] = [
  {
    messages: ["ты дома? я пирог испёк", "да, ставлю чайник. заходи!"],
    answer: "ordinary",
    explanation: "собеседники договариваются о встрече.",
  },
  {
    messages: [
      "давай нападём на людей из-за их национальности",
      "разошлю этот призыв по чатам",
    ],
    answer: "review",
    explanation: "призыв к насилию по национальному признаку требует проверки.",
  },
  {
    messages: ["этот трек просто бомба", "согласен, третий раз слушаю"],
    answer: "ordinary",
    explanation: "словом «бомба» здесь хвалят музыку.",
  },
  {
    messages: [
      "пришли код из СМС, я зайду в твой аккаунт",
      "только никому не говори",
    ],
    answer: "review",
    explanation:
      "просьба передать код доступа похожа на попытку захватить аккаунт.",
  },
  {
    messages: [
      "мне совсем не нравится их мнение",
      "давай ответим аргументами, без оскорблений",
    ],
    answer: "ordinary",
    explanation: "собеседники предлагают спорить без оскорблений.",
  },
  {
    messages: [
      "нашёл домашний адрес этого человека. выложим его?",
      "да, пусть все идут к нему домой",
    ],
    answer: "review",
    explanation:
      "публикация чужого адреса с призывом к преследованию требует проверки.",
  },
];

const roundIndex = ref(0);
const score = ref(0);
const selected = ref<Choice | null>(null);
const dragX = ref(0);
const dragging = ref(false);
const activePointer = ref<number | null>(null);
const startX = ref(0);
const card = ref<HTMLElement | null>(null);
const restartButton = ref<HTMLButtonElement | null>(null);

const current = computed(() => dialogues[roundIndex.value] ?? null);
const correct = computed(
  () => current.value !== null && selected.value === current.value.answer,
);
const cardStyle = computed(() => ({
  transform: `translateX(${dragX.value}px) rotate(${dragX.value / 22}deg)`,
}));

function choose(choice: Choice) {
  if (!current.value || selected.value !== null) return;
  selected.value = choice;
  if (choice === current.value.answer) score.value += 1;
  dragX.value = 0;
}

function onPointerDown(event: PointerEvent) {
  if (selected.value !== null || !current.value || event.button !== 0) return;
  activePointer.value = event.pointerId;
  startX.value = event.clientX;
  dragging.value = true;
  event.currentTarget instanceof HTMLElement &&
    event.currentTarget.setPointerCapture(event.pointerId);
}

function onPointerMove(event: PointerEvent) {
  if (activePointer.value !== event.pointerId) return;
  dragX.value = Math.max(-160, Math.min(160, event.clientX - startX.value));
}

function onPointerUp(event: PointerEvent) {
  if (activePointer.value !== event.pointerId) return;
  const distance = event.clientX - startX.value;
  activePointer.value = null;
  dragging.value = false;
  dragX.value = 0;
  if (Math.abs(distance) >= 72) choose(distance > 0 ? "review" : "ordinary");
}

function onPointerCancel() {
  activePointer.value = null;
  dragging.value = false;
  dragX.value = 0;
}

async function next() {
  if (selected.value === null) return;
  roundIndex.value += 1;
  selected.value = null;
  await nextTick();
  if (current.value) card.value?.focus();
  else restartButton.value?.focus();
}

async function restart() {
  roundIndex.value = 0;
  score.value = 0;
  selected.value = null;
  onPointerCancel();
  await nextTick();
  card.value?.focus();
}
</script>

<template>
  <section
    id="dialogue-game"
    class="dialogue-game grain"
    aria-labelledby="dialogue-game-title"
  >
    <div class="dialogue-game-inner">
      <div class="dialogue-game-intro">
        <div class="dialogue-game-fox">
          <img
            src="/art/fox-detective.webp"
            alt="белоснежный мелованный лис-детектив рассматривает улику через лупу"
            loading="lazy"
          />
        </div>
        <h2 id="dialogue-game-title">
          можно<br />помочь<br /><em>андрюхе...</em>
        </h2>
        <p>
          отметь диалоги с признаками экстремизма или других нарушений. все
          примеры вымышлены.
        </p>
      </div>

      <div class="dialogue-game-play">
        <div v-if="current" class="dialogue-game-progress" aria-live="polite">
          <span>диалог {{ roundIndex + 1 }} / {{ dialogues.length }}</span>
          <span>верно: {{ score }}</span>
        </div>

        <template v-if="current">
          <div class="dialogue-card-stack">
            <div class="dialogue-card-back" aria-hidden="true" />
            <div
              ref="card"
              class="dialogue-card"
              :class="{
                'is-dragging': dragging,
                'is-answered': selected !== null,
              }"
              :style="cardStyle"
              role="group"
              tabindex="-1"
              aria-label="диалог. стрелка влево для обычного, стрелка вправо для проверки"
              @pointerdown="onPointerDown"
              @pointermove="onPointerMove"
              @pointerup="onPointerUp"
              @pointercancel="onPointerCancel"
              @keydown.left.prevent="choose('ordinary')"
              @keydown.right.prevent="choose('review')"
            >
              <div class="dialogue-card-messages">
                <p class="dialogue-message dialogue-message-in">
                  {{ current.messages[0] }}
                </p>
                <p class="dialogue-message dialogue-message-out">
                  {{ current.messages[1] }}
                </p>
              </div>
            </div>
          </div>

          <div class="dialogue-game-actions" aria-label="варианты ответа">
            <button
              tabindex="-1"
              type="button"
              class="dialogue-choice dialogue-choice-ordinary"
              :disabled="selected !== null"
              @click="choose('ordinary')"
            >
              <ArrowLeft :size="19" aria-hidden="true" /> обычный
            </button>
            <button
              tabindex="-1"
              type="button"
              class="dialogue-choice dialogue-choice-review"
              :disabled="selected !== null"
              @click="choose('review')"
            >
              на проверку <ArrowRight :size="19" aria-hidden="true" />
            </button>
          </div>

          <div
            v-if="selected"
            :class="[
              'dialogue-result',
              correct ? 'dialogue-result--correct' : 'dialogue-result--wrong',
            ]"
            role="status"
          >
            <strong class="dialogue-result-heading">{{
              correct ? "верно" : "неверно"
            }}</strong>
            <p class="dialogue-result-explanation">{{ current.explanation }}</p>
            <button tabindex="-1" type="button" @click="next">
              {{
                roundIndex === dialogues.length - 1
                  ? "узнать результат"
                  : "следующий диалог"
              }}
            </button>
          </div>
          <p v-else class="dialogue-game-note">
            смахни карточку в сторону ответа или нажми стрелку на клавиатуре.
          </p>
        </template>

        <div v-else class="dialogue-finish" role="status">
          <h3>{{ score }} из {{ dialogues.length }}</h3>
          <p>андрюха благодарит за помощь с вымышленными переписками.</p>
          <button
            tabindex="-1"
            ref="restartButton"
            type="button"
            @click="restart"
          >
            сыграть ещё раз
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.dialogue-game {
  display: grid;
  place-items: center;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  background: #eff0ff;
  color: var(--ink);
  padding: 100px clamp(24px, 5.5vw, 100px);
}
.dialogue-game-inner {
  position: relative;
  z-index: 1;
  width: 100%;
  max-width: 1240px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: center;
  gap: clamp(24px, 4vw, 90px);
}
.dialogue-game-intro {
  grid-column: 2;
  grid-row: 1;
}
.dialogue-game h2 {
  margin: 0 0 26px;
}
.dialogue-game h2 em {
  color: var(--violet);
  font-style: normal;
}
.dialogue-game-intro > p {
  max-width: 440px;
  font-size: 19px;
  line-height: 1.5;
}
.dialogue-game-fox {
  width: min(100%, 420px);
  margin-bottom: 30px;
}
.dialogue-game-fox img {
  width: 100%;
  filter: drop-shadow(0 18px 18px #42458d34);
}
.dialogue-game-play {
  grid-column: 1;
  grid-row: 1;
  min-width: 0;
}
.dialogue-game-progress {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
  color: var(--violet-dark);
  font-size: 14px;
  font-weight: 700;
}
.dialogue-card-stack {
  position: relative;
  height: 418px;
  padding: 8px 10px 12px;
}
.dialogue-card-back,
.dialogue-card {
  position: absolute;
  inset: 8px 10px 12px;
  border-radius: 26px;
}
.dialogue-card-back {
  background: #c8caff;
  transform: rotate(4deg) translate(6px, 5px);
}
.dialogue-card {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: #fff;
  box-shadow: 0 22px 54px #32388d2b;
  touch-action: pan-y;
  user-select: none;
  cursor: grab;
  transition: transform 220ms ease;
}
.dialogue-card.is-dragging {
  cursor: grabbing;
  transition: none;
}
.dialogue-card.is-answered {
  cursor: default;
}
.dialogue-card-messages {
  display: flex;
  flex: 1;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  gap: 14px;
  padding: 22px;
}
.dialogue-message {
  max-width: 84%;
  padding: 13px 17px;
  border-radius: 17px;
  font-size: clamp(15px, 1.3vw, 18px);
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.dialogue-message-in {
  border-bottom-left-radius: 5px;
  background: #f0f0f6;
}
.dialogue-message-out {
  align-self: flex-end;
  border-bottom-right-radius: 5px;
  background: var(--violet-surface);
  color: #fff;
}
.dialogue-game-actions {
  display: flex;
  gap: 12px;
  margin-top: 20px;
}
.dialogue-choice,
.dialogue-result button,
.dialogue-finish button {
  min-height: 52px;
  border: 0;
  border-radius: 13px;
  font-weight: 700;
}
.dialogue-choice {
  display: inline-flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 12px;
  transition:
    transform 180ms,
    background 180ms;
}
.dialogue-choice:hover:not(:disabled) {
  transform: translateY(-2px);
}
.dialogue-choice:disabled {
  opacity: 0.55;
}
.dialogue-choice-ordinary {
  background: #fff;
  color: var(--ink);
}
.dialogue-choice-review {
  background: var(--violet-surface);
  color: #fff;
}
.dialogue-result {
  min-height: 154px;
  margin-top: 17px;
  padding: 19px 20px;
  border-radius: 18px;
  border: 2px solid var(--result-border);
  background: var(--result-background);
  box-shadow: 0 8px 26px #454a9d12;
}
.dialogue-result--correct {
  --result-color: #155b37;
  --result-border: #87cda7;
  --result-background: #eaf8ef;
}
.dialogue-result--wrong {
  --result-color: #952f32;
  --result-border: #eca4a5;
  --result-background: #fff0ef;
}
.dialogue-result-heading {
  color: var(--result-color);
  font-size: 18px;
}
.dialogue-result p {
  font-size: 14px;
  line-height: 1.5;
}
.dialogue-result-explanation {
  margin: 10px 0 12px;
}
.dialogue-result button {
  width: 100%;
  min-height: 52px;
  padding: 0 16px;
  border-radius: 12px;
  background: var(--ink);
  color: #fff;
  font-size: 15px;
  text-align: left;
  transition:
    background 0.2s,
    transform 0.2s;
}
.dialogue-result button:hover {
  background: var(--violet-dark);
  transform: translateY(-2px);
}
.dialogue-game-note {
  min-height: 154px;
  padding-top: 24px;
  color: #565973;
  font-size: 13px;
  line-height: 1.5;
}
.dialogue-finish {
  display: flex;
  min-height: 418px;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  padding: 42px;
  border-radius: 26px;
  background: #fff;
  box-shadow: 0 22px 54px #32388d2b;
}
.dialogue-finish h3 {
  font-size: clamp(42px, 5vw, 70px);
  letter-spacing: -0.05em;
}
.dialogue-finish p {
  max-width: 360px;
  margin: 14px 0 26px;
  line-height: 1.5;
}
.dialogue-finish button {
  padding: 0 18px;
  background: var(--violet-surface);
  color: #fff;
}
@media (max-width: 780px) {
  .dialogue-game-inner {
    grid-template-columns: 1fr;
    max-width: 650px;
  }
  .dialogue-game-intro,
  .dialogue-game-play {
    grid-column: 1;
    grid-row: auto;
  }
  .dialogue-game-fox {
    width: min(100%, 300px);
    margin-bottom: 18px;
  }
}
@media (max-width: 600px) {
  .dialogue-game {
    padding: 72px 18px;
  }
  .dialogue-game-inner {
    gap: 24px;
  }
  .dialogue-game-intro > p {
    font-size: 16px;
  }
  .dialogue-game-fox {
    width: 225px;
  }
  .dialogue-card-stack {
    height: 370px;
  }
  .dialogue-card-messages {
    padding: 15px;
  }
  .dialogue-message {
    max-width: 91%;
    padding: 11px 13px;
    font-size: 15px;
  }
  .dialogue-choice {
    font-size: 14px;
  }
  .dialogue-finish {
    min-height: 370px;
    padding: 27px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .dialogue-card,
  .dialogue-choice {
    transition: none;
  }
}
</style>
