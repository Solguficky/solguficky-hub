import {
  type CanvasLike,
  renderMyYearToCanvas,
  renderOurYearToCanvas,
} from "./canvas-card.js";
import {
  defaultShareCardFileName,
  detectExportPlatform,
  type ExportDocumentLike,
  type ExportOutcome,
  exportShareCardPng,
  myYearCardFileName,
  type ShareNavigatorLike,
  sharePreparedFile,
} from "./export.js";
import type { CommunitySnapshot, PersonalSnapshot } from "./schema.js";
import {
  buildMyYearPayload,
  buildOurYearPayload,
  type ChatPhraseId,
  factSummary,
  type MyYearPayload,
  type OurYearPayload,
} from "./share-card.js";
import type { RenderContainer, RewindTheme, SlideRenderer } from "./theme.js";

export type ShareCardUiDeps = {
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
  theme: RewindTheme;
};

const exportErrorMessage = "Не удалось подготовить открытку. Попробуй ещё раз.";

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

type CardStatus = "idle" | "preparing" | "ready" | "failed";

type CardController = {
  kind: "our" | "my";
  canvas: HTMLCanvasElement;
  article: HTMLElement;
  save: HTMLButtonElement;
  share: HTMLButtonElement | null;
  retry: HTMLButtonElement;
  hint: HTMLParagraphElement;
  fallback: HTMLImageElement;
  fileName: string;
  revision: number;
  content: Blob | null;
  file: File | null;
  status: CardStatus;
  draw: () => boolean;
  prepare: () => void;
  resetPresentation: () => void;
  syncButtons: () => void;
};

