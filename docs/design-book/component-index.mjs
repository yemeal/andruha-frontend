import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "vue/compiler-sfc";
import ts from "typescript";

const root = fileURLToPath(new URL("../../src/", import.meta.url));
const output = new URL("components.js", import.meta.url);

// Учитываем и объявления типов TypeScript, и параметры времени выполнения в JS.
function declarations(descriptor, file, aliases) {
  const props = new Set(),
    events = new Set(),
    slots = new Set(),
    uses = [];
  const script = ts.createSourceFile(
    file,
    descriptor.scriptSetup?.content ?? "",
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  // Составные контракты редактора профиля и группы используют локальные
  // псевдонимы типов, пересечения и объединения с общими свойствами.
  const aliasesByName = new Map(
    script.statements
      .filter(ts.isTypeAliasDeclaration)
      .map((node) => [node.name.text, node.type]),
  );
  function members(type) {
    if (ts.isUnionTypeNode(type) || ts.isIntersectionTypeNode(type))
      return type.types.flatMap(members);
    if (ts.isParenthesizedTypeNode(type)) return members(type.type);
    if (ts.isTypeReferenceNode(type)) {
      const alias = aliasesByName.get(type.typeName.getText(script));
      if (alias) return members(alias);
    }
    if (ts.isTypeLiteralNode(type)) return [...type.members];
    throw new Error(
      file + " — неизвестный тип контракта " + type.getText(script),
    );
  }
  function visit(node) {
    if (
      ts.isImportDeclaration(node) &&
      node.importClause?.name &&
      !node.importClause.isTypeOnly &&
      node.moduleSpecifier.text.endsWith(".vue")
    ) {
      const path = join(file, "..", node.moduleSpecifier.text)
        .split(sep)
        .join("/");
      aliases.set(
        node.importClause.name.text,
        path.slice("components/".length, -4),
      );
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const macro = node.expression.text;
      const arg = node.arguments[0];
      if (macro === "defineModel") {
        const name = arg && ts.isStringLiteral(arg) ? arg.text : "modelValue";
        props.add(name);
        events.add("update:" + name);
      } else if (macro === "defineProps" || macro === "defineEmits") {
        const target = macro === "defineProps" ? props : events;
        const type = node.typeArguments?.[0];
        const fields = type
          ? members(type)
          : (arg?.properties ?? arg?.elements);
        if (!fields)
          throw new Error(
            file + " — добавьте разбор " + macro + " в component-index.mjs",
          );
        for (const field of fields) {
          const name =
            field.name?.text ??
            field.text ??
            field.parameters?.[0]?.type?.literal?.text;
          if (!name)
            throw new Error(
              file + " — неизвестное поле " + field.getText(script),
            );
          target.add(name);
        }
      }
    }
    // Иконку можно передавать как значение в конфигурацию меню.
    if (ts.isPropertyAssignment(node) && node.name.getText(script) === "icon") {
      const icon = node.initializer;
      for (const value of ts.isConditionalExpression(icon)
        ? [icon.whenTrue, icon.whenFalse]
        : [icon])
        if (ts.isIdentifier(value) && aliases.has(value.text))
          uses.push(aliases.get(value.text));
    }
    ts.forEachChild(node, visit);
  }
  visit(script);
  function template(node) {
    if (node.type === 1) {
      if (node.tag === "slot")
        slots.add(
          node.props.find((p) => p.name === "name")?.value?.content ??
            "default",
        );
      if (aliases.has(node.tag)) uses.push(aliases.get(node.tag));
    }
    for (const child of node.children ?? []) template(child);
  }
  if (descriptor.template?.ast) template(descriptor.template.ast);
  return { props: [...props], events: [...events], slots: [...slots], uses };
}

export async function componentIndex(sourceRoot = root) {
  const files = (await readdir(sourceRoot, { recursive: true }))
    .filter((f) => f.endsWith(".vue"))
    .map((f) => f.split(sep).join("/"))
    .sort();
  const names = files
    .filter((f) => f.startsWith("components/"))
    .map((f) => f.slice("components/".length, -4));
  const owners = new Map(names.map((name) => [name, []]));
  const interfaces = new Map();
  for (const file of files) {
    const source = await readFile(join(sourceRoot, file), "utf8");
    const { descriptor, errors } = parse(source, { filename: file });
    if (errors.length) throw new Error(file + ": " + errors.join("\n"));
    const aliases = new Map(names.map((n) => [basename(n), n]));
    const { uses, ...contract } = declarations(descriptor, file, aliases);
    for (const used of uses) owners.get(used)?.push(file);
    interfaces.set(file, contract);
  }
  for (const file of (await readdir(sourceRoot, { recursive: true }))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => f.split(sep).join("/"))
    .sort()) {
    const source = await readFile(join(sourceRoot, file), "utf8");
    if (!source.includes(".vue")) continue;
    const script = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    for (const node of script.statements) {
      if (
        !ts.isImportDeclaration(node) ||
        node.importClause?.isTypeOnly ||
        !node.moduleSpecifier.text.endsWith(".vue")
      )
        continue;
      const path = join(file, "..", node.moduleSpecifier.text)
        .split(sep)
        .join("/");
      if (path.startsWith("components/"))
        owners.get(path.slice("components/".length, -4))?.push(file);
    }
  }
  return names.map((name) => ({
    name,
    ...interfaces.get("components/" + name + ".vue"),
    owners: [...new Set(owners.get(name))],
  }));
}

export async function renderIndex() {
  const rows = await componentIndex();
  return (
    "// Генерируется командой npm run design:index из исходных компонентов.\nconst componentIndex = [\n" +
    rows.map((row) => "  " + JSON.stringify(row) + ",").join("\n") +
    "\n];\n"
  );
}

export async function checkIndex() {
  const actual = await readFile(output, "utf8");
  return actual.replaceAll("\r\n", "\n") === (await renderIndex())
    ? []
    : [
        "Изменились интерфейсы или места использования компонентов. Выполните npm run design:index.",
      ];
}
if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
  await writeFile(output, await renderIndex());
