# 2026-12-20 — Fantomas сменил окончания строк в 148 файлах Meetups

- **Контекст:** [PER-960, PR #764](https://github.com/Solguficky/solguficky-hub/pull/764), Windows, `core.autocrlf=false`, `just meetups-format`.
- **Наблюдение:** `dotnet fantomas apps/meetups` сообщил `Formatted | 162`. В 148 существующих `.fs` исходные LF сменились на CRLF. На момент запуска `.editorconfig` не задавал `end_of_line = lf`, а `.gitattributes` не закреплял LF для `.fs` и `.fsi`.
- **Последствие:** перед ревью пришлось отделять правку состава от массовой смены окончаний строк.
- **Адресат:** автоматическая проверка: сравнить `git ls-files --eol apps/meetups` до и после форматирования чистого дерева на Windows. Проверить настройку `end_of_line` для Fantomas и `eol` для Git по отдельности.
- **Повторение:** первое. В [случае Achievements](2026-11-22-achievements-format-check-red-on-crlf-checkout.md) CRLF уже были в дереве до проверки.
- **Следующий сигнал:** в другой задаче форматирование снова переводит нетронутые исходники с LF на CRLF при отключённом `autocrlf`.
- **Статус:** наблюдение