function scrollPickerIntoView(
  container: HTMLElement,
  button: HTMLElement | undefined,
): void {
  if (button === undefined) return;
  const containerRect = container.getBoundingClientRect();
  const buttonRect = button.getBoundingClientRect();
  if (buttonRect.top < containerRect.top) {
    container.scrollTop -= containerRect.top - buttonRect.top;
  } else if (buttonRect.bottom > containerRect.bottom) {
    container.scrollTop += buttonRect.bottom - containerRect.bottom;
  }
  if (buttonRect.left < containerRect.left) {
    container.scrollLeft -= containerRect.left - buttonRect.left;
  } else if (buttonRect.right > containerRect.right) {
    container.scrollLeft += buttonRect.right - containerRect.right;
  }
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

  return {
    kind: "final_cards",
    render(slide, context) {
      const wrap = make("div", "final slide__content");
      wrap.dataset["slideId"] = slide.id;
      wrap.dataset["interactive"] = "true";
      wrap.append(make("div", "slide__chapter", "На память"));
      wrap.append(make("h1", "slide__title", "Итоги года"));

      const initialMy = myPayload();
      const hasMy = initialMy !== null;
      wrap.append(
        make(
          "p",
          "final__intro",
          hasMy
            ? "Выбери, что оставить на память"
            : "Выбери фразу для нашей открытки",
        ),
      );

      const nav =
        typeof window !== "undefined" &&
        typeof window.navigator === "object" &&
        window.navigator !== null
          ? (window.navigator as unknown as ShareNavigatorLike)
          : undefined;
      const canShareApi =
        nav !== undefined &&
        typeof nav.share === "function" &&
        typeof nav.canShare === "function";
      const userAgent = platformUserAgent();

      const grid = make("div", "final-grid");
      let ourArticle: HTMLElement | null = null;
      let myArticle: HTMLElement | null = null;

      if (hasMy) {
        const jumps = make("div", "final-jumps");
        for (const [target, label] of [
          ["our", "Наш год"],
          ["my", "Твой год"],
        ] as const) {
          const jump = make("button", "button", label);
          jump.type = "button";
          jump.dataset["interactive"] = "true";
          jump.dataset["jump"] = target;
          jump.addEventListener("click", () => {
            const article = target === "our" ? ourArticle : myArticle;
            if (article === null) return;
            try {
              article.scrollIntoView({
                behavior: context.reducedMotion ? "auto" : "smooth",
                block: "start",
              });
            } catch {
              // В среде без scrollIntoView кнопка просто ничего не делает.
            }
          });
          jumps.append(jump);
        }
        wrap.append(jumps);
      }

      const setHint = (card: CardController, text: string | null): void => {
        card.hint.textContent = text ?? "";
        card.hint.hidden = text === null;
      };

      const clearTransient = (card: CardController): void => {
        setHint(card, null);
        card.fallback.hidden = true;
        card.fallback.removeAttribute("src");
        card.retry.hidden = true;
      };

      const failCard = (card: CardController, revision: number): void => {
        if (card.revision !== revision) return;
        card.status = "failed";
        card.content = null;
        card.file = null;
        setHint(card, exportErrorMessage);
        card.retry.hidden = false;
        card.syncButtons();
      };

      const makeCard = (
        kind: "our" | "my",
        fileName: string,
        ariaLabel: string,
        draw: () => boolean,
      ): CardController => {
        const article = make("article", "card-col");
        article.dataset["card"] = kind;
        const cap = make("div", "card-cap");
        cap.append(
          make("b", undefined, kind === "our" ? "Наш год" : "Твой год"),
        );
        if (kind === "my") {
          cap.append(make("span", undefined, "Только твои итоги"));
        }
        const canvas = make("canvas", "card-preview");
        canvas.setAttribute("aria-label", ariaLabel);
        const hint = make("p", "card-hint");
        hint.hidden = true;
        const fallback = make("img", "card-fallback");
        fallback.alt = "Готовая открытка";
        fallback.hidden = true;
        const actions = make("div", "card-actions");
        const save = make("button", "button primary", "Сохранить");
        save.type = "button";
        save.dataset["interactive"] = "true";
        save.disabled = true;
        let share: HTMLButtonElement | null = null;
        if (canShareApi) {
          share = make("button", "button", "Поделиться…");
          share.type = "button";
          share.dataset["interactive"] = "true";
          share.disabled = true;
        }
        const retry = make("button", "button", "Повторить");
        retry.type = "button";
        retry.dataset["interactive"] = "true";
        retry.hidden = true;
        actions.append(save);
        if (share !== null) actions.append(share);
        actions.append(retry);

        const card: CardController = {
          kind,
          canvas,
          article,
          save,
          share,
          retry,
          hint,
          fallback,
          fileName,
          revision: 0,
          content: null,
          file: null,
          status: "idle",
          draw,
          prepare: () => {
            const revision = ++card.revision;
            card.content = null;
            card.file = null;
            card.status = "preparing";
            card.fallback.hidden = true;
            card.fallback.removeAttribute("src");
            card.retry.hidden = true;
            card.syncButtons();
            const ok = card.draw();
            if (!ok) {
              failCard(card, revision);
              return;
            }
            if (typeof card.canvas.toBlob !== "function") {
              failCard(card, revision);
              return;
            }
            try {
              card.canvas.toBlob((blob) => {
                try {
                  if (card.revision !== revision) return;
                  if (blob === null) {
                    failCard(card, revision);
                    return;
                  }
                  card.content = blob;
                  try {
                    card.file = new File([blob], card.fileName, {
                      type: "image/png",
                    });
                  } catch {
                    card.file = null;
                  }
                  if (card.file === null) {
                    failCard(card, revision);
                    return;
                  }
                  card.status = "ready";
                  card.syncButtons();
                } catch {
                  failCard(card, revision);
                }
              }, "image/png");
            } catch {
              failCard(card, revision);
            }
          },
          resetPresentation: () => {
            clearTransient(card);
            card.prepare();
          },
          syncButtons: () => {
            const ready =
              card.status === "ready" &&
              card.file !== null &&
              card.content !== null;
            card.save.disabled = !ready;
            if (card.share === null) return;
            let canShare = false;
            if (
              ready &&
              card.file !== null &&
              nav !== undefined &&
              typeof nav.canShare === "function"
            ) {
              try {
                canShare = nav.canShare({ files: [card.file] }) === true;
              } catch {
                canShare = false;
              }
            }
            card.share.disabled = !canShare;
          },
        };

        save.addEventListener("click", () => {
          if (card.status !== "ready" || card.content === null) return;
          const revision = card.revision;
          const content = card.content;
          setHint(card, null);
          void exportShareCardPng(content, {
            document: document as unknown as ExportDocumentLike,
            userAgent,
            fileName: card.fileName,
          })
            .then((outcome) => {
              try {
                if (card.revision !== revision) return;
                setHint(card, outcome.hint ?? null);
                const platform = detectExportPlatform(userAgent);
                if (
                  outcome.dataUrl !== undefined &&
                  outcome.dataUrl.startsWith("data:image/png") &&
                  (platform !== "desktop" || outcome.method === "fallback")
                ) {
                  card.fallback.src = outcome.dataUrl;
                  card.fallback.hidden = false;
                }
              } catch {
                if (card.revision === revision) {
                  setHint(card, exportErrorMessage);
                }
              }
            })
            .catch(() => {
              if (card.revision !== revision) return;
              setHint(card, exportErrorMessage);
            });
        });
        share?.addEventListener("click", () => {
          if (
            card.status !== "ready" ||
            card.file === null ||
            nav === undefined
          ) {
            return;
          }
          const revision = card.revision;
          const file = card.file;
          setHint(card, null);
          let pending: Promise<ExportOutcome>;
          try {
            pending = sharePreparedFile(file, { navigator: nav });
          } catch {
            setHint(card, exportErrorMessage);
            return;
          }
          void pending
            .then((outcome) => {
              try {
                if (card.revision !== revision) return;
                setHint(card, outcome.hint ?? null);
              } catch {
                if (card.revision === revision) {
                  setHint(card, exportErrorMessage);
                }
              }
            })
            .catch(() => {
              if (card.revision !== revision) return;
              setHint(card, exportErrorMessage);
            });
        });
        retry.addEventListener("click", () => {
          clearTransient(card);
          card.prepare();
        });

        article.append(cap, canvas, actions, fallback, hint);
        return card;
      };

      // --- Карточка «Наш год» ---
      const ourDraw = (): boolean =>
        renderOurYearToCanvas(
          ourCard.canvas as unknown as CanvasLike,
          ourPayload(),
        );
      const ourCard = makeCard(
        "our",
        defaultShareCardFileName,
        "Карточка Наш год",
        ourDraw,
      );
      ourArticle = ourCard.article;
      grid.append(ourCard.article);

      const phraseBlock = make("div", "field-block");
      phraseBlock.append(make("b", undefined, "Фраза из чата"));
      const phraseButtons = make("div", "field-btns");
      for (const phrase of ourPayload().phrases) {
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
          if (phraseId === phrase.id) return;
          phraseId = phrase.id;
          for (const sibling of phraseButtons.querySelectorAll("button")) {
            const id = sibling.dataset["phrase"];
            sibling.classList.toggle("on", id === phraseId);
            sibling.setAttribute("aria-pressed", String(id === phraseId));
          }
          ourCard.resetPresentation();
        });
        phraseButtons.append(button);
      }
      phraseBlock.append(phraseButtons);
      ourCard.article.append(phraseBlock);

      // --- Карточка «Твой год» ---
      let myCard: CardController | null = null;
      if (initialMy !== null) {
        const myDraw = (): boolean => {
          const payload = myPayload();
          if (myCard === null || payload === null) return false;
          return renderMyYearToCanvas(
            myCard.canvas as unknown as CanvasLike,
            payload,
          );
        };
        myCard = makeCard(
          "my",
          myYearCardFileName,
          "Карточка Твой год",
          myDraw,
        );
        myArticle = myCard.article;

        if (initialMy.candidates.length > 1) {
          const portraitBlock = make("div", "field-block");
          portraitBlock.append(make("b", undefined, "Выбери портрет"));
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
            const check = make("span", "pick-check", "✓");
            check.setAttribute("aria-hidden", "true");
            button.append(check);
            const sync = (): void => {
              const active = index === portraitIndex;
              button.classList.toggle("on", active);
              button.setAttribute("aria-pressed", String(active));
            };
            sync();
            button.addEventListener("click", () => {
              portraitIndex = index;
              buttons.forEach((entry) => {
                const active =
                  Number(entry.dataset["portrait"]) === portraitIndex;
                entry.classList.toggle("on", active);
                entry.setAttribute("aria-pressed", String(active));
              });
              const activeButton = buttons[portraitIndex];
              try {
                scrollPickerIntoView(picks, activeButton);
              } catch {
                // Прокрутка пункта не критична для выбора.
              }
              myCard?.resetPresentation();
            });
            buttons.push(button);
            picks.append(button);
          });
          portraitBlock.append(picks);
          myCard.article.append(portraitBlock);
          const selected = buttons[portraitIndex];
          if (typeof window.requestAnimationFrame === "function") {
            window.requestAnimationFrame(() => {
              try {
                scrollPickerIntoView(picks, selected);
              } catch {
                // Прокрутка выбранного пункта не критична.
              }
            });
          }
        }

        if (initialMy.availableFacts.length > 2) {
          const factsBlock = make("div", "field-block");
          factsBlock.append(make("b", undefined, "Выбери 2–3 факта"));
          const factBtns = make("div", "field-btns");
          const activeKeys = new Set(initialMy.facts.map((fact) => fact.key));
          const minimum = Math.min(2, initialMy.availableFacts.length);
          const factsNote = make("p", "card-note");
          factsNote.hidden = true;
          const sync = (): void => {
            for (const sibling of factBtns.querySelectorAll("button")) {
              const key = sibling.dataset["fact"] ?? "";
              sibling.classList.toggle("on", activeKeys.has(key));
              sibling.setAttribute("aria-pressed", String(activeKeys.has(key)));
            }
          };
          for (const fact of initialMy.availableFacts) {
            const button = make("button", undefined, factSummary(fact));
            button.type = "button";
            button.dataset["interactive"] = "true";
            button.dataset["fact"] = fact.key;
            button.addEventListener("click", () => {
              if (activeKeys.has(fact.key)) {
                if (activeKeys.size <= minimum) {
                  factsNote.textContent = "Нужно оставить минимум 2 факта.";
                  factsNote.hidden = false;
                  return;
                }
                activeKeys.delete(fact.key);
              } else {
                if (activeKeys.size >= 3) {
                  factsNote.textContent = "Можно выбрать до 3 фактов.";
                  factsNote.hidden = false;
                  return;
                }
                activeKeys.add(fact.key);
              }
              factsNote.hidden = true;
              factKeys = [...activeKeys];
              sync();
              myCard?.resetPresentation();
            });
            factBtns.append(button);
          }
          sync();
          factsBlock.append(factBtns, factsNote);
          myCard.article.append(factsBlock);
        }

        myCard.article.append(
          make("p", "card-note", "На открытке нет имён и личных сумм."),
        );
        grid.append(myCard.article);
      }

      if (!hasMy) {
        grid.classList.add("final-grid--single");
      }
      wrap.append(grid);

      const footer = make("div", "final-footer");
      const restart = make("button", "button primary", "↻ Смотреть сначала");
      restart.type = "button";
      restart.dataset["interactive"] = "true";
      restart.addEventListener("click", () => context.replay());
      footer.append(restart);
      wrap.append(footer);

      (context.container as unknown as RenderContainer).replaceChildren(wrap);
      ourCard.prepare();
      myCard?.prepare();
    },
  };
}

export const createShareCardRenderer = createFinalCardsRenderer;
