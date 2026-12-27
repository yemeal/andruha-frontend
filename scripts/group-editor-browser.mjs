import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { journalSocket } from "./journal-fixture.mjs";

const origin = process.argv[2] ?? "http://127.0.0.1:5187";
const id = (n) => "01941000-0000-7000-8000-" + String(n).padStart(12, "0");
const createdAt = "2026-12-07T04:05:00Z";
const me = id(1),
  peer = id(2);
const owner = {
  user_id: me,
  display_name: "Миша",
  username: "misha",
  status: "ACTIVE",
  version: 1,
};
const empty = { items: [], nextCursor: null };
const dialogs = "/api/v1/dialogues/";
const groupPath = dialogs + id(5);
const browser = await chromium.launch({
  channel: process.env.ANDRUHA_BROWSER_CHANNEL || "chrome",
});

async function fixture(context, member, inheritedMedia) {
  const group = {
    kind: "GROUP",
    dialogId: id(5),
    createdAt,
    participantIds: [me, peer],
    ownerId: member ? peer : me,
    title: "Поход",
    description: "Каждые выходные",
    avatarObjectId: inheritedMedia ? id(75) : null,
    banner: inheritedMedia
      ? { kind: "file", object_id: id(76) }
      : { kind: "collection", key: "banner-04" },
    version: 1,
  };
  const saved = {
    kind: "SAVED",
    dialogId: id(3),
    createdAt,
    participantIds: [me],
    lastPosition: 0,
    lastMessage: null,
  };
  const card = { ...group, group, lastPosition: 0, lastMessage: null };
  const data = {
    "/api/v1/auth/me": {
      id: me,
      email: "sample@example.org",
      role: "USER",
      createdAt,
    },
    "/api/v1/settings/me": {
      user_id: me,
      theme: member ? "light" : "dark",
      privacy: {
        who_can_see_avatar: "ALL",
        who_can_see_bio: "ALL",
        who_can_find_by_username: "ALL",
      },
      version: 1,
    },
    "/api/v1/profiles/me": owner,
    "/api/v1/profiles/batch": [
      owner,
      { ...owner, user_id: peer, username: "sasha", display_name: "Саша" },
    ],
    [dialogs]: { items: [saved, card], nextCursor: null },
    [dialogs + saved.dialogId]: saved,
    [dialogs + saved.dialogId + "/messages"]: empty,
    [groupPath]: card,
    [groupPath + "/messages"]: empty,
  };
  const patches = [],
    uploads = [],
    putIds = [],
    sources = [],
    personalWrites = [];
  const expiresAt = new Date(Date.now() + 300_000).toISOString();
  await context.routeWebSocket(/\/ws(?:[/?]|$)/, journalSocket);
  await context.route("**/group-editor-upload/**", (route) => {
    const req = route.request();
    assert.equal(req.method(), "PUT");
    putIds.push(new URL(req.url()).pathname.split("/").at(-1));
    return route.fulfill({ status: 200 });
  });
  await context.route("**/api/**", (route) => {
    const req = route.request(),
      path = new URL(req.url()).pathname;
    if (path === "/api/v1/objects/uploads") {
      const file = req.postDataJSON();
      uploads.push(file);
      const objectId = id(100 + uploads.length);
      return route.fulfill({
        json: {
          objectId,
          status: "pending",
          upload: {
            url: origin + "/group-editor-upload/" + objectId,
            method: "PUT",
            headers: {},
            expiresAt,
          },
        },
      });
    }
    if (path.endsWith("/finalize")) {
      const objectId = path.split("/").at(-2);
      return route.fulfill({
        json: {
          objectId,
          status: "ready",
          mediaType: uploads.at(-1).mediaType,
          sizeBytes: 123,
        },
      });
    }
    if (path.endsWith("/profile-banner/crop"))
      return route.fulfill({
        json: {
          objectId: id(205 + patches.length),
          posterId: id(305 + patches.length),
          sourceObjectId: path.split("/").at(-3),
        },
      });
    if (path.endsWith("/download") && path.startsWith(groupPath + "/")) {
      if (path.includes("/source/")) sources.push(path);
      return route.fulfill({
        json: { url: origin + "/art/fox-icon.png", expiresAt },
      });
    }
    if (path === groupPath + "/group" && req.method() === "PATCH") {
      assert.ok(req.headers()["idempotency-key"]);
      const patch = req.postDataJSON();
      patches.push(patch);
      Object.assign(group, patch, { version: group.version + 1 });
      return route.fulfill({ json: group });
    }
    if (path.startsWith("/api/v1/profiles/me") && req.method() !== "GET")
      personalWrites.push(path);
    return route.fulfill({
      status: path in data ? 200 : 404,
      json: data[path] ?? { code: "not_found" },
    });
  });
  return { patches, uploads, putIds, sources, personalWrites, inheritedMedia };
}

