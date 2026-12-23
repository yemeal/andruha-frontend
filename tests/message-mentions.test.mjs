import assert from "node:assert/strict";
import test from "node:test";
import { messageParts } from "../src/messaging/links.ts";

test("упоминания сохраняют написание, пробелы и знаки препинания", () => {
  const longest = "A".repeat(32);
  const text = "Привет, @Fox_12!\n(@abc)  «@" + longest + "», @fox_12";
  const parts = messageParts(text);
  assert.equal(parts.map((part) => part.text).join(""), text);
  assert.deepEqual(
    parts.filter((part) => part.mention).map((part) => part.mention),
    ["fox_12", "abc", longest.toLowerCase(), "fox_12"],
  );
});

test("не выделяются почта, части слов, двойные @ и некорректные ники", () => {
  const text =
    "mail@example.org ты@fox @foxя @fox\u0301 @ab @@fox @fox@bar @лис /@fox @" +
    "x".repeat(33);
  assert.deepEqual(messageParts(text), [{ text }]);
});

test("упоминания не делят ссылки и не меняют номера их карточек", () => {
  const text = "@fox https://example.org/@name?q=@user, @cat www.test.ru/a";
  const parts = messageParts(text);
  assert.deepEqual(
    parts.flatMap((part) => part.mention ?? []),
    ["fox", "cat"],
  );
  assert.deepEqual(
    parts
      .filter((part) => part.url)
      .map((part) => [part.ordinal, part.url.href]),
    [
      [0, "https://example.org/@name?q=@user"],
      [1, "https://www.test.ru/a"],
    ],
  );
  assert.equal(parts.map((part) => part.text).join(""), text);
});
