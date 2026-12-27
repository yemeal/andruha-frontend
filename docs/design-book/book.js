// Ключ, название, семейство, детали снимка, исходник.
const shots = [
  [
    "chat",
    "переписка группы",
    "чаты",
    "Боковая навигация, список чатов, шапка, история и композер. Десктоп, светлая тема.",
    "pages/Messenger.vue:1961",
  ],
  [
    "profile",
    "мой профиль",
    "окна",
    "Сегмент темы, имя, ник, описание, сохранение и выход.",
    "pages/Messenger.vue:2791",
  ],
  [
    "new-chat",
    "новый личный чат",
    "окна",
    "Переключатель режима, поле адресата и строки доступных людей.",
    "components/NewChatDialog.vue:236",
  ],
  [
    "create-group",
    "создание группы",
    "окна",
    "Название, аватар группы, выбранный участник, список и основное действие.",
    "components/NewChatDialog.vue:264",
  ],
  [
    "group-error",
    "ошибка названия группы",
    "состояния",
    "Попытка создать группу с пустым названием переводит фокус к полю и выводит текст ошибки.",
    "components/NewChatDialog.vue:282",
  ],
  [
    "saved-search",
    "поиск в избранном",
    "окна",
    "Запрос по истории, выделенное совпадение и время сообщения в списке результатов.",
    "components/SavedSearchDialog.vue:109",
  ],
  [
    "group-panel",
    "панель группы",
    "панели",
    "Шапка и описание. Список людей открывается первым, материалы загружаются при выборе вкладки.",
    "components/ChatInfoPanel.vue:387",
  ],
  [
    "member",
    "карточка участника",
    "панели",
    "Профиль автора сообщения. Нажатие на человека в составе группы сразу открывает личный чат.",
    "components/ChatInfoPanel.vue:565",
  ],
  [
    "group-settings",
    "настройки группы",
    "панели",
    "Участники меняют название. Владелец также редактирует фото, баннер и описание.",
    "components/profile/GroupEditor.vue:108",
  ],
  [
    "invite",
    "добавление участника",
    "панели",
    "Поле с префиксом @, кнопка поиска и заголовок панели.",
    "components/ProfileLookup.vue:36",
  ],
  [
    "lookup",
    "результат поиска профиля",
    "панели",
    "В этом примере найденный пользователь уже входит в группу.",
    "components/ProfileLookup.vue:58",
  ],
  [
    "transfer",
    "меню участника",
    "панели",
    "Правый клик или долгое нажатие. Исключение и передача владения требуют подтверждения.",
    "components/useMemberMenu.ts:34",
  ],
  [
    "group-confirm",
    "подтверждение в группе",
    "окна",
    "Пример исключения участника. Тот же шаблон обслуживает выход и передачу владения.",
    "components/ChatInfoPanel.vue:533",
  ],
  [
    "actions",
    "меню сообщения",
    "окна",
    "Правка, копирование, сведения о прочтении и удаление. Открыто на собственном сообщении в группе.",
    "pages/Messenger.vue:2587",
  ],
  [
    "readers",
    "кто прочитал",
    "окна",
    "Окно читателей с аватаром и закрытием.",
    "pages/Messenger.vue:2641",
  ],
  [
    "delete",
    "удаление сообщения",
    "окна",
    "Подтверждение, отмена и опасное действие.",
    "pages/Messenger.vue:2692",
  ],
  [
    "sidebar-header",
    "поиск по чатам",
    "поля",
    "Клик: контейнер поля получает сплошной сиреневый контур толщиной 2 px.",
    "styles.css:1284",
  ],
  [
    "profile-focus",
    "имя в профиле",
    "поля",
    "После клика у поля одновременно окрашиваются граница и контур. Высота 47 px на десктопе.",
    "styles.css:2453",
  ],
  [
    "auth-focus",
    "почта при входе",
    "поля",
    "После клика видна обводка 2 px. Высота поля 55 px.",
    "styles.css:956",
  ],
  [
    "switch",
    "переключатель темы",
    "поля",
    "Существующий SegmentedControl. Стеклянный выбранный сегмент служит образцом материала.",
    "components/SegmentedControl.vue:33",
  ],
  [
    "composer",
    "композер сообщения",
    "поля",
    "При клике меняется граница композера. Здесь кнопка отправки недоступна, поскольку поле пустое.",
    "styles.css:2193",
  ],
  [
    "editing",
    "композер правки",
    "поля",
    "Исходная цитата, многострочный ввод, отмена и сохранение.",
    "pages/Messenger.vue:2460",
  ],
  [
    "sidebar",
    "список диалогов",
    "чаты",
    "Избранное, группа и личный чат. Аватары, превью и время.",
    "pages/Messenger.vue:2089",
  ],
  [
    "bubbles",
    "сообщения и квитанции",
    "чаты",
    "Входящие и исходящие, имя автора, инициалы, время и отметки отправки.",
    "pages/Messenger.vue:2274",
  ],
  [
    "search-context",
    "возврат из поиска",
    "чаты",
    "Действие над историей после перехода к найденному сообщению.",
    "pages/Messenger.vue:2209",
  ],
  [
    "history-older",
    "ранние сообщения",
    "чаты",
    "Действие над историями с большим числом сообщений.",
    "pages/Messenger.vue:2255",
  ],
  [
    "history-jump",
    "в конец истории",
    "чаты",
    "Кнопка появляется при прокрутке от нижнего края.",
    "pages/Messenger.vue:2423",
  ],
  [
    "empty",
    "чат ещё не выбран",
    "состояния",
    "Пустая область переписки при видимом списке чатов.",
    "pages/Messenger.vue:2572",
  ],
  [
    "pending",
    "сообщение отправляется",
    "состояния",
    "Часы и доступное текстовое имя во время ожидания подтверждения.",
    "pages/Messenger.vue:2355",
  ],
  [
    "failed",
    "повтор отправки",
    "состояния",
    "Ответ 503 от демонстрационного API. Рядом с сообщением видны причина и повтор.",
    "pages/Messenger.vue:2392",
  ],
  [
    "list-error",
    "ошибка загрузки чатов",
    "состояния",
    "Пустой список после ошибки загрузки и кнопка повторной попытки.",
    "pages/Messenger.vue:2052",
  ],
  [
    "history-error",
    "ошибка истории",
    "состояния",
    "История одного чата недоступна. У списка диалогов остаётся собственное состояние.",
    "pages/Messenger.vue:2237",
  ],
  [
    "retry",
    "ошибка сессии",
    "состояния",
    "Полноэкранное состояние загрузки с ошибкой и повтором.",
    "pages/Messenger.vue:1955",
  ],
  [
    "dark-chat",
    "переписка в тёмной теме",
    "чаты",
    "Те же сообщения и состав интерфейса при системной тёмной теме.",
    "styles.css:1091",
  ],
  [
    "dark-profile",
    "профиль в тёмной теме",
    "окна",
    "Текущая форма профиля на тёмной поверхности.",
    "pages/Messenger.vue:2791",
  ],
  [
    "mobile-list",
    "список на телефоне",
    "телефон",
    "Список занимает экран, профиль доступен из шапки. Размер окна 390 × 844.",
    "pages/Messenger.vue:1993",
  ],
  [
    "mobile-chat",
    "диалог на телефоне",
    "телефон",
    "Кнопка назад, полоса шапки и композер. Размер окна 390 × 844.",
    "pages/Messenger.vue:2155",
  ],
  [
    "mobile-panel",
    "группа на телефоне",
    "телефон",
    "Панель участников занимает отдельный экран.",
    "components/ChatInfoPanel.vue:387",
  ],
  [
    "auth",
    "вход",
    "аккаунт",
    "Поля почты и пароля, основное действие и ссылка на регистрацию.",
    "pages/Auth.vue:87",
  ],
  [
    "register",
    "регистрация",
    "аккаунт",
    "Повтор пароля и ограничение длины. Маршрут использует тот же Auth.vue.",
    "pages/Auth.vue:109",
  ],
  [
    "profile-setup",
    "профиль после регистрации",
    "аккаунт",
    "Имя и ник можно указать по отдельности или отложить настройку до перехода в профиль.",
    "components/ProfileSetup.vue:73",
  ],
  [
    "landing",
    "первый экран",
    "лендинг",
    "Бренд, ссылки по разделам, вход, регистрация, основной переход, иллюстрация и скролл.",
    "pages/Landing.vue:538",
  ],
  [
    "mobile-nav",
    "меню лендинга",
    "лендинг",
    "Раскрытая навигация на телефоне.",
    "pages/Landing.vue:548",
  ],
  [
    "spoiler",
    "мем под спойлером",
    "лендинг",
    "Отдельный интерактивный компонент; три размещения на одной странице.",
    "components/MemeSpoiler.vue:156",
  ],
  [
    "swipe-game",
    "игра с диалогами",
    "лендинг",
    "Карточка примера, прогресс и два действия для классификации.",
    "components/DialogueSwipeGame.vue:132",
  ],
  [
    "swipe-result",
    "ответ в игре",
    "лендинг",
    "Результат попытки и переход к следующему диалогу.",
    "components/DialogueSwipeGame.vue:214",
  ],
  [
    "swipe-finish",
    "итог игры",
    "лендинг",
    "Счёт и повтор игры.",
    "components/DialogueSwipeGame.vue:238",
  ],
  [
    "pond",
    "игра с лисом",
    "лендинг",
    "Графические кнопки для корма и жуков, персонаж и игровые состояния.",
    "pages/Landing.vue:677",
  ],
  [
    "closing",
    "последнее действие лендинга",
    "лендинг",
    "Переход к регистрации или к чатам, в зависимости от сессии.",
    "pages/Landing.vue:779",
  ],
  [
    "footer",
    "подвал лендинга",
    "лендинг",
    "Ссылка с брендом и подпись.",
    "pages/Landing.vue:798",
  ],
];

