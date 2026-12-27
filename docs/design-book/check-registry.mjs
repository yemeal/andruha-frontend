import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "vue/compiler-sfc";
import postcss from "postcss";
import "./inventory.js";
import { checkIndex } from "./component-index.mjs";
import { checkMotion } from "./check-motion.mjs";

const sourceRoot = fileURLToPath(new URL("../../src/", import.meta.url));
const controls = new Set([
  "button",
  "input",
  "textarea",
  "select",
  "a",
  "RouterLink",
  "dialog",
]);
const interactiveRoles = new Set([
  "button",
  "link",
  "dialog",
  "textbox",
  "switch",
  "checkbox",
  "combobox",
  "radio",
  "tab",
  "menuitem",
]);
const identityAttributes = new Set([
  "class",
  ":class",
  "type",
  ":type",
  "role",
  ":role",
  "aria-label",
  ":aria-label",
  "name",
  ":name",
  ":is",
  "href",
  ":href",
  "to",
  ":to",
  "v-model",
  "@click",
]);

const buttonVariants = new Set(["primary", "secondary", "danger", "icon"]);
const fieldVariants = new Set(["text", "multiline", "search", "composer"]);

function properties(node) {
  const entries = node.props.map((prop) => {
    if (prop.type === 6) return [prop.name, prop.value?.content ?? ""];
    const arg = prop.arg?.content ?? "";
    const name =
      prop.name === "bind"
        ? ":" + arg
        : prop.name === "on"
          ? "@" + arg
          : "v-" + prop.name;
    return [name, prop.exp?.content ?? ""];
  });
  return Object.fromEntries(entries);
}

