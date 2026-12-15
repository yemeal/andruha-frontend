import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";
import ts from "typescript";
import { parse } from "vue/compiler-sfc";

const sourceRoot = fileURLToPath(new URL("../../src/", import.meta.url));
const baselineFile = new URL("motion-baseline.json", import.meta.url);
const normalized = (value) =>
  value
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/\s*,\s*/gu, ",");
const printer = ts.createPrinter({ removeComments: true });

function cssMotion(css, keys) {
  const tree = postcss.parse(css);
  tree.walkDecls((decl) => {
    const parents = [];
    let frames = false;
    for (let p = decl.parent; p && p.type !== "root"; p = p.parent) {
      if (p.type === "atrule") {
        parents.unshift("@" + p.name + " " + normalized(p.params));
        if (p.name.endsWith("keyframes")) frames = true;
      } else if (p.type === "rule") parents.unshift(normalized(p.selector));
    }
    if (
      !frames &&
      !/^(?:animation(?:-|$)|transition(?:-|$)|--chat-motion-|--chat-modal-ease$)/u.test(
        decl.prop,
      )
    )
      return;
    const property = parents.join(" > ") + " | " + decl.prop;
    const important = decl.important ? " !important" : "";
    // Учитываем каждый переход отдельно, чтобы можно было дописать новый эффект.
    const values = /^(animation|transition)$/u.test(decl.prop)
      ? postcss.list.comma(decl.value)
      : [decl.value];
    keys.set(
      property,
      values.map((value) => normalized(value) + important),
    );
  });
}

function scriptMotion(script, file, keys) {
  const tree = ts.createSourceFile(
    file,
    script,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const print = (n) => printer.printNode(ts.EmitHint.Unspecified, n, tree);
  function visit(node) {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const call = node.expression;
      const method = ts.isPropertyAccessExpression(call)
        ? call.name.text
        : ts.isIdentifier(call)
          ? call.text
          : "";
      const args = node.arguments ?? [];
      const namedFrame =
        method === "requestAnimationFrame" &&
        args[0] &&
        ts.isIdentifier(args[0]);
      if (
        ["animate", "startViewTransition", "Lenis"].includes(method) ||
        namedFrame
      ) {
        const key = "JS | " + method;
        const signature = args.map(print).join(", ");
        const values = keys.get(key) ?? [];
        values.push(signature);
        keys.set(key, values);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

function vueTransitions(node, keys) {
  if (node.type === 1) {
    const parts = node.props.map((p) =>
      p.type === 6
        ? [p.name, p.value?.content]
        : [p.name + ":" + (p.arg?.content ?? ""), p.exp?.content],
    );
    const isTransition =
      ["Transition", "TransitionGroup"].includes(node.tag) ||
      parts.some(
        ([name, v]) => name === "bind:is" && v?.includes("TransitionGroup"),
      );
    if (isTransition) {
      const values = parts
        .filter(([k]) =>
          [
            "name",
            "bind:name",
            "bind:css",
            "bind:move-class",
            "bind:is",
            "bind:",
          ].includes(k),
        )
        .map(([k, v]) => k + "=" + normalized(v ?? ""))
        .sort();
      const key = "Vue | " + node.tag;
      keys.set(key, [...(keys.get(key) ?? []), values.join(" | ")]);
    }
  }
  for (const child of node.children ?? []) vueTransitions(child, keys);
}

export async function collectMotion(root = sourceRoot) {
  const keys = new Map();
  async function visitDir(dir) {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort(
      (a, b) => a.name.localeCompare(b.name, "en"),
    )) {
      const file = join(dir, entry.name);
      if (entry.isDirectory()) {
        await visitDir(file);
        continue;
      }
      if (!/\.(css|vue|ts)$/u.test(file)) continue;
      const src = await readFile(file, "utf8");
      if (file.endsWith(".css")) cssMotion(src, keys);
      else if (file.endsWith(".ts")) scriptMotion(src, file, keys);
      else {
        const { descriptor, errors } = parse(src, { filename: file });
        if (errors.length) throw new Error(file + ": " + errors.join("\n"));
        for (const style of descriptor.styles) cssMotion(style.content, keys);
        for (const script of [descriptor.scriptSetup, descriptor.script])
          if (script) scriptMotion(script.content, file, keys);
        if (descriptor.template?.ast)
          vueTransitions(descriptor.template.ast, keys);
      }
    }
  }
  await visitDir(root);
  return Object.fromEntries(
    [...keys].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

export function missingMotion(expected, actual) {
  const findings = [];
  for (const [key, required] of Object.entries(expected)) {
    const values = [...(actual[key] ?? [])];
    for (const value of required) {
      const i = values.indexOf(value);
      if (i < 0)
        findings.push(
          "Исчезло или изменилось движение: " + key + " → " + value,
        );
      else values.splice(i, 1);
    }
  }
  return findings;
}

export async function checkMotion(root = sourceRoot) {
  const baseline = JSON.parse(await readFile(baselineFile, "utf8"));
  return missingMotion(baseline, await collectMotion(root));
}
