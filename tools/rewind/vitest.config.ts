import { configDefaults, defineConfig } from "vitest/config";
import { FailOnSkip } from "./vitest.fail-on-skip.js";

// L0 генератора Rewind 2026: чистая сборка снимка на синтетических срезах,
// строгий валидатор, обогащение Telegram на фейке, матрица и backfill-sql.
// Ни PostgreSQL, ни Docker, ни сети наборам не нужно.
export default defineConfig({
  test: {
    watch: false,
    environment: "node",
    // Пропуск роняет прогон (vitest.fail-on-skip.ts); `default` перечислен
    // явно, иначе своё поле reporters снимает штатный вывод.
    reporters: ["default", new FailOnSkip()],
    include: ["test/**/*.test.ts"],
    exclude: [...configDefaults.exclude],
    passWithNoTests: false,
    allowOnly: false,
  },
});