const colors = [
  ["основной текст", "--ink", "#20212c", "#f1effb"],
  ["вторичный текст", "--muted", "#565d73", "#b6b9ce"],
  ["поверхность", "--chat-surface", "#f9faff", "#121420"],
  ["поле", "--chat-field", "#e3e7f3b8", "#0e101bb8"],
  ["акцент", "--violet", "#676ce4", "#aea4ff"],
  ["основная кнопка", "--violet-surface", "#5b60d6", "#443990"],
  ["контрастный акцент", "--violet-dark", "#4d55c9", "#c7bfff"],
  ["опасное действие", "--chat-danger", "#a32e42", "#ffb1c2"],
  ["выбранная строка", "--chat-selected", "#dfe3f8dc", "#282443de"],
  ["входящее сообщение", "--chat-bubble", "#fbfcffcf", "#1b1d2fd6"],
  ["разделитель", "--line", "#cdd1e5", "#2e3042"],
  ["затемнение", "--chat-overlay", "#17182462", "#0a0b1491"],
];
const byId = (id) => document.getElementById(id);
const make = (tag, text, className) => {
  const element = document.createElement(tag);
  if (tag === "button") element.tabIndex = -1;
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
};
const index = new Map(shots.map((shot) => [shot[0], shot]));
const imagePath = (key) => "images/" + key + ".webp";

