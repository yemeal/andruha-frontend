import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { preview } from "vite";
import { checkVariants } from "./media-variants-minio.mjs";

// Берём адреса только из одноразового проекта run_messages.py --m5 --m2 --m4 --keep.
const directory = process.argv[2];
const { project } = JSON.parse(
  await readFile(join(directory, "manifest.json")),
);
assert.match(project, /^andruha-e2e-[a-f0-9]+$/);
function port(service, number) {
  const address = execFileSync(
    "docker",
    [
      "compose",
      "-p",
      project,
      "-f",
      join(directory, "compose.json"),
      "port",
      service,
      number,
    ],
    { encoding: "utf8" },
  ).trim();
  assert.match(address, /^127\.0\.0\.1:\d+$/);
  return "http://" + address;
}
const minio = port("minio", "9000");
const gateway = port("api-gateway", "8080");
const server = await preview({
  configFile: false,
  build: { outDir: "dist" },
  preview: {
    host: "127.0.0.1",
    port: 0,
    proxy: {
      "/api": { target: gateway, changeOrigin: true },
      "/ws": {
        target: gateway,
        changeOrigin: true,
        ws: true,
        rewriteWsOrigin: true,
      },
    },
  },
});
const origin = server.resolvedUrls.local[0];
let browser;
async function actor() {
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const counts = { history: 0, tickets: 0, get: 0, put: 0, original: 0 };
  await page.route("**/*", (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === minio) {
      if (request.method() === "GET") {
        counts.get++;
        if (!url.pathname.endsWith("/960.webp")) counts.original++;
      }
      if (request.method() === "PUT") counts.put++;
    } else if (url.origin + "/" !== origin) return route.abort();
    if (url.pathname.endsWith("/download")) counts.tickets++;
    if (url.pathname.endsWith("/messages") && request.method() === "GET")
      counts.history++;
    return route.continue();
  });
  const credentials = {
    email: randomUUID() + "@example.org",
    password: "Sample-" + randomUUID(),
  };
  const registration = await page.request.post(
    origin + "api/v1/auth/register",
    {
      headers: { "Idempotency-Key": randomUUID() },
      data: credentials,
    },
  );
  assert.equal(registration.status(), 201);
  const login = await page.request.post(origin + "api/v1/auth/login", {
    data: credentials,
  });
  assert.equal(login.status(), 204);
  return { page, counts, id: (await registration.json()).userId };
}

try {
  browser = await chromium.launch();
  const sender = await actor();
  const reader = await actor();
  const response = await sender.page.request.post(
    origin + "api/v1/dialogues/direct",
    { data: { peerId: reader.id } },
  );
  assert.equal(response.status(), 201);
  const { dialog } = await response.json();
  async function enter(page) {
    await page.goto(origin + "app");
    await page
      .locator('.chat-item[data-dialog-id="' + dialog.dialogId + '"]')
      .click();
  }
  async function photo(page) {
    await page.locator(".photo-tile img").evaluate((image) => image.decode());
  }
  await enter(sender.page);
  await sender.page
    .locator('input[type="file"][multiple]')
    .setInputFiles("public/art/fox-hero.webp");
  await sender.page.locator('.upload-form button[type="submit"]').click();
  await photo(sender.page);
  assert.ok(sender.counts.tickets >= 1 && sender.counts.tickets <= 6);
  assert.deepEqual(sender.counts, {
    history: 1,
    tickets: sender.counts.tickets,
    get: 1,
    put: 1,
    original: 0,
  });
  await enter(reader.page);
  await photo(reader.page);
  const first = { history: 1, tickets: 1, get: 1, put: 0, original: 0 };
  assert.deepEqual(reader.counts, first);
  for (const { page, counts } of [sender, reader]) {
    const before = { ...counts };
    await page.getByText("избранное", { exact: true }).first().click();
    await page
      .locator('.chat-item[data-dialog-id="' + dialog.dialogId + '"]')
      .click();
    await photo(page);
    // Учитываем единственную загрузку истории «Избранного».
    assert.deepEqual(counts, { ...before, history: before.history + 1 });
    const switched = { ...counts };
    await enter(page);
    await photo(page);
    assert.deepEqual(counts, switched);
  }
  console.log(
    "PASS MinIO. Отправитель сделал один PUT. Получатель при первом открытии",
    first,
  );
  console.log(
    "PASS Повторное открытие и перезагрузка у обоих без повторных GET истории, билетов и объектов",
  );
  if (process.argv.includes("--variants"))
    await checkVariants(actor, origin, minio);
} finally {
  await browser?.close();
  await server.close();
}
