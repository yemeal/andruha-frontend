import assert from "node:assert/strict";
import test from "node:test";
import { presenceText, presenceTitle } from "../src/ui/presence.ts";

test("presence distinguishes confirmed offline from an unavailable status", () => {
  const now = Date.parse("2026-12-09T12:00:00Z");
  const offline = { online: false, lastSeenAt: null };

  assert.equal(presenceText(undefined, now), "");
  assert.equal(presenceText(offline, now), "не в сети");
  assert.equal(presenceTitle(offline), undefined);
  assert.equal(presenceText({ ...offline, online: true }, now), "в сети");
  assert.equal(
    presenceText({ ...offline, lastSeenAt: now - 5 * 60_000 }, now),
    "в сети 5 минут назад",
  );
});