// Номера соответствуют позициям сообщений в scripts/photo-layout-browser.mjs.
// Это снимки текущих сообщений. Архив в shots сохраняет исходные экраны.
const albums = [
  {
    filter: "тройки",
    title: "одни и те же снимки в разном порядке",
    rule: "Портрет в начале занимает левую колонку. Если первым идёт широкий кадр, он занимает верхний ряд.",
    samples: [
      [12, "портрет первым", "9∶16, 1∶1, 16∶9"],
      [13, "пейзаж первым", "16∶9, 1∶1, 9∶16"],
    ],
  },
  {
    filter: "четвёрки",
    title: "четыре фото",
    rule: "В первых двух примерах меняется только последний снимок. Панорама переносит три миниатюры из боковой колонки в нижний ряд.",
    samples: [
      [14, "квадрат в конце", "9∶16, 1∶1, 16∶9, 1∶1"],
      [17, "панорама в конце", "9∶16, 1∶1, 16∶9, 4∶1"],
      [15, "четыре квадрата", "один слева и три справа"],
    ],
  },
  {
    filter: "пары",
    title: "два фото",
    rule: "У соседних кадров общая высота. Два одинаково широких снимка располагаются друг под другом.",
    samples: [
      [11, "два портрета", "9∶16, 3∶4"],
      [8, "портрет и пейзаж", "3∶4, 4∶3"],
      [10, "два широких кадра", "16∶9, 16∶9"],
    ],
  },
  {
    filter: "5–10 фото",
    title: "большие альбомы",
    rule: "В каждом ряду по два или три фото. Ширина миниатюр зависит от пропорций снимков. Последний кадр всегда остаётся в ряду с соседями.",
    samples: [
      [16, "пять фото", "2 + 3"],
      [9, "девять квадратов", "3 + 3 + 3"],
      [18, "десять фото", "2 + 2 + 3 + 3"],
    ],
  },
  {
    filter: "по одному",
    title: "одиночные фото",
    rule: "Портрет и квадрат ограничены по высоте. Пейзаж и панорама занимают доступную ширину чата в пределах 700 px.",
    samples: [
      [1, "портрет", "9∶16"],
      [2, "квадрат", "1∶1"],
      [3, "пейзаж", "16∶9"],
      [4, "панорама", "4∶1"],
    ],
  },
  {
    filter: "подписи",
    title: "подпись и время",
    rule: "Подпись переносится в пределах ширины фото. У альбома одна подпись и одна отметка времени на все кадры.",
    samples: [
      [5, "без подписи", "время поверх фото"],
      [6, "короткая подпись", "текст и время в одной строке"],
      [7, "длинная подпись", "перенос под фото"],
      [19, "подпись к альбому", "текст под всей мозаикой"],
    ],
  },
];

