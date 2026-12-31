import {
  type CanvasLike,
  renderMyYearToCanvas,
  renderOurYearToCanvas,
  shareCardSize,
} from "./canvas-card.js";
import type { ExportDocumentLike, ShareNavigatorLike } from "./export.js";
import {
  defaultShareCardFileName,
  exportShareCardPng,
  myYearCardFileName,
} from "./export.js";
import type { CommunitySnapshot, PersonalSnapshot } from "./schema.js";
import {
  buildMyYearPayload,
  buildOurYearPayload,
  type ChatPhraseId,
  type MyYearPayload,
  type OurYearPayload,
} from "./share-card.js";
import type { RenderContainer, RewindTheme, SlideRenderer } from "./theme.js";

export type ShareCardUiDeps = {
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
  theme: RewindTheme;
  telegramWebApp?: {
    downloadFile?: (params: { url: string; file_name: string }) => void;
  };
};

function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function platformUserAgent(): string {
  return typeof window.navigator.userAgent === "string"
    ? window.navigator.userAgent
    : "";
}

export function createFinalCardsRenderer(deps: ShareCardUiDeps): SlideRenderer {
  let phraseId: ChatPhraseId = "ya_ne_pridu";
  let portraitIndex = 0;
  let factKeys: string[] | null = null;

  const ourPayload = (): OurYearPayload =>
    buildOurYearPayload({ community: deps.community, phraseId });

  const myPayload = (): MyYearPayload | null =>
    buildMyYearPayload({
      community: deps.community,
      personal: deps.personal,
      portraitIndex,
      ...(factKeys === null ? {} : { factKeys }),
    });

  const drawOur = (canvas: HTMLCanvasElement): void => {
    renderOurYearToCanvas(canvas as unknown as CanvasLike, ourPayload());
  };

  const drawMy = (canvas: HTMLCanvasElement, payload: MyYearPayload): void => {
    renderMyYearToCanvas(canvas as unknown as CanvasLike, payload);
  };

  const saveCard = (
    canvas: HTMLCanvasElement,
    fileName: string,
    setHint: (text: string | null) => void,
    share: boolean,
  ): void => {
    if (typeof canvas.toBlob !== "function") {
      setHint(
        "Нажми и удерживай картинку выше, чтобы сохранить её на устройстве.",
      );
      return;
    }
    try {
      canvas.toBlob((blob) => {
        if (blob === null) {
          setHint("Не удалось собрать карточку. Попробуй ещё раз.");
          return;
        }
        const nav = window.navigator as unknown as ShareNavigatorLike;
        void exportShareCardPng(blob, {
          ...(share ? { navigator: nav } : {}),
          document: document as unknown as ExportDocumentLike,
          userAgent: platformUserAgent(),
          dataUrl: canvas.toDataURL("image/png"),
          ...(deps.telegramWebApp === undefined
            ? {}
            : { telegramWebApp: deps.telegramWebApp }),
          httpsUrl: null,
          fileName,
        })
          .then((outcome) => {
            setHint(outcome.hint ?? null);
          })
          .catch(() => {
            setHint("Не удалось сохранить карточку. Попробуй ещё раз.");
          });
      }, "image/png");
    } catch {
      setHint("Не удалось сохранить карточку. Попробуй ещё раз.");
    }
  };

  return {
    kind: "final_cards",
    render(slide, context) {
      const wrap = make("div", "final slide__content");
      wrap.dataset["slideId"] = slide.id;
      wrap.dataset["interactive"] = "true";
      wrap.append(make("div", "slide__chapter", "На память"));
      wrap.append(make("h1", "slide__title", "Итоги года"));
      wrap.append(
        make(
          "p",
          "final__intro",
          "Две независимые карточки 9:16 (1080×1920). Финальный экран без таймера: настраивай и сохраняй каждую отдельно.",
        ),
      );

      const nav =
        typeof window.navigator === "object" && window.navigator !== null
          ? (window.navigator as unknown as ShareNavigatorLike)
          : undefined;
      const canShare =
        nav !== undefined &&
        typeof nav.share === "function" &&
        typeof nav.canShare === "function";

      const grid = make("div", "final-grid");
      const hasMy = myPayload() !== null;

      const makeCardActions = (
        canvas: HTMLCanvasElement,
        fileName: string,
        hint: HTMLParagraphElement,
      ): HTMLElement => {
        const actions = make("div", "card-actions");
        const save = make("button", "button primary", "Сохранить PNG");
        save.type = "button";
        save.dataset["interactive"] = "true";
        save.addEventListener("click", () =>
          saveCard(
            canvas,
            fileName,
            (text) => {
              hint.textContent = text ?? "";
              hint.hidden = text === null;
            },
            false,
          ),
        );
        actions.append(save);
        if (canShare) {
          const share = make("button", "button", "Поделиться…");
          share.type = "button";
          share.dataset["interactive"] = "true";
          share.addEventListener("click", () =>
            saveCard(
              canvas,
              fileName,
              (text) => {
                hint.textContent = text ?? "";
                hint.hidden = text === null;
              },
              true,
            ),
          );
          actions.append(share);
        }
        return actions;
      };

      // --- Карточка «Наш год» ---
      const ourCard = make("article", "card-col");
      ourCard.dataset["card"] = "our";
      const ourCap = make("div", "card-cap");
      ourCap.append(make("b", undefined, "Наш год"));
      ourCap.append(
        make("span", undefined, "Общие итоги сообщества · 1080×1920"),
      );
      const ourCanvas = make("canvas", "card-preview");
      ourCanvas.setAttribute("aria-label", "Карточка Наш год");
      const ourHint = make("p", "card-hint");
      ourHint.hidden = true;
      ourCard.append(
        ourCap,
        ourCanvas,
        makeCardActions(ourCanvas, defaultShareCardFileName, ourHint),
        ourHint,
      );
      const phraseBlock = make("div", "field-block");
      phraseBlock.append(make("b", undefined, "Фраза из чата"));
      const phraseButtons = make("div", "field-btns");
      const phrases = ourPayload().phrases;
      for (const phrase of phrases) {
        const button = make("button", undefined, phrase.label);
        button.type = "button";
        button.dataset["interactive"] = "true";
        button.dataset["phrase"] = phrase.id;
        const sync = (): void => {
          button.classList.toggle("on", phrase.id === phraseId);
          button.setAttribute("aria-pressed", String(phrase.id === phraseId));
        };
        sync();
        button.addEventListener("click", () => {
          phraseId = phrase.id;
          drawOur(ourCanvas);
          for (const sibling of phraseButtons.querySelectorAll("button")) {
            const id = sibling.dataset["phrase"];
            sibling.classList.toggle("on", id === phraseId);
            sibling.setAttribute("aria-pressed", String(id === phraseId));
          }
        });
        phraseButtons.append(button);
      }
      phraseBlock.append(phraseButtons);
      ourCard.append(phraseBlock);
      grid.append(ourCard);

      // --- Карточка «Твой год» ---
      const initialMy = myPayload();
      let myCanvasEl: HTMLCanvasElement | null = null;
      if (initialMy !== null) {
        const myCard = make("article", "card-col");
        myCard.dataset["card"] = "my";
        const myCap = make("div", "card-cap");
        myCap.append(make("b", undefined, "Твой год"));
        myCap.append(
          make("span", undefined, "Личные итоги · без сумм и чужих имён"),
        );
        const myCanvas = make("canvas", "card-preview");
        myCanvasEl = myCanvas;
        myCanvas.setAttribute("aria-label", "Карточка Твой год");
        const myHint = make("p", "card-hint");
        myHint.hidden = true;
        myCard.append(
          myCap,
          myCanvas,
          makeCardActions(myCanvas, myYearCardFileName, myHint),
          myHint,
        );

        if (initialMy.candidates.length > 1) {
          const portraitBlock = make("div", "field-block");
          portraitBlock.append(
            make(
              "b",
              undefined,
              `Выбери портрет (${initialMy.candidates.length} подходящих · личные цифры не меняются)`,
            ),
          );
          const picks = make("div", "portrait-picks");
          const buttons: HTMLButtonElement[] = [];
          initialMy.candidates.forEach((candidate, index) => {
            const button = make("button");
            button.type = "button";
            button.dataset["interactive"] = "true";
            button.dataset["portrait"] = String(index);
            const title = make("span");
            title.append(make("b", undefined, candidate.title));
            title.append(make("small", undefined, candidate.tag));
            button.append(title);
            const sync = (): void => {
              const active = index === portraitIndex;
              button.classList.toggle("on", active);
              button.setAttribute("aria-pressed", String(active));
            };
            sync();
            button.addEventListener("click", () => {
              portraitIndex = index;
              const payload = myPayload();
              if (payload !== null) drawMy(myCanvas, payload);
              buttons.forEach((entry) => {
                const active =
                  Number(entry.dataset["portrait"]) === portraitIndex;
                entry.classList.toggle("on", active);
                entry.setAttribute("aria-pressed", String(active));
              });
            });
            buttons.push(button);
            picks.append(button);
          });
          portraitBlock.append(picks);
          myCard.append(portraitBlock);
        } else {
          myCard.append(
            make(
              "p",
              "card-note",
              "Подходит ровно 1 портрет — переключатель образов скрыт.",
            ),
          );
        }

        if (initialMy.availableFacts.length > 1) {
          const factsBlock = make("div", "field-block");
          factsBlock.append(make("b", undefined, "Личные цифры (до 3)"));
          const factBtns = make("div", "field-btns");
          const activeKeys = new Set(initialMy.facts.map((fact) => fact.key));
          const sync = (): void => {
            for (const sibling of factBtns.querySelectorAll("button")) {
              const key = sibling.dataset["fact"] ?? "";
              sibling.classList.toggle("on", activeKeys.has(key));
              sibling.setAttribute("aria-pressed", String(activeKeys.has(key)));
            }
          };
          for (const fact of initialMy.availableFacts) {
            const button = make(
              "button",
              undefined,
              `${fact.value} ${fact.unit1} ${fact.unit2}`.trim(),
            );
            button.type = "button";
            button.dataset["interactive"] = "true";
            button.dataset["fact"] = fact.key;
            button.addEventListener("click", () => {
              if (activeKeys.has(fact.key)) {
                if (activeKeys.size <= 1) return;
                activeKeys.delete(fact.key);
              } else {
                if (activeKeys.size >= 3) {
                  const first = activeKeys.values().next().value;
                  if (typeof first === "string") activeKeys.delete(first);
                }
                activeKeys.add(fact.key);
              }
              factKeys = [...activeKeys];
              const payload = myPayload();
              if (payload !== null) drawMy(myCanvas, payload);
              sync();
            });
            factBtns.append(button);
          }
          sync();
          factsBlock.append(factBtns);
          myCard.append(factsBlock);
        }
        grid.append(myCard);
      }

      if (!hasMy) {
        grid.classList.add("final-grid--single");
      }
      wrap.append(grid);

      const footer = make("div", "final-footer");
      footer.append(
        make(
          "p",
          "final-footer__text",
          hasMy
            ? "Каждая карточка настраивается и сохраняется в PNG 1080×1920 отдельно. В личной карточке нет денежных сумм, чужих имён и напарников."
            : "Для профиля 0/0 или personal = null доступна полноценная общая карточка «Наш год». Вымышленная личная роль не назначается.",
        ),
      );
      const restart = make("button", "button primary", "↻ Смотреть сначала");
      restart.type = "button";
      restart.dataset["interactive"] = "true";
      restart.addEventListener("click", () => context.replay());
      footer.append(restart);
      wrap.append(footer);
      wrap.append(
        make(
          "p",
          "card-note",
          `${shareCardSize.width}×${shareCardSize.height} · карточки собираются локально на устройстве`,
        ),
      );

      drawOur(ourCanvas);
      const currentMy = myPayload();
      if (myCanvasEl !== null && currentMy !== null) {
        drawMy(myCanvasEl, currentMy);
      }

      (context.container as unknown as RenderContainer).replaceChildren(wrap);
    },
  };
}

export const createShareCardRenderer = createFinalCardsRenderer;
