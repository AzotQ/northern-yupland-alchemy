# Northern YupLand Alchemy — статистика крафтов

Веб-приложение для Vercel: показывает **завершённые крафты** (completed merges) по рецептам лавки алхимика в разделе **YupLand - Northern** (`kindCode: northern` в Sendler).

По образцу проекта `yupland-north-citizens` — статика в `public/`, serverless API в `api/`.

## Что показывает

Таблица за выбранный период:

| № | Рецепт | Секция | Завершено |
|---|--------|--------|-----------|

- фильтр по датам (С / По);
- быстрые пресеты: 7 / 30 / 90 дней;
- поиск по названию рецепта или секции;
- экспорт в Excel.

## API Sendler

Спецификация: `https://api.sendler.xyz/openapi.json`

Используемые эндпоинты:

- `GET /alchemy/sections` — секции; отбираем `kindCode === "northern"`.
- `GET /alchemy/recipes?sectionId=…` — рецепты северных секций (сейчас, например, «Конюшни» / Stables).
- `GET /alchemy/merge-history/?status=completed` — история крафтов с пагинацией (`limit` до 500, `offset`). Фильтр по датам делается **на нашей стороне** (параметры `dateFrom`/`dateTo` у Sendler дают 500).

### Endpoint проекта

- **GET** `/api/alchemy-stats`
  - Query:
    - `date_from`, `date_to` — ISO 8601 (если оба заданы, используются как есть);
    - `days` — число дней назад от «сейчас», если даты не заданы (по умолчанию 7);
    - `kind_code` — код региона (по умолчанию `northern`);
    - `max_pages` — лимит страниц merge-history (по 500 записей, по умолчанию 80).
  - Response: `items[]` с полями `recipe_id`, `title`, `section_title`, `completed_merges`, плюс сводка `total_completed_merges`, `recipes_total`, и т.д.

## Переменные окружения

| Переменная | Описание |
|------------|----------|
| `SENDLER_API_KEY` | Ключ для `api.sendler.xyz` (заголовок `X-API-Key`). **Обязателен** на Vercel. |

## Локальный запуск

```bash
npm i
```

Создайте `.env` (или экспортируйте переменную):

```bash
SENDLER_API_KEY=...
```

```bash
npx vercel dev
```

Откройте `http://localhost:3000/`.

## Деплой на Vercel

1. Импортируйте репозиторий в Vercel.
2. В **Settings → Environment Variables** добавьте `SENDLER_API_KEY`.
3. Deploy.

Структура `vercel.json` маршрутизирует `/api/*` на функции и `/` на `public/index.html`.

## Примечания

- Если в северном разделе ещё нет рецептов, таблица будет пустой, но каталог секций подтянется.
- При очень большом объёме истории увеличьте `max_pages` в запросе или в коде; на бесплатном плане Vercel учитывайте лимит времени выполнения функции (~10 с).
