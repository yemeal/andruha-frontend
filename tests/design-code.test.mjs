import assert from "node:assert/strict";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { check } from "../docs/design-book/check-registry.mjs";

test("новый экран переиспользует стандартные контролы, самовольные варианты отклоняются", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "andruha-design-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp(new URL("../src/", import.meta.url), root, { recursive: true });
  const page = join(root, "pages", "Example.vue");
  await writeFile(
    page,
    '<template><input tabindex="-1" data-ui-field="text" /><button tabindex="-1" data-ui-button="primary">сохранить</button></template>',
  );
  assert.deepEqual(await check(root), []);
  await writeFile(
    page,
    '<template><input /><button>сохранить</button><button data-ui-button="custom">ещё</button></template><style>[data-ui-button] { color: red }</style>',
  );
  const failures = (await check(root)).join("\n");
  assert.match(failures, /обходе по Tab.*Example.vue/);
  assert.match(failures, /поле без стандарта.*Example.vue/);
  assert.match(failures, /Элемент вне реестра.*button/);
  assert.match(failures, /Оформление вариантов.*Example.vue/);
});