// Идентичность не зависит от строк, отступов и порядка атрибутов.
// Повтор одного и того же элемента учитывается по числу его деклараций.
export function scanTemplate(source, file) {
  const { descriptor, errors } = parse(source, { filename: file });
  if (errors.length) throw new Error(file + ": " + errors.join("\n"));
  const result = [];
  function visit(node, fieldGroup) {
    if (node.type === 1) {
      const props = properties(node);
      const field = props["data-ui-field"];
      const button = props["data-ui-button"];
      const boundButton = props[":data-ui-button"];
      const choice = boundButton
        ?.trim()
        .match(/^[^?]+\?\s*'([^']+)'\s*:\s*'([^']+)'$/u);
      const validButton =
        buttonVariants.has(button) ||
        Boolean(choice && choice.slice(1).every((v) => buttonVariants.has(v)));
      const textInput =
        node.tag === "textarea" ||
        (node.tag === "input" &&
          ["", "text", "email", "password", "search", "url", "tel"].includes(
            props.type ?? "",
          ));
      const validField =
        textInput &&
        (node.tag === "textarea"
          ? field === "multiline" || fieldGroup === "composer"
          : field === "text" ||
            fieldGroup === "search" ||
            fieldGroup === "composer");
      const invalid =
        (field !== undefined && !fieldVariants.has(field)) ||
        ((button !== undefined || boundButton !== undefined) &&
          (!validButton || node.tag !== "button")) ||
        (textInput && !validField) ||
        ":data-ui-field" in props;
      const standard = (node.tag === "button" && validButton) || validField;
      if (field === "search" || field === "composer") fieldGroup = field;
      const dynamicButton =
        node.tag === "component" && /['"]button['"]/.test(props[":is"] ?? "");
      const tabTarget =
        (controls.has(node.tag) && node.tag !== "dialog") ||
        dynamicButton ||
        "tabindex" in props ||
        ":tabindex" in props;
      const inTabOrder =
        tabTarget &&
        (":tabindex" in props ||
          (props.tabindex !== "-1" && (!validField || "tabindex" in props)));
      const customRole =
        interactiveRoles.has(props.role) ||
        /['"](button|link|dialog|textbox|switch|checkbox|combobox|radio|tab|menuitem)['"]/.test(
          props[":role"] ?? "",
        );
      const nativeTag =
        /^[a-z]/.test(node.tag) &&
        node.tag !== "component" &&
        node.tag !== "template";
      const handledSurface =
        nativeTag && ("@click" in props || "@dblclick" in props);
      if (
        inTabOrder ||
        invalid ||
        controls.has(node.tag) ||
        dynamicButton ||
        customRole ||
        handledSurface
      ) {
        const attrs = Object.entries(props)
          .filter(([name]) => identityAttributes.has(name))
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(
            ([name, value]) => name + "=" + value.trim().replace(/\s+/gu, " "),
          );
        result.push({
          file,
          line: node.loc.start.line,
          standard,
          invalid,
          inTabOrder,
          key: [node.tag, ...attrs].join("|"),
        });
      }
    }
    for (const child of node.children ?? []) visit(child, fieldGroup);
  }
  if (descriptor.template?.ast) visit(descriptor.template.ast);
  return result;
}

function checkStyles(css, file) {
  const findings = [];
  if (file === "ui/controls.css") return findings;
  const styles = postcss.parse(css);
  styles.walkRules((rule) => {
    if (/\[data-ui-(?:field|button)\b/u.test(rule.selector))
      findings.push(
        "Оформление вариантов принадлежит ui/controls.css: " +
          file +
          ":" +
          rule.source.start.line,
      );
  });
  styles.walkDecls(/^--ui-(?:control|field|error|key)-/u, (decl) => {
    findings.push(
      "Токен контролов задан вне ui/controls.css: " +
        file +
        ":" +
        decl.source.start.line,
    );
  });
  return findings;
}

async function designFiles(root) {
  const files = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const path = join(root, entry.name);
    if (entry.isDirectory()) files.push(...(await designFiles(path)));
    else if (entry.isFile() && /\.(?:vue|css)$/u.test(entry.name))
      files.push(path);
  }
  return files;
}

export async function check(root = sourceRoot) {
  const { inventory, componentGuide, handledSurfaces } =
    globalThis.andruhaDesignBook;
  const components = new Set(
    Object.keys(componentGuide).map((name) => "components/" + name + ".vue"),
  );
  const expected = new Map();
  const declarations = inventory
    .filter((row) => !row[7])
    .map(([file, line, , , , , key]) => [file, line, key]);
  for (const [file, line, key] of [...declarations, ...handledSurfaces]) {
    const id = file + "\n" + key;
    const entries = expected.get(id) ?? [];
    entries.push(file + ":" + line);
    expected.set(id, entries);
  }
  const findings = Object.entries(componentGuide)
    .filter(([, label]) => !label.trim())
    .map(([name]) => "Компонент без описания: " + name);
  for (const path of await designFiles(root)) {
    const file = relative(root, path).split(sep).join("/");
    const source = await readFile(path, "utf8");
    if (file.endsWith(".css")) {
      findings.push(...checkStyles(source, file));
      continue;
    }
    for (const style of parse(source, { filename: file }).descriptor.styles)
      findings.push(...checkStyles(style.content, file));
    if (
      file !== "App.vue" &&
      !file.startsWith("pages/") &&
      !components.delete(file)
    )
      findings.push("Компонент вне реестра: " + file);
    for (const node of scanTemplate(source, file)) {
      // Согласованный макет профиля требует управление с клавиатуры.
      const profileKeyboard =
        file.startsWith("components/profile/") ||
        (file === "components/SegmentedControl.vue" &&
          node.key === "input|:name=name|type=radio") ||
        (file === "components/ChatInfoPanel.vue" &&
          node.key ===
            "button|@click=back|aria-label=назад|class=round peer-close|type=button") ||
        (file === "components/SharedContent.vue" &&
          [
            "a|:href=item.url|class=shared-link",
            "button|@click=fetchPage|class=chat-action|type=button",
            "button|:aria-label=galleryLabel(-1)|@click=move(-1)|type=button",
            "button|:aria-label=galleryLabel(1)|@click=move(1)|type=button",
          ].includes(node.key)) ||
        (file === "components/SharedTile.vue" &&
          node.key ===
            "button|:aria-label=(video ? 'открыть видео ' : 'открыть фото ') + (item.attachment?.fileName ?? '')|@click=open|class=photo-tile|type=button") ||
        (file === "components/MessageAttachment.vue" &&
          node.key ===
            "button|:aria-label='скачать: ' + label|@click=download|class=message-attachment-action|type=button") ||
        (file === "pages/Messenger.vue" &&
          ([
            "button|@click=openSharedLink|type=button",
            "button|@click=openHeaderPhoto|aria-label=открыть фото или профиль собеседника|class=header-portrait|type=button",
            "button|@click=backFromProfile|aria-label=назад|class=round|type=button",
            "button|@click=loadOwnProfile|class=chat-action|type=button",
          ].includes(node.key) ||
            node.key.includes(
              "@click=ownProfileOpen ? ownProfilePane?.enterEdit()",
            )));
      if (node.inTabOrder && !profileKeyboard)
        findings.push(
          "Элемент участвует в обходе по Tab: " + file + ":" + node.line,
        );
      if (node.invalid)
        findings.push(
          "Неизвестный вариант или поле без стандарта: " +
            file +
            ":" +
            node.line,
        );
      if (node.standard) continue;
      const entries = expected.get(file + "\n" + node.key);
      if (!entries?.length)
        findings.push(
          "Элемент вне реестра: " + file + ":" + node.line + " " + node.key,
        );
      else entries.pop();
    }
  }
  for (const file of components)
    findings.push("Компонент удалён, обновите реестр: " + file);
  for (const entries of expected.values())
    for (const location of entries)
      findings.push(
        "Объявление изменено или удалено, обновите реестр: " + location,
      );
  return findings;
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const findings = [
    ...(await check()),
    ...(await checkMotion()),
    ...(await checkIndex()),
  ];
  if (findings.length) {
    console.error(findings.join("\n"));
    process.exitCode = 1;
  } else
    console.log(
      "Реестр совпадает с шаблонами и компонентами. Существующие декларации движения сохранены.",
    );
}
