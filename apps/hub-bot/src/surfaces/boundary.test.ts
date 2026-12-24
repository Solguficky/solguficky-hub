import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  app,
  type Import,
  inside,
  relativeImports,
  shown,
  sources,
} from "../../testkit/imports.js";

// Раскладка пакета ботов (ADR-064, пп. 18–19; ADR-068, п. 1): общий код
// процесса — `src/core`, аукционное дерево `src/auction-ui` и `gen/` — у
// поверхностей одни, а свои у каждой только экраны, тексты и клиенты своего
// сценария в `src/surfaces/<поверхность>`. Поверхности не импортируют друг
// друга, а общий код не знает ни одной: функция, которой место у нескольких,
// уходит в общий код, а не копируется. Знать все поверхности могут только
// выбор процесса `src/main.ts` и test kit (`testkit/`): один kit гоняет все.

const src = path.join(app, "src");
const testkit = path.join(app, "testkit");

type Zone =
  | "core"
  | "tree"
  | "mini-app"
  | "hub"
  | "auction"
  | "support"
  | "kit"
  | "gen"
  | "main"
  | "outside";

const zoneOf = (file: string): Zone => {
  if (!inside(file, app)) return "outside";
  if (inside(file, path.join(app, "gen"))) return "gen";
  if (file === path.join(src, "main.ts")) return "main";
  if (inside(file, path.join(src, "auction-ui"))) return "tree";
  if (inside(file, path.join(src, "core"))) return "core";
  if (inside(file, path.join(src, "mini-app"))) return "mini-app";
  if (inside(file, path.join(testkit, "lint"))) return "core";
  if (file === path.join(testkit, "imports.ts")) return "core";
  if (file === path.join(testkit, "tracing.ts")) return "core";
  if (inside(file, path.join(src, "surfaces", "auction"))) return "auction";
  if (inside(file, path.join(src, "surfaces", "hub"))) return "hub";
  if (inside(file, path.join(src, "surfaces", "support"))) return "support";
  if (inside(file, testkit)) return "kit";
  // Сами тесты раскладки читают исходники и к поверхностям не относятся.
  return "core";
};

const allowed: Record<Zone, readonly Zone[]> = {
  // Перевод ответов Auction в словарь дерева общий, поэтому общий код знает
  // дерево; дерево общего кода не знает (его `boundary.test.ts`).
  core: ["core", "tree", "gen", "outside"],
  tree: ["tree", "gen", "outside"],
  // Mini App — отдельный процесс, не поверхность бота: он берёт только общий
  // код и сгенерированный контракт, без grammY-поверхностей и тестового kit.
  "mini-app": ["mini-app", "core", "gen", "outside"],
  // Тесты поверхности берут kit; kit знает обе, но поверхность через него
  // другую не импортирует: прямых импортов между ними тест не пропускает.
  hub: ["hub", "core", "tree", "kit", "gen", "outside"],
  auction: ["auction", "core", "tree", "kit", "gen", "outside"],
  // Поддержке аукционное дерево не нужно: экранов у неё нет (ADR-068).
  support: ["support", "core", "kit", "gen", "outside"],
  kit: ["kit", "hub", "auction", "support", "core", "tree", "gen", "outside"],
  gen: ["gen", "outside"],
  main: ["main", "core", "hub", "auction", "support", "outside"],
  outside: [],
};

const scanned = ["src", "testkit"].flatMap((dir) =>
  sources(path.join(app, dir)),
);

const crossingsFrom = (zone: Zone): Import[] =>
  scanned
    .filter((file) => zoneOf(file) === zone)
    .flatMap(relativeImports)
    .filter(({ target }) => !allowed[zone].includes(zoneOf(target)))
    .map(shown);

describe("package layout", () => {
  it.each(["hub", "auction", "support"] as const)(
    "keeps the %s surface off the other surfaces",
    (zone) => {
      expect(crossingsFrom(zone)).toEqual([]);
    },
  );

  // Зоны выше смотрят на прямые импорты и разрешают тестам поверхностей kit,
  // а kit знает обе поверхности. Прод-код поэтому не импортирует ничего из
  // `testkit/`: иначе через kit одна поверхность дотянулась бы до другой, а
  // сборка утянула бы тестовый код в `dist`.
  it("keeps production code off the test kit", () => {
    const crossings = scanned
      .filter((file) => inside(file, src) && !file.endsWith(".test.ts"))
      .flatMap(relativeImports)
      .filter(({ target }) => inside(target, testkit))
      .map(shown);
    expect(crossings).toEqual([]);
  });

  it("keeps the shared core off the surfaces", () => {
    expect(crossingsFrom("core")).toEqual([]);
  });

  // Самопроверка: поверхности видны сканеру и берут общий код, иначе пустые
  // списки выше ничего не доказывают. Дерево берут только поверхности с
  // аукционом: у поддержки экранов нет.
  const importsOf = (zone: Zone) =>
    scanned
      .filter((file) => zoneOf(file) === zone)
      .flatMap(relativeImports)
      .map(({ target }) => zoneOf(target));

  it.each(["hub", "auction"] as const)(
    "sees the %s surface importing the core and the tree",
    (zone) => {
      expect(importsOf(zone)).toContain("core");
      expect(importsOf(zone)).toContain("tree");
    },
  );

  it("sees the support surface importing the core", () => {
    expect(importsOf("support")).toContain("core");
  });

  it("keeps Mini App on the shared core and generated contract", () => {
    const zones = new Set(
      scanned
        .filter((file) => zoneOf(file) === "mini-app")
        .flatMap(relativeImports)
        .map(({ target }) => zoneOf(target)),
    );
    expect([...zones].sort()).toEqual(["core", "gen", "mini-app"]);
  });
});
