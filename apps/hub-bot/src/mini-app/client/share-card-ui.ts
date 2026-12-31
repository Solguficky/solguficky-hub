import {
  type CanvasLike,
  renderShareCardToCanvas,
  shareCardSize,
} from "./canvas-card.js";
import type { ExportDocumentLike, ShareNavigatorLike } from "./export.js";
import { exportShareCardPng } from "./export.js";
import type {
  CommunitySnapshot,
  PersonalSnapshot,
  ShareStatKey,
} from "./schema.js";
import {
  buildShareCardOptions,
  buildShareCardPayload,
  type PledgeId,
  pledgeOptions,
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

export function createShareCardRenderer(deps: ShareCardUiDeps): SlideRenderer {
  const enabled: Partial<Record<ShareStatKey, boolean>> = {};
  let pledge: PledgeId | null = null;
  let initialised = false;

  return {
    kind: "share_card",
    render(slide, context) {
      if (!initialised) {
        const defaults = buildShareCardOptions({
          community: deps.community,
          personal: deps.personal,
        });
        for (const option of defaults) {
          enabled[option.key] = option.enabled;
        }
        initialised = true;
      }

      const wrap = make("div", "share slide__content");
      wrap.dataset["slideId"] = slide.id;
      wrap.dataset["interactive"] = "true";

      wrap.append(make("div", "slide__chapter", "Карточка"));
      wrap.append(make("h1", "slide__title", slide.title));
      wrap.append(make("p", "slide__subtitle", slide.subtitle ?? ""));

      const canvas = make("canvas");
      canvas.dataset["interactive"] = "true";
      const preview = make("img", "share__canvas");
      preview.alt = "Карточка итогов 2026";
      preview.dataset["interactive"] = "true";
      const previewPayload = () =>
        buildShareCardPayload({
          community: deps.community,
          personal: deps.personal,
          enabled,
          pledge2027: pledge,
        });
      const drawPreview = (): void => {
        renderShareCardToCanvas(
          canvas as unknown as CanvasLike,
          previewPayload(),
          deps.theme,
        );
        try {
          preview.src = canvas.toDataURL("image/png");
        } catch {
          // Если canvas недоступен, превью остаётся пустым, экспорт ниже
          // всё равно попробует собрать PNG.
        }
      };

      const hint = make("p", "share__hint");
      hint.hidden = true;
      const setHint = (text: string | null): void => {
        hint.textContent = text ?? "";
        hint.hidden = text === null;
      };

      wrap.append(preview);

      wrap.append(make("p", "share__label", "Поля карточки"));
      const fields = make("div", "share__fields");
      const rerenderFields = (): void => {
        fields.replaceChildren();
        const options = buildShareCardOptions({
          community: deps.community,
          personal: deps.personal,
          enabled,
          pledge2027: pledge,
        });
        for (const option of options) {
          if (!option.available) continue;
          const label = make("label", "share__field");
          const checkbox = make("input");
          checkbox.type = "checkbox";
          checkbox.checked = option.enabled;
          checkbox.addEventListener("change", () => {
            enabled[option.key] = checkbox.checked;
            context.completeInteraction();
            drawPreview();
            rerenderPledges();
          });
          const text = make(
            "span",
            undefined,
            `${option.label}: ${option.value}`,
          );
          label.append(checkbox, text);
          fields.append(label);
        }
      };
      wrap.append(fields);

      const pledgeLabel = make(
        "p",
        "share__label",
        "Обещание на 2027 (необязательно)",
      );
      const pledgeRow = make("div", "share__pledges");
      const rerenderPledges = (): void => {
        pledgeRow.replaceChildren();
        const select = make("select");
        select.dataset["interactive"] = "true";
        const none = make("option", undefined, "Без обещания");
        none.value = "";
        select.append(none);
        for (const option of pledgeOptions) {
          const item = make("option", undefined, option.label);
          item.value = option.id;
          select.append(item);
        }
        select.value = pledge ?? "";
        select.addEventListener("change", () => {
          const next = select.value;
          pledge = pledgeOptions.some((option) => option.id === next)
            ? (next as PledgeId)
            : null;
          context.completeInteraction();
          drawPreview();
          rerenderFields();
        });
        pledgeRow.append(select);
      };
      wrap.append(pledgeLabel, pledgeRow);

      const actions = make("div", "share__actions");
      const save = make("button", "button", "Сохранить карточку");
      save.type = "button";
      save.dataset["interactive"] = "true";
      const replay = make(
        "button",
        "button button--ghost",
        "Повторить историю",
      );
      replay.type = "button";
      replay.dataset["interactive"] = "true";
      replay.addEventListener("click", () => context.replay());
      save.addEventListener("click", () => {
        context.completeInteraction();
        drawPreview();
        const target = canvas as unknown as HTMLCanvasElement;
        if (typeof target.toBlob !== "function") {
          setHint(
            "Нажми и удерживай картинку выше, чтобы сохранить её на устройстве.",
          );
          return;
        }
        try {
          target.toBlob((blob) => {
            if (blob === null) {
              setHint("Не удалось собрать карточку. Попробуй ещё раз.");
              return;
            }
            void exportShareCardPng(blob, {
              navigator: window.navigator as unknown as ShareNavigatorLike,
              document: document as unknown as ExportDocumentLike,
              userAgent: window.navigator.userAgent,
              ...(deps.telegramWebApp === undefined
                ? {}
                : { telegramWebApp: deps.telegramWebApp }),
              // Публичного HTTPS URL у личной карточки нет (ADR-090),
              // поэтому Telegram downloadFile остаётся недоступен и
              // показывается безопасная подсказка WebView.
              httpsUrl: null,
              createObjectUrl: (value) => URL.createObjectURL(value),
              revokeObjectUrl: (value) => URL.revokeObjectURL(value),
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
      });
      actions.append(save, replay);
      wrap.append(actions, hint);

      wrap.append(
        make(
          "p",
          "slide__subtitle",
          `${shareCardSize.width}×${shareCardSize.height} · карточка собирается локально на устройстве`,
        ),
      );

      rerenderFields();
      rerenderPledges();
      drawPreview();
      (context.container as unknown as RenderContainer).replaceChildren(wrap);
    },
  };
}
