import assert from "node:assert/strict";
import test from "node:test";
import { normalizeUsername, parseUsername } from "../src/username.ts";

test("при регистрации ник можно не задавать, а установленный нельзя стереть", () => {
  assert.deepEqual(parseUsername("  "), { username: "", error: "" });
  assert.ok(parseUsername("", "sasha").error);
  assert.ok(parseUsername("@").error);
});

test("ник для сохранения и поиска совпадает независимо от регистра и @", () => {
  for (const input of ["fox_12", " @Fox_12  ", "FOX_12"]) {
    assert.deepEqual(parseUsername(input), { username: "fox_12", error: "" });
    assert.equal(normalizeUsername(input), "fox_12");
  }
});

test("ограничения длины и алфавита применяются к нику без префикса", () => {
  for (const input of ["a_1", "@" + "a".repeat(32)])
    assert.equal(parseUsername(input).error, "");
  for (const input of ["@ab", "a".repeat(33), "лис", "@@fox", "a.b", "a b"])
    assert.ok(parseUsername(input).error, input);
});