async function check(mobile, member) {
  const context = await browser.newContext({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    isMobile: mobile,
    hasTouch: mobile,
    reducedMotion: mobile ? "reduce" : "no-preference",
  });
  // На телефоне владелец получил группу с фотографиями предыдущего владельца.
  const result = await fixture(context, member, mobile && !member);
  const errors = [];
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/app");
  await page.locator('[data-dialog-id="' + id(5) + '"]').click();
  await page.locator(".chat-summary").click();
  await page.evaluate(() => {
    window.groupMotion = [];
    document.addEventListener("transitionrun", (event) => {
      const el = event.target;
      if (event.propertyName !== "transform" || !el.closest(".group-editor"))
        return;
      const layer = el.matches(".group-editor")
        ? "editor"
        : el.matches(".screen-content,.profile-flow-controls")
          ? "page"
          : null;
      if (!layer) return;
      const motion = el
        .getAnimations()
        .find((animation) => animation.transitionProperty === "transform");
      if (motion)
        window.groupMotion.push([layer, motion.effect.getTiming().duration]);
    });
  });
  await page
    .getByRole("button", { name: "редактировать группу", exact: true })
    .click();
  const panel = page.locator(".info-pane"),
    editor = panel.locator(".group-editor"),
    form = editor.locator(".profile-edit-form");
  await form.waitFor();
  assert.equal(await form.locator("#group-title").inputValue(), "Поход");
  assert.equal(
    await form.locator("#group-description").count(),
    member ? 0 : 1,
  );
  assert.equal(await editor.locator(".edit-trigger").count(), member ? 0 : 1);
  assert.equal(await editor.locator(".change-banner").count(), member ? 0 : 1);
  await form.locator("#group-title").fill("Изменённый заголовок");
  const description = "Текст\nс новой строки";
  if (!member) {
    await form.locator("#group-description").fill(description);
    await customize(editor, form, panel.locator(".peer-close"), result);
    assert.equal(
      await form.locator("#group-description").inputValue(),
      description,
    );
  }
  await form.locator('button[type="submit"]').click();
  await form.waitFor({ state: "detached" });
  await panel.locator(".group-portrait").waitFor();
  assert.deepEqual(result.patches.at(-1), {
    title: "Изменённый заголовок",
    ...(!member && { description }),
  });
  assert.equal(result.patches.length, member ? 1 : 9);
  const transitions = await page.evaluate(() => window.groupMotion);
  if (mobile) assert.deepEqual(transitions, []);
  else {
    assert.ok(
      transitions.some(([layer, ms]) => layer === "editor" && ms === 290),
      JSON.stringify(transitions),
    );
    if (!member)
      assert.ok(
        transitions.some(([layer, ms]) => layer === "page" && ms === 320),
        JSON.stringify(transitions),
      );
  }
  assert.deepEqual(result.personalWrites, []);
  assert.deepEqual(errors, []);
  console.log(
    "PASS",
    mobile ? "mobile" : "desktop",
    member ? "member rename" : "owner avatar, banner, recrop, clear and text",
  );
  await context.close();
}