function showChapter(scroll) {
  const sections = [...document.querySelectorAll(".chapter")];
  const anchor = byId(location.hash.slice(1));
  const target = anchor?.closest(".chapter") || sections[0];
  sections.forEach((section) => (section.hidden = section !== target));
  if (target.id === "photos" && !byId("album-samples").childElementCount)
    showAlbums("все");
  document.querySelectorAll(".spine nav a").forEach((link) => {
    if (link.hash === "#" + target.id)
      link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  if (scroll) byId("content").focus({ preventScroll: true });
  if (anchor && anchor !== target && target.contains(anchor))
    anchor.scrollIntoView();
  else if (scroll) window.scrollTo(0, 0);
}
window.addEventListener("hashchange", () => showChapter(true));

function previewImage(path, name, note, src) {
  byId("viewer-title").textContent = name;
  byId("viewer-image").src = path;
  byId("viewer-image").alt = name;
  byId("viewer-note").textContent = note;
  byId("viewer-source").textContent = "src/" + src;
  byId("viewer").showModal();
  byId("viewer-close").focus();
}
function previewShot(key) {
  const [, name, , note, src] = index.get(key);
  previewImage(imagePath(key), name, note, src);
}
byId("viewer-close").addEventListener("click", () => byId("viewer").close());
byId("viewer").addEventListener("click", (event) => {
  if (event.target !== byId("viewer")) return;
  const r = byId("viewer").getBoundingClientRect();
  if (
    event.clientX < r.left ||
    event.clientX > r.right ||
    event.clientY < r.top ||
    event.clientY > r.bottom
  )
    byId("viewer").close();
});
function sampleTile(path, name, detail, open) {
  const tile = make("button");
  tile.type = "button";
  tile.setAttribute("aria-haspopup", "dialog");
  const mat = make("span", undefined, "photo-mat");
  const img = make("img");
  img.src = path;
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  mat.append(img);
  tile.append(
    mat,
    make("span", name, "photo-name"),
    make("span", detail, "photo-desc"),
  );
  tile.addEventListener("click", open);
  return tile;
}

function showAlbums(filter) {
  const screen = byId("album-screen").querySelector(":checked").value;
  const viewport = screen === "390" ? "390 × 844" : "1920 × 1280";
  const groups = albums.filter(
    (group) => filter === "все" || group.filter === filter,
  );
  const samples = byId("album-samples");
  samples.replaceChildren();
  for (const { title, rule, samples: examples } of groups) {
    const gallery = make("div", undefined, "gallery album-grid");
    for (const [position, name, detail] of examples) {
      const path = "images/photo-" + screen + "-" + position + ".png";
      gallery.append(
        sampleTile(path, name, detail, () =>
          previewImage(
            path,
            name,
            detail + ". Экран " + viewport + " px. " + rule,
            "components/PhotoAlbum.vue",
          ),
        ),
      );
    }
    samples.append(make("h2", title), make("p", rule), gallery);
  }
  const count = groups.reduce(
    (total, group) => total + group.samples.length,
    0,
  );
  byId("album-status").textContent =
    "экран " +
    viewport +
    " px · показано " +
    count +
    " из " +
    albums.flatMap((group) => group.samples).length;
  for (const button of byId("album-filter").children)
    button.setAttribute("aria-pressed", String(button.textContent === filter));
}
for (const filter of ["все", ...albums.map((group) => group.filter)]) {
  const button = make("button", filter);
  button.type = "button";
  button.addEventListener("click", () => showAlbums(filter));
  byId("album-filter").append(button);
}
byId("album-screen").addEventListener("change", () => {
  showAlbums(
    byId("album-filter").querySelector('[aria-pressed="true"]').textContent,
  );
});
showChapter(false);

function showGallery(filter) {
  const shown = shots.filter((s) => filter === "все" || s[2] === filter);
  byId("gallery").replaceChildren(
    ...shown.map(([key, name, category]) =>
      sampleTile(imagePath(key), name, category, () => previewShot(key)),
    ),
  );
  for (const button of byId("atlas-filter").children)
    button.setAttribute("aria-pressed", String(button.dataset.kind === filter));
}
for (const kind of ["все", ...new Set(shots.map((s) => s[2]))]) {
  const button = make("button", kind);
  button.type = "button";
  button.dataset.kind = kind;
  button.addEventListener("click", () => showGallery(kind));
  byId("atlas-filter").append(button);
}
showGallery("все");

const themeInputs = document.querySelectorAll("input[name=theme], input[name=skeleton-theme]");
themeInputs.forEach((radio) => {
  radio.addEventListener("change", () => {
    for (const input of themeInputs) input.checked = input.value === radio.value;
    document
      .querySelectorAll(".product")
      .forEach((sample) => (sample.dataset.theme = radio.value));
    for (const part of ["field", "button"])
      byId("reference-" + part).src = imagePath(
        "reference-" + radio.value + "-" + part,
      );
  });
});
if (new URLSearchParams(location.search).get("theme") === "dark") {
  const radio = document.querySelector("input[name=theme][value=dark]");
  radio.checked = true;
  radio.dispatchEvent(new Event("change"));
}
const sampleName = byId("sample-name");
function setScenario(mode) {
  const button = byId("sample-save");
  sampleName.disabled = mode === "disabled";
  sampleName.readOnly = mode === "busy";
  sampleName.value =
    mode === "invalid" ? "" : sampleName.value.trim() || "Алекс Минин";
  sampleName.setAttribute("aria-invalid", String(mode === "invalid"));
  button.disabled = mode === "disabled" || mode === "busy";
  button.textContent = mode === "busy" ? "сохраняем…" : "сохранить";
  byId("sample-form").setAttribute("aria-busy", String(mode === "busy"));
  byId("sample-error-text").textContent =
    mode === "invalid" ? "введи имя." : "";
  byId("sample-status").textContent =
    { busy: "идёт сохранение", disabled: "редактирование недоступно" }[mode] ||
    "";
}
byId("scenario").addEventListener("change", (event) =>
  setScenario(event.target.value),
);
byId("sample-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!sampleName.value.trim()) {
    byId("scenario").value = "invalid";
    setScenario("invalid");
    sampleName.focus();
  } else byId("sample-status").textContent = "имя сохранено в образце.";
});
sampleName.addEventListener("input", () => {
  if (!sampleName.value.trim() && byId("scenario").value === "invalid") return;
  if (byId("scenario").value === "invalid") byId("scenario").value = "ready";
  sampleName.removeAttribute("aria-invalid");
  byId("sample-error-text").textContent = "";
  byId("sample-status").textContent = "";
});
const initialScenario = new URLSearchParams(location.search).get("state");
if (["invalid", "busy", "disabled"].includes(initialScenario)) {
  byId("scenario").value = initialScenario;
  setScenario(initialScenario);
}
byId("sample-search").addEventListener("input", (event) => {
  const q = event.target.value.trim().toLocaleLowerCase("ru");
  byId("sample-results").textContent = "лена сомова".includes(q)
    ? "Лена Сомова"
    : "совпадений нет.";
});
for (const button of document.querySelectorAll("[data-demo]"))
  button.addEventListener("click", () => {
    byId("demo-status").textContent =
      "выбрано действие «" + button.dataset.demo + "».";
  });

