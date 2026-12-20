-- Сущности разметки названия и описания сходки (ADR-089, PER-964):
-- упорядоченные массивы форматирующих сущностей Telegram в той же строке
-- состояния, что и материалы, по той же причине — состояние и событие остаются
-- одной транзакцией с прежней проверкой версии, а старые строки без разметки
-- (включая HTML-описания PER-902) получают пустой массив по умолчанию.
ALTER TABLE meetups
    ADD COLUMN IF NOT EXISTS title_entities JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE meetups
    ADD COLUMN IF NOT EXISTS description_entities JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Снятие перед установкой: скрипт обязан переживать повторный прогон без журнала
-- (SchemaTests проверяют это свойство), а у ADD CONSTRAINT формы IF NOT EXISTS нет.
ALTER TABLE meetups
    DROP CONSTRAINT IF EXISTS meetups_title_entities_array;

ALTER TABLE meetups
    ADD CONSTRAINT meetups_title_entities_array
        CHECK (jsonb_typeof(title_entities) = 'array');

ALTER TABLE meetups
    DROP CONSTRAINT IF EXISTS meetups_description_entities_array;

ALTER TABLE meetups
    ADD CONSTRAINT meetups_description_entities_array
        CHECK (jsonb_typeof(description_entities) = 'array');