async function customize(
  editor,
  form,
  back,
  { patches, uploads, putIds, sources, inheritedMedia },
) {
  const click = (name) =>
    editor.getByRole("button", { name, exact: true }).click();
  const choose = (mode) =>
    editor.getByRole("radio", { name: mode, exact: true }).click();
  const openPhoto = () => editor.locator(".edit-trigger").click();
  const openBanner = () => editor.locator(".change-banner").click();
  const saveBanner = () =>
    editor.locator(".screen-banner .action-dock .primary").last().click();
  async function saveFrame(target) {
    await editor.locator(".screen-crop canvas").waitFor();
    await click("увеличить");
    await editor.locator(".screen-crop .action-dock button").click();
    if (target === "banner") await saveBanner();
    else await editor.locator(".screen-photo .action-dock button").click();
    await form.waitFor();
  }
  await openPhoto();
  await editor.locator(".screen-photo").waitFor();
  if (inheritedMedia) await click("изменить кадр");
  else
    await editor
      .locator('input[type="file"][accept="image/jpeg,image/png,image/webp"]')
      .setInputFiles("public/art/fox-icon.png");
  await saveFrame("avatar");
  assert.deepEqual(sources, []);
  assert.equal(patches[0].avatarObjectId, id(102));
  assert.equal(patches[0].avatarSourceId, id(101));
  await openPhoto();
  await click("изменить кадр");
  await saveFrame("avatar");
  assert.equal(patches[1].avatarSourceId, id(101));
  assert.notDeepEqual(patches[1].avatarCrop, patches[0].avatarCrop);

  await openBanner();
  await editor.locator(".screen-banner").waitFor();
  if (inheritedMedia)
    assert.equal(
      await editor.locator('[data-profile-focus="recrop-banner"]').count(),
      0,
    );
  await click("коллекция");
  await editor.locator(".collection-grid button").nth(2).click();
  await editor.locator(".screen-collection .action-dock button").click();
  await editor.locator(".screen-banner").waitFor();
  assert.equal(patches[2].banner.kind, "collection");
  await back.click();
  await form.waitFor();
  await openBanner();
  await choose("градиент");
  await click("настроить градиент");
  await click("добавить цвет");
  await saveBanner();
  await form.waitFor();
  assert.equal(patches[3].banner.kind, "gradient");

  await openBanner();
  await choose("фото");
  await editor
    .locator('input[type="file"][accept*="gif"]')
    .setInputFiles("public/art/fox-icon.png");
  await saveFrame("banner");
  assert.equal(patches[4].banner.kind, "file");
  assert.equal(patches[4].bannerSourceId, id(104));
  await openBanner();
  await editor.locator(".screen-banner .change-banner").click();
  await saveFrame("banner");
  assert.equal(patches[5].bannerSourceId, id(104));
  assert.notDeepEqual(patches[5].bannerCrop, patches[4].bannerCrop);
  assert.deepEqual(
    uploads.map((x) => x.purpose),
    ["avatar", "avatar", "avatar", "profile_banner_source"],
  );
  assert.deepEqual(putIds, [id(101), id(102), id(103), id(104)]);
  assert.deepEqual(sources, [
    groupPath + "/avatar/source/download",
    groupPath + "/banner/source/download",
  ]);

  await openBanner();
  await click("удалить баннер");
  await click("удалить");
  await form.waitFor();
  assert.equal(patches[6].banner, null);
  await openPhoto();
  await click("удалить фото");
  await click("удалить");
  await form.waitFor();
  assert.equal(patches[7].avatarObjectId, null);
}
try {
  for (const mobile of [false, true]) {
    await check(mobile, false);
    await check(mobile, true);
  }
} finally {
  await browser.close();
}
