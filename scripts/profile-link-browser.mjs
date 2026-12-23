import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const origin = process.argv[2] ?? "http://127.0.0.1:5175";
const first = "01941000-0000-7000-8000-000000000001";
const second = "01941000-0000-7000-8000-000000000002";
const dialogId = "01941000-0000-7000-8000-000000000003";
const date = "2026-12-07T04:05:00Z";
const version = "b".repeat(64);
const profiles = [first, second].map((user_id, index) => ({
  user_id,
  username: index === 0 ? "profile_test" : "peer_test",
  display_name: index === 0 ? "Первый аккаунт" : "Второй аккаунт",
  bio: null,
  avatar_key: `01941000-0000-7000-8000-00000000000${index + 4}`,
  version: 1,
  status: "ACTIVE",
  is_verified: false,
}));
const dialog = {
  dialogId,
  kind: "DIRECT",
  participantIds: [first, second],
  createdAt: date,
  lastPosition: 0,
  lastMessage: null,
};
const browser = await chromium.launch({
  channel: process.env.ANDRUHA_BROWSER_CHANNEL || "chrome",
});
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  let actor = first;
  let loggedIn = true;
  let didFailResolve = false;
  let resolves = 0;
  let directs = 0;
  let logouts = 0;
  let sends = 0;
  const tickets = [];
  const bool = (condition) => (condition ? 200 : 401);
  await context.routeWebSocket(/\/ws(?:[/?]|$)/, (socket) => {
    socket.onMessage((data) => {
      const frame = JSON.parse(data);
      if (frame.type.includes("send")) sends++;
      if (frame.type === "sync.request.v1")
        socket.send(
          JSON.stringify({
            type: "sync.page.v1",
            requestId: frame.requestId,
            payload: { items: [], cursor: "sample", hasMore: false },
          }),
        );
    });
    socket.send(
      JSON.stringify({
        type: "connection.ready.v1",
        payload: { syncAvailable: true, sendAvailable: true },
      }),
    );
  });
  await context.route("**/api/**", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const { pathname: path, searchParams } = url;
    const own = profiles.find((value) => value.user_id === actor);
    const publicProfiles = profiles.map((value) =>
      actor === second && value.user_id === first
        ? { ...value, avatar_key: null }
        : value,
    );
    const json = (body, status = 200) => route.fulfill({ json: body, status });
    if (path === "/api/v1/auth/me")
      return json(
        {
          id: actor,
          email: `${own.username}@example.test`,
          role: "USER",
          createdAt: date,
        },
        bool(loggedIn),
      );
    if (path === "/api/v1/auth/refresh") return json({}, bool(loggedIn));
    if (path === "/api/v1/auth/login") {
      actor = second;
      loggedIn = true;
      return route.fulfill({ status: 204 });
    }
    if (path === "/api/v1/auth/logout") {
      logouts++;
      loggedIn = false;
      return route.fulfill({ status: 204 });
    }
    if (!loggedIn) return json({ detail: "Unauthorized" }, 401);
    if (path === "/api/v1/profiles/resolve-share-link") {
      resolves++;
      if (
        searchParams.get("username") !== "profile_test" ||
        searchParams.get("v") !== version
      )
        return json({ detail: "Profile not found" }, 404);
      if (!didFailResolve) {
        didFailResolve = true;
        return json({ detail: "temporarily unavailable" }, 503);
      }
      return json({ userId: first });
    }
    if (path === "/api/v1/dialogues/direct") {
      directs++;
      assert.equal(actor, second);
      assert.equal(request.postDataJSON().peerId, first);
      return json({ dialog, created: false });
    }
    if (request.method() === "POST" && path.endsWith("/messages")) sends++;
    if (path.endsWith("/avatar/download")) {
      const id = path.split("/").at(-3);
      tickets.push([actor, id]);
      if (actor === second && id === first) return json({}, 404);
      return json({
        url: `${origin}/art/${id === first ? "fox-icon.png" : "fox-front.webp"}`,
        expiresAt: date,
      });
    }
    const replies = {
      "/api/v1/profiles/me": own,
      "/api/v1/settings/me": {
        user_id: actor,
        theme: "dark",
        version: 1,
        chat_background: "auto",
        privacy: {
          who_can_see_avatar: "ALL",
          who_can_see_bio: "ALL",
          who_can_find_by_username: "ALL",
        },
      },
      "/api/v1/profiles/batch": publicProfiles,
      [`/api/v1/profiles/${first}`]: publicProfiles[0],
      [`/api/v1/profiles/${second}`]: publicProfiles[1],
      "/api/v1/dialogues/": { items: [dialog], nextCursor: null },
      [`/api/v1/dialogues/${dialogId}`]: dialog,
      [`/api/v1/dialogues/${dialogId}/messages`]: {
        items: [],
        nextCursor: null,
      },
      [`/api/v1/dialogues/${dialogId}/shared`]: { items: [], nextCursor: null },
    };
    return json(replies[path] ?? {}, path in replies ? 200 : 404);
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/app`);
  await page.getByRole("button", { name: "открыть свой профиль" }).click();
  await page.locator(".screen-home .profile-card img.photo-ready").waitFor();
  await page
    .locator(".profile-entrance-enter-active")
    .waitFor({ state: "detached" });
  const firstCard = await page
    .locator(".screen-home .profile-card")
    .boundingBox();
  const firstPhoto = await page
    .locator(".screen-home .portrait-photo")
    .boundingBox();
  assert.ok(
    firstPhoto.y >= firstCard.y &&
      firstPhoto.y + firstPhoto.height <= firstCard.y + firstCard.height,
  );
  await page.getByText("profile_test@example.test", { exact: true }).waitFor();
  await page.getByRole("button", { name: "выйти из аккаунта" }).click();
  await page.getByRole("button", { name: "отмена", exact: true }).click();
  assert.equal(logouts, 0);
  await page.getByRole("button", { name: "выйти из аккаунта" }).click();
  await page.getByRole("button", { name: "выйти", exact: true }).click();
  await page.waitForURL((value) => ["/", "/login"].includes(value.pathname));
  assert.equal(logouts, 1);
  const url = `${origin}/app?to=profile_test&v=${version}`;
  await page.goto(url);
  await page.waitForURL(
    (value) =>
      value.pathname === "/login" && value.searchParams.get("v") === version,
  );
  await page.getByRole("link", { name: "создать аккаунт" }).click();
  await page.waitForURL(
    (value) =>
      value.pathname === "/register" && value.searchParams.get("v") === version,
  );
  await page.getByRole("link", { name: "войти" }).click();
  await page.waitForURL(
    (value) =>
      value.pathname === "/login" && value.searchParams.get("v") === version,
  );
  await page
    .getByLabel("почта", { exact: true })
    .fill("peer_test@example.test");
  await page.getByLabel("пароль", { exact: true }).fill("test-password");
  await page.getByRole("button", { name: "войти", exact: true }).click();
  await page.getByRole("button", { name: "повторить", exact: true }).waitFor();
  assert.equal(directs, 0);
  assert.equal(resolves, 1);
  await page.getByRole("button", { name: "повторить", exact: true }).click();
  await page.waitForURL(`${origin}/app`);
  await page.locator(".chat-summary").waitFor();
  assert.equal(resolves, 2);
  assert.equal(directs, 1);
  assert.equal(sends, 0);
  await page.getByRole("button", { name: "открыть свой профиль" }).click();
  const card = page.locator(".screen-home .profile-card");
  await card.getByText("peer_test@example.test", { exact: true }).waitFor();
  assert.doesNotMatch(
    await card.innerText(),
    /profile_test@example.test|Первый аккаунт/,
  );
  await card.locator("img.photo-ready").waitFor();
  assert.ok(
    tickets.some(([viewer, owner]) => viewer === second && owner === second),
  );
  await page.goto(`${origin}/app?to=profile_test&v=${"a".repeat(64)}`);
  await page.getByText("ссылка больше не действует", { exact: true }).waitFor();
  assert.equal(directs, 1);
  assert.equal(sends, 0);
  assert.deepEqual(errors, []);
  console.log(
    "PASS logout confirmation, QR through login/register, transient retry, account isolation and retired link without auto-send",
  );
  await context.close();
} finally {
  await browser.close();
}
