# 2026-12-20 — Два теста Notifications прошли при повторе той же джобы

- **Контекст:** [PER-959, PR #762](https://github.com/Solguficky/solguficky-hub/pull/762), [первая попытка CI](https://github.com/Solguficky/solguficky-hub/actions/runs/50626989193/attempts/1). Изменился контракт Meetups.
- **Наблюдение:** упала только `notifications`. В `LotReminderTests.When_SweeperFires_Expect_OneReminderPerFollowerAndNoRepeatOnExtension` различался порядок элементов словаря. `StepWindowStartTests.When_SiloRestartedAfterFiring_Expect_NoSecondMessage` превысил 30 секунд. После `gh run rerun --failed` [вторая попытка](https://github.com/Solguficky/solguficky-hub/actions/runs/50626989193/attempts/2) прошла на том же коммите.
- **Последствие:** пришлось разбирать два посторонних отказа и повторять джобу. Причина таймаута осталась неизвестной.
- **Адресат:** автоматическая проверка в `Notifications.IntegrationTests`: для первого теста проверить, важен ли порядок по контракту, для второго записывать момент перезапуска и этап, на котором истёк срок.
- **Повторение:** первое для этой пары тестов. Связь с [параллельной нагрузкой](2026-11-22-integration-tests-fail-under-parallel-load.md) не установлена.
- **Следующий сигнал:** один из этих тестов снова падает по той же причине и проходит при повторе на том же коммите в другой задаче.
- **Статус:** наблюдение