for (const [label, token, light, dark] of colors) {
  const item = make("div");
  const pair = make("div", undefined, "swatch-pair");
  for (const [value, surface, theme] of [
    [light, "#f9faff", "светлая"],
    [dark, "#121420", "тёмная"],
  ]) {
    const block = make("div");
    block.style.background =
      "linear-gradient(" + value + "," + value + ")," + surface;
    block.setAttribute("aria-label", theme + " тема " + value);
    block.append(make("code", value));
    pair.append(block);
  }
  item.append(make("strong", label), make("small", token), pair);
  byId("palette").append(item);
}
const icons = new Map(pictograms.map(([name, svg]) => [name, svg]));
function iconNode(name) {
  const tpl = document.createElement("template");
  tpl.innerHTML = icons.get(name);
  return tpl.content.firstElementChild;
}
for (const [name] of pictograms) {
  const item = make("div");
  item.append(iconNode(name), make("small", name));
  byId("icon-grid").append(item);
}
for (const node of document.querySelectorAll("[data-picto]"))
  node.append(iconNode(node.dataset.picto));

for (const family of [...new Set(inventory.map((row) => row[3]))].sort((a, b) =>
  a.localeCompare(b, "ru"),
)) {
  const option = make("option", family);
  option.value = family;
  byId("inventory-kind").append(option);
}
function showInventory() {
  const query = byId("inventory-search").value.trim().toLocaleLowerCase("ru");
  const family = byId("inventory-kind").value;
  const found = inventory.filter(
    ([file, line, tag, kind, label]) =>
      (!family || family === kind) &&
      [file, line, tag, kind, label]
        .join(" ")
        .toLocaleLowerCase("ru")
        .includes(query),
  );
  byId("inventory-total").textContent =
    "показано " + found.length + " из " + inventory.length;
  byId("inventory-body").replaceChildren(
    ...found.map(([file, line, tag, kind, label, photo]) => {
      const row = make("tr"),
        name = make("td");
      if (["#photos", "#mentions", "#components"].includes(photo)) {
        const link = make("a", label);
        link.href = photo;
        link.tabIndex = -1;
        name.append(link);
      } else if (index.has(photo)) {
        const link = make("button", label);
        link.type = "button";
        link.addEventListener("click", () => previewShot(photo));
        name.append(link);
      } else {
        name.append(
          label,
          make("small", "условная ветка · проверена по шаблону"),
        );
      }
      const place = make("td");
      place.append(make("code", file + ":" + line), make("small", tag));
      row.append(name, make("td", kind), place);
      return row;
    }),
  );
}
byId("inventory-search").addEventListener("input", showInventory);
byId("inventory-kind").addEventListener("change", showInventory);
showInventory();
function showComponents() {
  const query = byId("component-search").value.trim().toLowerCase();
  const matches = componentIndex.filter(
    ({ name, props, events, slots, owners }) =>
      [name, componentGuide[name], ...props, ...events, ...slots, ...owners]
        .join(" ")
        .toLowerCase()
        .includes(query),
  );
  byId("component-total").textContent =
    "показано " + matches.length + " из " + componentIndex.length;
  byId("uses-body").replaceChildren(
    ...matches.map(({ name, props, events, slots, owners }) => {
      const row = make("details");
      const summary = make("summary");
      summary.append(make("code", name), make("span", componentGuide[name]));
      row.append(summary);
      const list = make("dl");
      for (const [label, values] of [
        ["исходник", ["src/components/" + name + ".vue"]],
        ["параметры", props],
        ["события", events],
        ["слоты", slots],
        ["используется в", owners],
      ]) {
        if (!values.length) continue;
        const value = make("dd");
        value.append(make("code", values.join(", ")));
        list.append(make("dt", label), value);
      }
      row.append(list);
      return row;
    }),
  );
}
byId("component-search").addEventListener("input", showComponents);
showComponents();

byId("play-motion").addEventListener("click", () => {
  byId("motion-dialog").src =
    imagePath("motion-dialog") + "?play=" + Date.now();
});

const typingToggle = byId("toggle-typing");
const typingPreview = byId("typing-preview-drop");
typingToggle.addEventListener("click", async () => {
  const active = typingToggle.getAttribute("aria-pressed") !== "true";
  typingToggle.disabled = true;
  typingToggle.setAttribute("aria-pressed", String(active));
  const motion = active
    ? "typing-drop-enter-active"
    : "typing-drop-leave-active";
  if (active) typingPreview.style.visibility = "visible";
  typingPreview.classList.add(motion);
  await Promise.allSettled(
    typingPreview.getAnimations().map((animation) => animation.finished),
  );
  if (!active) typingPreview.style.visibility = "hidden";
  typingPreview.classList.remove(motion);
  typingToggle.disabled = false;
});
