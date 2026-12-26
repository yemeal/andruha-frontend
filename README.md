<div align="center">

# Андрюха · веб-клиент

Браузерный интерфейс мессенджера для входа в аккаунт, общения и управления профилем.

![Vue 3](https://img.shields.io/badge/Vue-3-35495E?logo=vuedotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?logo=vite&logoColor=white)

</div>

---

## Назначение

- Открывает личные диалоги, «Избранное» и групповые чаты, показывает историю и квитанции.
- Позволяет менять состав группы, её название и владельца.
- Обслуживает поиск пользователей, редактирование профиля и выбор темы.

## Локальная разработка

Нужны Node.js 24, npm и запущенный API Gateway. Подготовка backend описана в [общем руководстве по запуску](https://github.com/yemeal/andruha-messenger/blob/main/docs/local-development.md).

Выполните из корня репозитория веб-клиента (`services/frontend` в Andruha).

```bash
npm ci
npm run dev -- --port 5173 --strictPort
```

Откройте [мессенджер](http://127.0.0.1:5173/app). Vite проксирует `/api` и `/ws` на `http://127.0.0.1:8080`. Для другого Gateway задайте `ANDRUHA_GATEWAY_URL` в окружении до запуска.

## Дизайн-бук

[Открыть каталог](docs/design-book/index.html). В сборке он доступен по пути `/design-book/index.html`. Образцы используют стили из `src/ui/controls.css`. Для нового элемента выберите вариант из каталога. Новый визуальный вариант добавляется вместе с образцом и проверкой.

[Фото, видео и альбомы](docs/design-book/index.html#photos) показывают, как пропорции, порядок кадров и подпись меняют сообщение на телефоне и компьютере.

[Скелетоны](docs/design-book/index.html#skeletons) показывают рабочие компоненты загрузки в обеих темах. На сервере разработки откройте `/docs/design-book/index.html#skeletons`, в сборке — `/design-book/index.html#skeletons`. Команда `node scripts/skeletons-browser.mjs http://127.0.0.1:5173` задерживает ответы тестового API и проверяет первое открытие, повтор после ошибки, фоновое обновление без сдвига вкладок, материалы, поиск, упоминания, список прочитавших и режим уменьшенного движения.

`npm run check:design` проверяет реестр и существующие декларации движения. Команда `node scripts/design-browser.mjs http://127.0.0.1:5173` проверяет в собранном клиенте капсулу выбранного чата, сообщения, выезд правой панели, сохранение черновика и анимации окон и темы на десктопе и телефоне. Нужен Chromium для Playwright.

[Карточка группы](docs/design-book/index.html#group-profile) использует общую шапку и редакторы профиля. Проверить вкладки, список, переход в личный чат, меню и подтверждения можно командой `node scripts/group-profile-browser.mjs http://127.0.0.1:5173`. Для проверки прав, обрезки и сохранения оформления запустите `node scripts/group-editor-browser.mjs http://127.0.0.1:5173`. Оба сценария работают с тестовыми данными в Chromium.

## Проверки

```bash
npm test
npm run typecheck
npm run build
npm run format:check
```

`npm test` выполняет тесты сессии переписки на Node.js. Для проверок в Chromium используйте [изолированный стенд](docs/development.md#браузерные-проверки).

## Документация

- [Стенды, сценарии и поведение клиента](docs/development.md)
- [Документация Andruha](https://github.com/yemeal/andruha-messenger/tree/main/docs)
