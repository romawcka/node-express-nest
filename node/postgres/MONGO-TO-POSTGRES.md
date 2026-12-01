# node/mongo → node/postgres: пошаговый гайд

Цель: собрать `rest-node-postgres` (порт `3103`) — тот же Task CRUD API, что и везде в репо.

Формула та же, что для node/mongo:

```text
node/postgres = HTTP-слой из node/mongo (он же из node/local: node:http, без Express)
              + слой данных из express/postgres (Drizzle + pg)
```

Drizzle берём тот же, что в `express/postgres`, чтобы у тройки `*/postgres` отличался **только HTTP-слой**.

**Важно: сервисного слоя здесь нет.** В express/postgres есть `services/task.service.ts`, `errors/app.error.ts`, `validate-body.middleware.ts`. Это отдельный эксперимент, и в node/postgres его не переносим. Форма остаётся как в node/local и node/mongo: `router → repository`. Из express/postgres берём только `db/`, `models/`, `repositories/`, `drizzle.config.ts` и `drizzle/`. Ближайший аналог нашего роутера там — неиспользуемый `routes/task-no-service.router.ts`.

Код пишешь сам. Гайд даёт порядок, скелеты и проверки. Где написано «копируй из node/mongo», файл переносится без изменений.

---

## Содержание

0. [Подготовка](#шаг-0-подготовка)
1. [Зависимости и скрипты drizzle-kit](#шаг-1-зависимости-и-скрипты-drizzle-kit)
2. [Конфиг и пул соединений](#шаг-2-конфиг-и-пул-соединений)
3. [HTTP-слой из node/mongo + `/health` + graceful shutdown](#шаг-3-http-слой-из-nodemongo--health--graceful-shutdown)
4. [Схема, drizzle.config.ts, generate, migrate](#шаг-4-схема-drizzleconfigts-generate-migrate)
5. [Репозиторий](#шаг-5-репозиторий)
6. [Task router и подключение в app.ts](#шаг-6-task-router-и-подключение-в-appts)
7. [Ошибки Postgres в error handler](#шаг-7-ошибки-postgres-в-error-handler)
8. [Жизненный цикл пула: Postgres упала](#шаг-8-жизненный-цикл-пула-postgres-упала)
9. [api.http](#шаг-9-apihttp)
10. [Финальные проверки](#шаг-10-финальные-проверки)

Плюс: [чем отличается от node/mongo](#чем-отличается-от-nodemongo), [чем отличается от express/postgres](#чем-отличается-от-expresspostgres), [что прячет Drizzle (сырой pg)](#заметка-что-прячет-drizzle-по-сравнению-с-сырым-pg).

Итоговая структура:

```text
node/postgres/
├── drizzle.config.ts                    конфиг drizzle-kit                          ← из express/postgres
├── drizzle/                             SQL-миграции + meta/ (генерируются)
├── api.http
└── src/
    ├── index.ts                         connect → listen, graceful shutdown + pool.end()
    ├── app.ts                           цепочка handlers (как в node/mongo)
    ├── configs/app.config.ts            PORT, DATABASE_URL
    ├── db/drizzle.ts                    Pool + drizzle, connect / close / isDatabaseConnected  ← из express/postgres
    ├── models/task.model.ts             pgTable('tasks')                            ← из express/postgres
    ├── errors/http.error.ts                                                         ← копия node/mongo
    ├── helpers/{router,send,json-body}.helper.ts                                    ← копия node/mongo
    ├── middlewares/{cors,logger,error-handler}.middleware.ts                        ← копия node/mongo
    ├── repositories/
    │   ├── task.repository.ts           интерфейс                                   ← копия node/mongo
    │   └── drizzle-task.repository.ts   реализация                                  ← из express/postgres
    └── routes/
        ├── task.router.ts                                                           ← копия node/mongo
        └── health.router.ts             db-пинг стал async                          ← node/mongo + правка
```

Папки `mappers/` больше нет. Почему, разберём на шаге 5.

Все команды ниже запускаются из корня репо (`~/study/node-express-nest`), если не сказано иное.

---

## Шаг 0. Подготовка

```sh
pnpm db:up                                   # docker compose up -d: postgres:18 на 5432, postgres/postgres
docker compose ps                            # postgres — running
```

В `node/postgres/` уже лежит `.env`, он совпадает с `.env.example`:

```dotenv
PORT=3103
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/rest_node
```

**База `rest_node` должна существовать заранее.** Тут первое отличие от Mongo: Mongo создаёт базу при первой вставке, а Postgres при подключении к несуществующей базе отвечает ошибкой `database "rest_node" does not exist` (код `3D000`).

Создаёт её `docker/postgres/init.sql` (`CREATE DATABASE rest_node; rest_express; rest_nest`). Он примонтирован в `/docker-entrypoint-initdb.d/` и выполняется **только при первом старте с пустым volume**. Если volume `postgres-data` появился раньше, чем init.sql, скрипт не запускался.

Проверь (только чтение):

```sh
docker compose exec postgres psql -U postgres -c '\l'      # в списке должны быть rest_node, rest_express, rest_nest
```

Раз express/postgres у тебя работает с `rest_express`, скорее всего `rest_node` тоже есть: их создаёт один и тот же скрипт. Если её нет, есть два пути:

- создать руками: `docker compose exec postgres psql -U postgres -c 'CREATE DATABASE rest_node'`;
- или `pnpm db:down && docker volume rm <проект>_postgres-data && pnpm db:up`: init.sql отработает заново. **Это сотрёт и `rest_express`**, тогда миграции express/postgres придётся накатить снова.

---

## Шаг 1. Зависимости и скрипты drizzle-kit

Всё нужное уже есть в каталоге `pnpm-workspace.yaml` (`drizzle-orm: ^0.45.4`, `drizzle-kit: ^0.31.11`, `pg: ^8.23.1`, `@types/pg: ^8.23.1`, `zod: ^4.6.7`), так что каталог не трогаем:

```sh
pnpm --filter rest-node-postgres add drizzle-orm@catalog: pg@catalog: zod@catalog: @rest/contract@workspace:*
pnpm --filter rest-node-postgres add -D drizzle-kit@catalog: @types/pg@catalog:
```

В `node/postgres/package.json` должно появиться:

```json
"dependencies": {
  "@rest/contract": "workspace:*",
  "drizzle-orm": "catalog:",
  "pg": "catalog:",
  "zod": "catalog:"
},
"devDependencies": {
  "@types/node": "catalog:",
  "@types/pg": "catalog:",
  "drizzle-kit": "catalog:",
  "tsx": "catalog:",
  "typescript": "catalog:"
}
```

Кто здесь что делает:

- `pg` (node-postgres) — **драйвер**: TCP-соединение с Postgres, протокол, `Pool`. Drizzle сам к базе не ходит, он строит SQL и отдаёт его драйверу.
- `drizzle-orm` — query builder и типы: `pgTable`, `eq`, `db.select()…`. В рантайме он нужен.
- `drizzle-kit` — CLI для миграций (generate/migrate/studio). В рантайме не нужен, поэтому лежит в devDependencies.
- `@types/pg` — `pg` написан на JS, типы ставятся отдельно.
- `zod` — **в отличие от node/mongo, здесь он нужен напрямую.** Репозиторий импортирует `z.uuid()` для охраны id (шаг 5). pnpm изолирует зависимости: то, что zod лежит в зависимостях `@rest/contract`, не даёт права импортировать его из `node/postgres/src`. Без явной зависимости получишь `ERR_MODULE_NOT_FOUND: Cannot find package 'zod'`. В express/postgres zod указан по той же причине.

### Скрипты

Добавь в `scripts`, имена как в express/postgres:

```json
"db:generate": "drizzle-kit generate",
"db:migrate": "drizzle-kit migrate",
"db:studio": "drizzle-kit studio"
```

`db:studio` — по желанию: веб-UI для просмотра таблиц.

### (По желанию) tsconfig как в express/postgres

Сейчас `tsconfig.json` содержит `rootDir: ./src` и `include: ["src"]`, поэтому `drizzle.config.ts` в корне пакета typecheck **не проверяет**. Работать это не мешает: drizzle-kit сам транспилирует конфиг при запуске. А просто добавить его в `include` нельзя: tsc ругнётся, что файл лежит вне `rootDir`.

В express/postgres это решено так: два конфига.

- `tsconfig.json`: `noEmit: true`, `include: ["src", "drizzle.config.ts"]`, без `rootDir`. Его используют typecheck и IDE.
- `tsconfig.build.json`: `extends ./tsconfig.json`, `noEmit: false`, `rootDir: ./src`, `outDir: ./dist`, `include: ["src"]`. Он только для сборки.
- Скрипты: `"build": "tsc -p tsconfig.build.json"`, `"typecheck": "tsc"`.

Хочешь одинаковости с express/postgres — повтори. Не хочешь — оставь как есть, на следующие шаги это не влияет.

**Проверка**

```sh
cd node/postgres && node -e "import('pg').then(m => console.log(Object.keys(m.default).includes('Pool')))"   # true
pnpm --filter rest-node-postgres exec drizzle-kit --version                                                     # drizzle-kit: v0.31.x, drizzle-orm: v0.45.x
```

---

## Шаг 2. Конфиг и пул соединений

Самая маленькая рабочая вещь: процесс, который пингует базу и пишет об этом в лог. HTTP пока нет.

### `src/configs/app.config.ts`

Как в express/postgres, только дефолты от node/postgres:

```ts
const DB_URL_DEFAULT = 'postgresql://postgres:postgres@localhost:5432/rest_node';

const port = parseInt(process.env.PORT ?? '3103');
const db = process.env.DATABASE_URL ?? DB_URL_DEFAULT;

export const config = { port, db };
```

### `src/db/drizzle.ts`

Берётся из express/postgres (`express/postgres/src/db/drizzle.ts`) один в один. Скелет:

```ts
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { config } from '../configs/app.config.ts';

const TIMEOUT_ML = 5000;

const pool = new Pool({
  connectionString: config.db,
  connectionTimeoutMillis: TIMEOUT_ML,
});

pool.on('error', (error) => console.error('Unexpected error on idle database client', error));

export const db = drizzle({ client: pool, logger: true });

export const connectToDatabase = async () => {
  // TODO: try { await db.execute(sql`select 1`); лог 'Connected to database' }
  // catch: причина = err.cause ?? err (почему cause — ниже); console.error('Failed to connect to database:', reason); process.exit(1)
};

export const isDatabaseConnected = async () => {
  // TODO: тот же select 1 → true; catch → false
};

export const closeDatabase = () => pool.end();
```

Что тут важно:

- **`new Pool(...)` + `drizzle({ client: pool })`, а не `drizzle({ connection })`.** Вариант `drizzle({ connection: { connectionString } })` тоже рабочий: Drizzle **сам** создаёт внутри `new Pool(...)` и отдаёт его как `db.$client` (пример в `express/postgres/src/db/drizzle-no-pool.ts`). Ловушка в смешивании двух вариантов. Если создать свой `pool` для `pool.end()`/`pool.on('error')` и одновременно вызвать `drizzle({ connection })`, получатся **два пула**. Запросы идут через внутренний, закрываешь ты внешний, и внутренний продолжает держать соединения. Правило: пул один, создаём его сами и передаём через `client`.
- **Pool ленивый.** `new Pool()` ни к чему не подключается, это просто объект с настройками. Первое TCP-соединение откроется на первом запросе. Поэтому в `connectToDatabase` нет `pool.connect()`, а есть настоящий запрос `select 1`. Это и есть проверка «база жива, пароль верный, база `rest_node` существует». У Mongoose был `mongoose.connect()`, у pg такого шага нет.
- **`connectionTimeoutMillis: 5000`** — аналог `serverSelectionTimeoutMS` из node/mongo. По умолчанию у pg таймаута нет: если хост не отвечает (пакеты уходят в никуда), попытка подключения висит, пока не сдастся ОС. Если же порт просто закрыт (Postgres остановлен), ответ `ECONNREFUSED` приходит **мгновенно**, и таймаут не нужен.
- **`err.cause`.** Drizzle 0.45 заворачивает любую ошибку запроса в `DrizzleQueryError` с сообщением `Failed query: select 1 params:`. Настоящая ошибка pg (`ECONNREFUSED`, `password authentication failed`, `database "rest_node" does not exist`) лежит в `err.cause`, её и логируем.
- **`pool.on('error')` обязателен.** Когда соединение простаивает в пуле, а сервер его рвёт (рестарт Postgres, `pg_terminate_backend`), pg эмитит `'error'` **на пуле**. По правилам EventEmitter, `'error'` без слушателя превращается в uncaught exception и роняет процесс. Проверим на шаге 8.
- **`logger: true`** — Drizzle печатает каждый SQL (`Query: select … -- params: [...]`). Так в express/postgres. Это шумно, зато видно, во что превращается каждый вызов. Если надоест, выключи.
- `export const db` — модуль-синглтон, как `mongoose` в node/mongo: репозиторий будет импортировать `db` напрямую.

### `src/index.ts` (временный)

```ts
import { connectToDatabase } from './db/drizzle.ts';

const startServer = async () => {
  await connectToDatabase();
};

void startServer();
```

**Проверка**

```sh
pnpm --filter rest-node-postgres typecheck
pnpm --filter rest-node-postgres dev
# Query: select 1
# Connected to database
```

**Наблюдение, которое отличается от Mongo.** Подожди ~10 секунд: процесс **завершится сам** (под `tsx watch` увидишь, что дочерний процесс закончился, а watcher остался ждать изменений). В node/mongo процесс после connect висел вечно. Почему так:

- У pg `Pool` есть `idleTimeoutMillis` (по умолчанию 10 000). Соединение, которое простаивает дольше, пул закрывает сам. После `select 1` соединение вернулось в пул, через 10 с закрылось, event loop опустел, и процесс вышел.
- Драйвер Mongo держит фоновые heartbeat-таймеры к серверу, поэтому там event loop не пустеет никогда.

Вывод для шага 3: без `pool.end()` процесс тоже рано или поздно выйдет, но не сразу, а когда истечёт таймаут простоя. Явное закрытие нужно, чтобы выход был мгновенным и предсказуемым.

Негативные проверки (в другом терминале):

```sh
docker compose stop postgres
pnpm --filter rest-node-postgres dev
# сразу (без 5 с ожидания): Failed to connect to database: ... ECONNREFUSED ... → выход 1
docker compose start postgres
```

Ещё два эксперимента (потом верни `.env`):

- `rest_node` → `rest_nope` в `DATABASE_URL`: `error: database "rest_nope" does not exist` (`code: '3D000'`).
- испорти пароль: `password authentication failed for user "postgres"` (`code: '28P01'`).

Видно, что ошибки Postgres приходят с пятисимвольным `code` (SQLSTATE). Это стандарт SQL, по нему ошибки и различают, а не по тексту.

---

## Шаг 3. HTTP-слой из node/mongo + `/health` + graceful shutdown

### 3.1 Копируем без изменений

Эти файлы ничего не знают о хранилище. В node/mongo они те же, что в node/local, отличаются только комментариями:

```sh
cd node/postgres
mkdir -p src/errors src/helpers src/middlewares src/routes
cp ../mongo/src/errors/http.error.ts                    src/errors/
cp ../mongo/src/helpers/router.helper.ts                src/helpers/
cp ../mongo/src/helpers/send.helper.ts                  src/helpers/
cp ../mongo/src/helpers/json-body.helper.ts             src/helpers/
cp ../mongo/src/middlewares/cors.middleware.ts          src/middlewares/
cp ../mongo/src/middlewares/logger.middleware.ts        src/middlewares/
cp ../mongo/src/middlewares/error-handler.middleware.ts src/middlewares/
cp ../mongo/src/routes/health.router.ts                 src/routes/
```

### 3.2 `src/routes/health.router.ts`: пинг стал асинхронным

В node/mongo `isDatabaseConnected` синхронная: она просто читает `mongoose.connection.readyState`, а драйвер сам следит за соединением в фоне. У pg такого состояния нет: пул не знает, жива ли база, пока не сделает запрос. Поэтому `isDatabaseConnected` в express/postgres асинхронная (`select 1`), и тип аргумента меняется:

```ts
import { createRouter } from '../helpers/router.helper.ts';
import { sendJson } from '../helpers/send.helper.ts';

export const createHealthRouter = (isDatabaseConnected: () => Promise<boolean>) =>
  createRouter([
    {
      method: 'GET',
      path: '/health',
      handler: async (_req, res) => {
        // TODO: const isUp = await isDatabaseConnected();
        // sendJson(res, 200, { status: 'ok', db: isUp ? 'up' : 'down' })
      },
    },
  ]);
```

- `Route.handler` возвращает `unknown`, а `createRouter` делает `await route.handler(...)`. Поэтому async-хендлер подходит без правок роутера.
- Цена: каждый `GET /health` — это реальный запрос в базу, и с `logger: true` он появится в логе.
- Статус `200` даже при `db: 'down'`, как в express/postgres и node/mongo.

Если забудешь сменить тип на `() => Promise<boolean>`, typecheck ругнётся на шаге 3.3. А если без типов написать `isDatabaseConnected() ? 'up' : 'down'` без `await`, промис всегда truthy, и health будет врать `up`.

### 3.3 `src/app.ts` (пока без tasks)

`app.ts` из node/mongo без репозитория и task-роутера, импорт теперь из `./db/drizzle.ts`:

```ts
import type { RequestListener } from 'node:http';
import { isDatabaseConnected } from './db/drizzle.ts';
import type { Handler } from './helpers/router.helper.ts';
import { sendJson } from './helpers/send.helper.ts';
import { cors } from './middlewares/cors.middleware.ts';
import { errorHandler } from './middlewares/error-handler.middleware.ts';
import { logger } from './middlewares/logger.middleware.ts';
import { createHealthRouter } from './routes/health.router.ts';

const notFound: Handler = (_req, res) => {
  sendJson(res, 404, { message: 'Not Found' });
  return true;
};

const handlers = [cors, logger, createHealthRouter(isDatabaseConnected), notFound];

export const app: RequestListener = async (req, res) => {
  // копия из node/mongo: try { for … if (await handler(req, res)) return; } catch → errorHandler
};
```

### 3.4 `src/index.ts`: connect → listen, shutdown → close → `pool.end()`

Это `index.ts` из node/mongo, в котором `disconnectFromDatabase` заменён на `closeDatabase`:

```ts
import { createServer } from 'node:http';
import { app } from './app.ts';
import { config } from './configs/app.config.ts';
import { closeDatabase, connectToDatabase } from './db/drizzle.ts';

const server = createServer(app);

server.on('error', (err) => {
  // как в node/mongo: лог + process.exit(1)
});

const shutdown = (signal: NodeJS.Signals) => {
  console.log(`${signal} received, closing server`);

  server.close(async (err) => {
    if (err) {
      console.error(err);
      process.exitCode = 1;
    }

    // TODO: await closeDatabase();
    // TODO: console.log('Database connections closed');
  });

  server.closeIdleConnections();

  setTimeout(() => server.closeAllConnections(), 10_000).unref();
};

const startServer = async () => {
  await connectToDatabase();

  server.listen(config.port, () => console.log(`Server is running on port: ${config.port}`));

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
};

void startServer();
```

> ⚠️ **`await closeDatabase()` — после блока `if (err) { … }`, а не внутри него.** Ты уже один раз ставил disconnect внутрь `if (err)` в node/mongo. Тогда пул закрывается **только если `server.close` упал**, то есть почти никогда. В обычном Ctrl+C `err === undefined`, пул остаётся открытым, а процесс выходит только через ~10 с, по `idleTimeoutMillis` (см. шаг 2). Баг тихий: всё «работает», только медленно. Закрывать базу нужно в обоих случаях: `if (err)` лишь логирует ошибку и выставляет код выхода.

Почему именно так (то же, что в node/mongo, плюс Postgres-специфика):

- **Connect до listen.** Буферизации команд, как у Mongoose (`bufferCommands`), у pg нет. Если открыть порт раньше и базы нет, запрос сразу упадёт с 500. Порт открываем, только когда `select 1` прошёл.
- **`pool.end()` в колбэке `server.close`.** Колбэк вызывается, когда все HTTP-соединения закрыты, то есть in-flight запросы уже получили ответ. Если закрыть пул раньше, их запросы упадут с `Cannot use a pool after calling end on the pool` → 500.
- **Что делает `pool.end()`.** Закрывает все простаивающие соединения, ждёт, пока занятые вернутся в пул, и закрывает их тоже. Промис резолвится, когда закрыто последнее. Повторный `end()` реджектится (`Called end on pool more than once`). Поэтому сигналы подписаны через `process.once`.
- **Процесс выходит сам**, без `process.exit(0)`. Это проверка, что мы освободили всё: и сервер, и сокеты пула. (В express/postgres в конце стоит `process.exit(0)`: так выйдет даже с утечкой, но и утечки будет не видно.)

**Проверка**

```sh
pnpm --filter rest-node-postgres dev
# Query: select 1
# Connected to database
# Server is running on port: 3103

curl -i localhost:3103/health     # 200 {"status":"ok","db":"up"}   (+ в логе Query: select 1)
curl -i localhost:3103/tasks      # 404 {"message":"Not Found"}     (tasks ещё нет)
curl -i -X OPTIONS localhost:3103/tasks -H 'Access-Control-Request-Headers: content-type'   # 204
```

Ctrl+C в терминале с dev:

```text
SIGINT received, closing server
Database connections closed
```

Процесс завершается сразу. **Эксперимент:** закомментируй `await closeDatabase()`, сделай `curl localhost:3103/health` и нажми Ctrl+C. Процесс завершится не сразу, а примерно через 10 секунд после последнего запроса. В node/mongo он без disconnect висел вечно, тут — до `idleTimeoutMillis`. Потом верни строку.

---

## Шаг 4. Схема, drizzle.config.ts, generate, migrate

Главное новое по сравнению с Mongo: **таблицу нужно создать до первого запроса.** Mongo создавала коллекцию на лету, Postgres без таблицы ответит `relation "tasks" does not exist` (`42P01`).

### `src/models/task.model.ts`

Из express/postgres один в один. Набери руками:

```ts
import { sql } from 'drizzle-orm';
import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

export const taskTable = pgTable('tasks', {
  id: uuid()
    .primaryKey()
    .default(sql`uuidv7()`),
  title: text().notNull(),
  isCompleted: boolean('is_completed').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
```

- Ключ объекта (`isCompleted`) — имя поля в TS, первый аргумент (`'is_completed'`) — имя колонки в SQL. Если аргумент не указан (`uuid()`, `text()`), колонка называется как ключ. Drizzle сам переводит одно в другое и в запросах, и в результатах. Так Postgres-конвенция snake_case уживается с camelCase в коде.
- **`uuidv7()`** — встроенная функция Postgres **18** (у нас `postgres:18`). UUID v7 начинается с timestamp, поэтому id возрастают со временем, а индекс первичного ключа растёт «вправо», а не вразброс, как у v4. На Postgres ≤ 17 миграция упадёт с `function uuidv7() does not exist`, там бы пришлось взять `gen_random_uuid()` (v4).
- id генерирует **база** (`DEFAULT`), а не приложение. В node/local был `randomUUID()` в коде, в Mongo `ObjectId` генерировал драйвер.
- **`updatedAt` нет, и это сознательно, как в express/postgres.** В Mongo `timestamps: true` давал `createdAt` и `updatedAt` бесплатно. Здесь бесплатного нет: `defaultNow()` срабатывает только при INSERT. Если понадобится, есть два способа (сейчас не делаем, чтобы схема совпадала с express/postgres):
  - `updatedAt: timestamp(...).defaultNow().$onUpdate(() => new Date())` — Drizzle сам добавит колонку в каждый `db.update(...)`. Но только в апдейты **через Drizzle**: ручной `UPDATE` в psql её не тронет.
  - триггер `BEFORE UPDATE` в самой базе, который сработает при любом апдейте.
- `notNull()`/`default()` — вторая линия защиты на уровне базы, как `required`/`default` в Mongoose-схеме. Основная валидация в zod. Аналога `trim: true` в SQL нет, обрезку делает только zod (`.trim()` в контракте).
- Схема здесь — **просто описание таблицы для TypeScript**. В отличие от `model()` в Mongoose, она ничего не регистрирует и в базу не ходит. Чтобы таблица появилась, нужна миграция.

### `drizzle.config.ts` (в корне `node/postgres/`, рядом с package.json)

Как в express/postgres, только путь в сообщении свой:

```ts
import { defineConfig } from 'drizzle-kit';

const DB_URL = process.env.DATABASE_URL;

if (!DB_URL) {
  throw new Error('DATABASE_URL is not set (see node/postgres/.env)');
}

export default defineConfig({
  out: './drizzle',
  schema: './src/models/task.model.ts',
  dialect: 'postgresql',
  dbCredentials: { url: DB_URL },
});
```

**Откуда тут `process.env.DATABASE_URL`?** Приложение получает `.env` через флаг `node --env-file=.env` в скриптах `dev`/`start`. У drizzle-kit такого флага нет, но **он грузит `.env` сам**: в его бандл вшит `dotenv/config`, который читает `.env` из текущей директории. `pnpm --filter rest-node-postgres db:migrate` запускает скрипт в `node/postgres/`, поэтому подхватывается именно `node/postgres/.env`. Если запустить drizzle-kit из корня репо, `.env` там нет, и сработает наш `throw`. Ради этого понятного сообщения он и написан.

Пути `out` и `schema` тоже считаются от директории пакета.

### generate: схема → SQL-файл

```sh
pnpm --filter rest-node-postgres db:generate
```

Появится:

```text
node/postgres/drizzle/
├── 0000_<случайное_имя>.sql        CREATE TABLE "tasks" (...)
└── meta/
    ├── 0000_snapshot.json          снимок схемы после этой миграции
    └── _journal.json               список миграций по порядку
```

**generate в базу не ходит.** Он сравнивает твою TS-схему с последним снимком в `drizzle/meta/` (сейчас снимков нет, сравнивает с пустотой) и пишет разницу как SQL. `dbCredentials` ему не нужны, но конфиг всё равно их требует, поэтому `.env` должен быть. Таблицы в базе после generate **ещё нет**.

Сравни с express/postgres, SQL должен совпасть до символа:

```sh
diff node/postgres/drizzle/0000_*.sql express/postgres/drizzle/0000_unusual_thunderbolt.sql   # пусто
```

Имя файла (`unusual_thunderbolt`) случайное, его можно задать: `pnpm --filter rest-node-postgres db:generate --name init`.

**Можно ли просто скопировать `express/postgres/drizzle/`?** Технически да. SQL и снимок зависят только от TS-схемы, а схема одинаковая. Журнал применённых миграций хранится **в каждой базе свой**, так что `rest_node` и `rest_express` друг другу не мешают. Но сгенерировать самому полезнее: увидишь, что делает generate, и сверишь результат diff-ом. Главное, не делай и то, и другое: если после копирования запустить generate с той же схемой, он скажет `No schema changes, nothing to migrate`, и это правильно.

### migrate: SQL-файлы → база

```sh
pnpm --filter rest-node-postgres db:migrate
```

migrate подключается к `DATABASE_URL` (через тот же `pg`, поэтому он и нужен в зависимостях) и:

1. создаёт схему `drizzle` и в ней таблицу `__drizzle_migrations` (если их ещё нет);
2. смотрит, какие миграции из `_journal.json` уже записаны в эту таблицу;
3. выполняет только новые и записывает их (hash файла + время).

Повторный `db:migrate` ничего не делает: всё уже применено. Миграции — это обычные файлы в git (в express/postgres `drizzle/` закоммичен), так что любой разработчик или CI накатывает их одной командой.

Есть ещё `drizzle-kit push`: он сравнивает схему с **живой базой** и применяет разницу сразу, без файлов. Удобно для прототипов, но истории нет. В репо используем generate + migrate, как в express/postgres.

**Проверка** (только чтение):

```sh
docker compose exec postgres psql -U postgres -d rest_node -c '\d tasks'
#  id           | uuid                     | not null | uuidv7()
#  title        | text                     | not null |
#  is_completed | boolean                  | not null | false
#  created_at   | timestamp with time zone | not null | now()
# Indexes: "tasks_pkey" PRIMARY KEY, btree (id)

docker compose exec postgres psql -U postgres -d rest_node -c 'select id, hash, created_at from drizzle.__drizzle_migrations'
# одна строка
```

Приложение по-прежнему запускается, `/health` → `db: up`. Код приложения таблицу пока не трогает.

---

## Шаг 5. Репозиторий

### `src/repositories/task.repository.ts`

Копия из node/mongo (в express/postgres он такой же):

```sh
# из node/postgres
mkdir -p src/repositories
cp ../mongo/src/repositories/task.repository.ts src/repositories/
```

### `src/repositories/drizzle-task.repository.ts`

Скелет (полная версия — `express/postgres/src/repositories/drizzle-task.repository.ts`, но сначала попробуй сам):

```ts
import type { CreateTaskDto, UpdateTaskDto } from '@rest/contract';
import { desc, eq } from 'drizzle-orm';
import * as z from 'zod';
import { db } from '../db/drizzle.ts';
import { taskTable } from '../models/task.model.ts';
import type { TaskRepository } from './task.repository.ts';

const taskColumns = {
  id: taskTable.id,
  title: taskTable.title,
  isCompleted: taskTable.isCompleted,
};

const isUuid = (id: string) => z.uuid().safeParse(id).success;

export class DrizzleTaskRepository implements TaskRepository {
  async findAll() {
    // db.select(taskColumns).from(taskTable).orderBy(desc(taskTable.createdAt), desc(taskTable.id))
  }

  async findById(id: string) {
    if (!isUuid(id)) return undefined;
    // const [task] = await db.select(taskColumns).from(taskTable).where(eq(taskTable.id, id)).limit(1);
  }

  async create(data: CreateTaskDto) {
    // const [task] = await db.insert(taskTable).values(data).returning(taskColumns);
    // если task нет → throw new Error('INSERT did not return a row')
  }

  async update(id: string, data: UpdateTaskDto) {
    if (!isUuid(id)) return undefined;
    // const [task] = await db.update(taskTable).set(data).where(eq(taskTable.id, id)).returning(taskColumns);
  }

  async delete(id: string) {
    if (!isUuid(id)) return false;
    // const { rowCount } = await db.delete(taskTable).where(eq(taskTable.id, id));
    // return (rowCount ?? 0) > 0;
  }
}
```

Разберём, что тут Postgres/Drizzle-специфичное.

**`taskColumns` вместо маппера.** В node/mongo маппер переводил `_id → id` и прятал timestamps. Здесь то же самое делает выборка колонок. `db.select(taskColumns)` генерирует `select "id", "title", "is_completed" from "tasks"`, и Drizzle возвращает объекты с ключами **из `taskColumns`**: `{ id, title, isCompleted }`. Тип выводится как `{ id: string; title: string; isCompleted: boolean }` и совпадает с `TaskDto`, `created_at` в ответ не попадает. Поэтому папки `mappers/` нет. `db.select()` без аргумента вернул бы все колонки, включая `createdAt: Date`, и он утёк бы в API.

**Невалидный id → 404 (как в express/postgres).** Колонка `id` имеет тип `uuid`. Если передать в `where id = $1` строку `'1'`, Postgres не сможет привести её к uuid и бросит ошибку `invalid input syntax for type uuid: "1"` (код `22P02`). Drizzle завернёт её в `DrizzleQueryError`, и клиент получит **500**. Охрана `isUuid` стоит до запроса: `GET /tasks/1` → `undefined` → роутер отвечает `404 Task 1 not found`. Это тот же приём, что `isObjectIdOrHexString` в node/mongo, и заодно экономия одного похода в базу.

Нюанс: `z.uuid()` строже, чем Postgres. Zod требует корректные биты версии (1–8) и варианта (`8|9|a|b`), плюс пропускает nil `000…0` и max `fff…f`. Postgres принимает любые 32 hex-цифры, и даже без дефисов или в `{}`. Строки «валидны для PG, но не для zod» получат 404 без запроса. Строк, которые zod пропустит, а PG отвергнет, нет, так что 500 недостижим. Наши id (v7 от `uuidv7()`) zod пропускает.

**`const [task] = …`.** `select`/`returning` всегда возвращают **массив**: в SQL нет «одной строки». Деструктуризация берёт первый элемент. Благодаря `noUncheckedIndexedAccess` в `tsconfig.base.json` тип `task` — `{…} | undefined`, и это ровно контракт `findById`/`update`. `.limit(1)` — подсказка базе: дальше не искать (по первичному ключу строка и так одна).

**`returning(taskColumns)` в create/update.** Без `RETURNING` INSERT/UPDATE в Postgres возвращает только количество строк. Чтобы отдать клиенту созданную задачу (с `id`, который сгенерировала база) или обновлённую, нужен второй SELECT, а `RETURNING` делает это в том же запросе. Это аналог `{ returnDocument: 'after' }` в Mongoose: возвращаются значения **после** апдейта. В `returning` тоже передаём `taskColumns`, ради той же формы ответа.

**`throw` в `create`.** INSERT без конфликтов всегда возвращает строку, но тип `task` из-за `noUncheckedIndexedAccess` — `| undefined`, а `create` обещает `Promise<TaskDto>`. Явный throw сужает тип и честно падает (→ 500), если инвариант нарушится.

**`delete` → boolean через `rowCount`.** Без `.returning()` драйвер node-postgres возвращает сырой `QueryResult` из `pg`: `{ rows, rowCount, command, … }`. `rowCount` — сколько строк удалено, 0 или 1. В типах он `number | null` (null бывает у команд, которые строки не считают), отсюда `?? 0`. Альтернатива: `.returning({ id: taskTable.id })` и `rows.length > 0`, это тоже работает, но гоняет лишние данные. Как и `deletedCount` в Mongo.

**`update` с пустым `set`.** `db.update(taskTable).set({})` сгенерировал бы `update "tasks" set  where …`, то есть синтаксическую ошибку → 500. До репозитория пустой объект не доходит: `UpdateTaskSchema` требует хотя бы одно поле (400 `at least one field is required`). Ключи со значением `undefined` Drizzle в `SET` не включает, так что `{ isCompleted: true }` обновит только одну колонку.

**Порядок `findAll`: `desc(createdAt), desc(id)`.** Новые сверху, как в node/mongo и express/postgres. Второй ключ нужен для стабильности: `now()` в Postgres — время **начала транзакции**, и у строк, вставленных в одной транзакции, `created_at` одинаковый. Без второго ключа порядок таких строк не определён: SQL без `ORDER BY` вообще ничего не гарантирует. UUID v7 растёт со временем, поэтому `desc(id)` — естественный тай-брейкер.

**Очереди записи нет, как и в node/mongo.** Каждый INSERT/UPDATE/DELETE — атомарная операция внутри Postgres (транзакция на один стейтмент, блокировка строки при UPDATE/DELETE). Параллельные POST не затирают друг друга. Если запросов больше, чем `max` соединений пула (по умолчанию 10), лишние ждут свободное соединение **в очереди пула**, а не в нашем коде.

**Проверка**

```sh
pnpm --filter rest-node-postgres typecheck    # без ошибок
```

Если typecheck ругается, что `findAll` возвращает не `TaskDto[]`, проверь, что в `select` передан `taskColumns`, а не пусто.

---

## Шаг 6. Task router и подключение в app.ts

### `src/routes/task.router.ts`

**Копия из node/mongo без единой правки** (а там — копия из node/local):

```sh
cp ../mongo/src/routes/task.router.ts src/routes/   # из node/postgres
```

Третье хранилище, а роутер всё тот же. Сообщения, коды и формы ответов (`{ task }`, `{ tasks }`, `{ message }`) совпадают автоматически.

### `src/app.ts`

```ts
import { DrizzleTaskRepository } from './repositories/drizzle-task.repository.ts';
import { createTaskRouter } from './routes/task.router.ts';

const taskRepository = new DrizzleTaskRepository();

const handlers = [cors, logger, createTaskRouter(taskRepository), createHealthRouter(isDatabaseConnected), notFound];
```

Создавать репозиторий на уровне модуля (до connect) безопасно: импорт `db` создаёт `Pool`, а `Pool` ленивый и не подключается, пока не придёт первый запрос.

**Проверка** (`pnpm --filter rest-node-postgres dev`, затем в другом терминале):

```sh
B=localhost:3103

curl -s $B/tasks                                                             # {"tasks":[]}
curl -si -X POST $B/tasks -H 'Content-Type: application/json' -d '{"title":"  Buy milk  "}'
# 201 {"task":{"id":"019a…-7…","title":"Buy milk","isCompleted":false}}   ← uuid v7, trim от zod
ID=<id из ответа>

curl -si $B/tasks/$ID                                                        # 200 {"task":{…}}
curl -si -X PATCH $B/tasks/$ID -H 'Content-Type: application/json' -d '{"isCompleted":true}'
# 200 {"task":{…,"isCompleted":true}}   ← новое значение (RETURNING после UPDATE)
curl -si -X PATCH $B/tasks/$ID -H 'Content-Type: application/json' -d '{}'  # 400 at least one field is required
curl -si -X DELETE $B/tasks/$ID                                              # 204
curl -si -X DELETE $B/tasks/$ID                                              # 404 Task <id> not found

curl -si $B/tasks/1                                                          # 404 {"message":"Task 1 not found"}  (без запроса в базу)
curl -si $B/tasks/019a0000-0000-7000-8000-000000000000                       # 404 (валидный uuid, строки нет — запрос был)
curl -si $B/tasks/%E0%A4%A                                                   # 400 Failed to decode param …
curl -si -X POST $B/tasks -H 'Content-Type: application/json' -d '{"title":""}'   # 400 title must be a non-empty string
curl -si -X POST $B/tasks -H 'Content-Type: text/plain' -d '{"title":"x"}'        # 415
```

Смотри в лог dev-сервера: на каждый вызов репозитория Drizzle печатает SQL. Например:

```text
Query: insert into "tasks" ("id", "title", "is_completed", "created_at") values (default, $1, $2, default) returning "id", "title", "is_completed" -- params: ["Buy milk", false]
Query: update "tasks" set "is_completed" = $1 where "tasks"."id" = $2 returning "id", "title", "is_completed" -- params: [true, "019a…"]
```

Обрати внимание: значения уходят **параметрами** (`$1`, `$2`), а не вклеиваются в строку SQL. Поэтому SQL-инъекции нет. И для `/tasks/1` строки `Query:` нет: охрана сработала раньше.

Посмотреть, что реально лежит в базе (только чтение):

```sh
docker compose exec postgres psql -U postgres -d rest_node -c 'select * from tasks order by created_at desc'
# id | title | is_completed | created_at
```

Сравни с ответом API: `is_completed` превратился в `isCompleted`, `created_at` скрыт. Это работа `taskColumns`.

---

## Шаг 7. Ошибки Postgres в error handler

`error-handler.middleware.ts` — копия из node/mongo: всё, что не `HttpError`, превращается в `500 Something went wrong!`. В express/postgres то же самое (`err.status ?? 500`). Его `AppError` относится к сервисному слою, ошибки Postgres он не разбирает.

Какие ошибки базы вообще возможны (SQLSTATE в `err.cause.code`):

| Код      | Имя                      | Когда возникает                                        | Достижима у нас?                                        |
| -------- | ------------------------ | ------------------------------------------------------ | ------------------------------------------------------- |
| `22P02`  | invalid_text_representation | `where id = '1'` для колонки `uuid`                  | нет: охрана `isUuid` в репозитории                      |
| `23502`  | not_null_violation       | INSERT без `title`                                     | нет: zod отсекает раньше                                |
| `23505`  | unique_violation         | дубликат по уникальному индексу                        | нет: уникальных колонок кроме `id` (его даёт база) нет  |
| `42601`  | syntax_error             | `update … set  where …` (пустой `set`)                 | нет: `UpdateTaskSchema` требует ≥ 1 поле                |
| `42P01`  | undefined_table          | забыл `db:migrate`                                     | да → 500, и это правильно (чинится миграцией)           |
| `ECONNREFUSED`, `57P01` | (сетевая / admin shutdown) | база недоступна или перезапускается                  | да → 500, и это правильно                               |

Значит, **поведение express/postgres повторяется и без изменений** (как и в node/mongo на шаге 7).

Для понимания (и как страховку) можешь добавить маппинг:

```ts
import { DrizzleQueryError } from 'drizzle-orm';

const pgCode = (err: unknown) =>
  err instanceof DrizzleQueryError && err.cause && 'code' in err.cause ? err.cause.code : undefined;

const toStatus = (err: unknown) => {
  if (err instanceof HttpError) return err.status;
  // TODO: pgCode(err) === '22P02' → 400 (или 404, если «кривой id» = «нет такого»)
  // TODO: '23505' → 409
  return 500;
};
// message: для 4xx — своё сообщение, для 5xx — 'Something went wrong!'
```

- `err.message` у `DrizzleQueryError` выглядит как `Failed query: select "id", … where "tasks"."id" = $1 params: 1`, то есть содержит **текст SQL**. Наружу его отдавать нельзя: если маппишь, отдавай своё сообщение.
- Компромисс тот же, что в node/mongo: HTTP-слой начинает знать про базу. Чище переводить ошибки в репозитории (как сейчас: охрана → `undefined` → 404).

**Эксперимент (потом откатить):** убери охрану в `findById` и вызови `curl -si localhost:3103/tasks/1`. Будет 500, в stderr `DrizzleQueryError: Failed query: …` и ниже `[cause]: error: invalid input syntax for type uuid: "1"` с `code: '22P02'`. Верни охрану: ответ должен совпадать с express/postgres, `404 Task 1 not found`.

---

## Шаг 8. Жизненный цикл пула: Postgres упала

Сводка всех сценариев (проверь каждый руками):

| Сценарий                                  | Что происходит                                                                                                   |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Postgres не запущена при старте           | `select 1` → `ECONNREFUSED` **сразу** (порт закрыт) → лог → `process.exit(1)`, порт 3103 не открыт              |
| Хост не отвечает (нет ответа на SYN)      | ждём `connectionTimeoutMillis` (5 с) → `timeout exceeded when trying to connect` → exit 1                       |
| Нет базы `rest_node` / неверный пароль    | быстрый ответ сервера: `3D000` / `28P01` → exit 1                                                               |
| Нет таблицы (забыл migrate)               | старт **успешный** (`select 1` таблицу не трогает), но `/tasks` → 500 `relation "tasks" does not exist`         |
| Postgres упала во время работы            | простаивающие соединения получают `57P01 terminating connection` → `pool.on('error')` → лог; `/health` → `db: "down"` сразу; `/tasks` → 500 сразу |
| Postgres вернулась                        | пул просто открывает новые соединения на следующем запросе → `db: "up"`, рестарт не нужен                      |
| Ctrl+C / SIGTERM                          | `server.close` → дождаться in-flight → `pool.end()` → процесс завершается сам                                  |

Отличия от Mongo:

- **Ошибки приходят быстро, а не по таймауту.** Mongoose при упавшей базе держал запросы 5–10 с (server selection / буфер). pg пытается открыть новое соединение, получает `ECONNREFUSED` и падает сразу.
- **«Переподключения» как механизма нет, оно и не нужно.** Пул не держит состояния «подключён/отключён». Битое соединение выбрасывается, на следующий запрос открывается новое. Поэтому health приходится проверять запросом.
- **Без `pool.on('error')` упавшая база убивает процесс,** даже если в этот момент запросов не было.

```sh
# терминал 1: pnpm --filter rest-node-postgres dev
curl -s localhost:3103/health                      # чтобы в пуле было простаивающее соединение (живёт 10 с)
docker compose stop postgres                       # в течение этих 10 с
# в терминале 1: Unexpected error on idle database client error: terminating connection due to administrator command (57P01)
# (если прошло > 10 с, idle-соединение уже закрыто и этой строки не будет — это нормально)
curl -s localhost:3103/health                      # сразу: {"status":"ok","db":"down"}
time curl -si localhost:3103/tasks                 # сразу → 500 {"message":"Something went wrong!"}
docker compose start postgres
curl -s localhost:3103/health                      # {"status":"ok","db":"up"}
```

**Эксперимент (потом откатить):** закомментируй `pool.on('error', …)`, сделай `curl localhost:3103/health` (чтобы в пуле было простаивающее соединение) и в течение 10 с выполни `docker compose restart postgres`. Процесс упадёт с `Error: terminating connection due to administrator command` / `Unhandled 'error' event`. Если ждать дольше 10 с, соединение уже закроется по `idleTimeoutMillis`, и падать будет нечему. Верни слушатель.

Под `tsx watch` после `exit(1)` процесс-наблюдатель остаётся жив и перезапустит приложение при сохранении файла. Под `pnpm start` процесс просто завершится с кодом 1 (`echo $?` → 1).

---

## Шаг 9. api.http

Как в node/mongo: четыре CRUD-запроса, id берётся из ответа POST через REST Client (VS Code):

```http
@baseUrl = http://localhost:3103
@path = tasks
@taskId = {{createTask.response.body.task.id}}

### Create a task → 201
# @name createTask
POST {{baseUrl}}/{{path}}
Content-Type: application/json

{
  "title": "First task"
}

### Get task by id → 200
GET {{baseUrl}}/{{path}}/{{taskId}}

### Update a task → 200
PATCH {{baseUrl}}/{{path}}/{{taskId}}
Content-Type: application/json

{
  "isCompleted": true
}

### Delete a task → 204 (second time → 404)
DELETE {{baseUrl}}/{{path}}/{{taskId}}
```

- Сначала выполни `Create`: пока запроса `createTask` не было, `{{taskId}}` не разрешится.
- Отличие от `node/mongo/api.http` только в порте. id теперь uuid v7 вместо 24 hex, но файлу это всё равно.
- Остальные кейсы (`/tasks/1` → 404, валидный, но несуществующий uuid → 404, 400/415, health) проверены curl-ом на шагах 3 и 6. Если хочешь, добавь их по образцу `express/postgres/api.http` (`@missingId = 019a0000-0000-7000-8000-000000000000`).

---

## Шаг 10. Финальные проверки

```sh
pnpm --filter rest-node-postgres typecheck
pnpm --filter rest-node-postgres build        # → node/postgres/dist (drizzle.config.ts туда не попадает)
pnpm --filter rest-node-postgres start        # node --env-file=.env dist/index.js — то же, что dev
```

Чек-лист:

- [ ] `/health` → `{"status":"ok","db":"up"}`
- [ ] `drizzle/0000_*.sql` совпадает с express/postgres, `db:migrate` повторно ничего не делает
- [ ] CRUD из `api.http` даёт ожидаемые коды
- [ ] `GET /tasks/1` → 404 `Task 1 not found` (как в express/postgres), в логе нет `Query:`
- [ ] PATCH возвращает **обновлённую** задачу
- [ ] в ответах нет `created_at`/`createdAt`, есть `isCompleted` (не `is_completed`)
- [ ] `GET /tasks` — новые сверху
- [ ] Postgres выключена → старт сразу падает с exit 1
- [ ] Postgres перезапущена во время работы (≤ 10 с после запроса) → в логе `Unexpected error on idle database client`, процесс жив, после старта базы всё работает
- [ ] Ctrl+C → `Database connections closed`, процесс завершается **сразу**
- [ ] 10 параллельных POST → все 201 (цикл из `node/local/EXPLANATION.md`, порт 3103)

Сравнение бок о бок с express/postgres (`pnpm --filter rest-node-express-postgres dev`, порт 3203, база `rest_express`, данные свои):

```sh
for p in 3103 3203; do echo "== $p"; curl -si localhost:$p/tasks/1 | head -1; curl -s localhost:$p/tasks/1; echo; done
for p in 3103 3203; do echo "== $p"; curl -si -X POST localhost:$p/tasks -H 'Content-Type: text/plain' -d '{"title":"x"}' | head -1; done
for p in 3103 3203; do echo "== $p"; curl -s localhost:$p/nope; echo; done
```

Расхождения должны быть только из таблицы ниже: HTTP-слой плюс сервисный слой express/postgres.

---

## Чем отличается от node/mongo

| Что                     | node/mongo                                                   | node/postgres                                                              |
| ----------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Хранилище               | `MongooseTaskRepository`, коллекция `rest_node.tasks`        | `DrizzleTaskRepository`, таблица `rest_node.public.tasks`                  |
| Конфиг                  | `PORT=3102`, `MONGO_URL` → `config.mongoUrl`                 | `PORT=3103`, `DATABASE_URL` → `config.db`                                  |
| База / таблица          | создаются сами при первой вставке                            | база — `init.sql` при первом старте volume; таблица — `db:generate` + `db:migrate` |
| Схема                   | `Schema` + `model()` (регистрирует модель)                   | `pgTable()` — только описание для TS; в базе её создаёт миграция           |
| id                      | `ObjectId` → 24 hex через маппер                             | `uuid DEFAULT uuidv7()`, генерирует база                                   |
| Форма ответа            | маппер `toTaskDto`                                           | выборка `taskColumns`, маппера нет                                         |
| Кривой id               | `isObjectIdOrHexString` → 404 (иначе `CastError` → 500)      | `z.uuid()` → 404 (иначе `22P02` → 500)                                     |
| Апдейт                  | `findByIdAndUpdate(…, { returnDocument: 'after' })`          | `update().set().where().returning()`                                       |
| Удаление                | `deletedCount`                                               | `rowCount` из `QueryResult`                                                |
| Timestamps              | `timestamps: true` (`createdAt` + `updatedAt`)               | только `created_at DEFAULT now()`; `updatedAt` нет                         |
| Порядок `GET /tasks`    | `createdAt` desc                                             | `created_at` desc, `id` desc                                               |
| Подключение             | `mongoose.connect()` — явный шаг                             | `Pool` ленивый; проверка — `select 1`                                      |
| Нет базы при старте     | exit 1 через 5 с (`serverSelectionTimeoutMS`)                | exit 1 сразу (`ECONNREFUSED`), 5 с только при зависшем хосте               |
| `/health`               | синхронный `readyState === 1`                                | асинхронный `select 1` на каждый запрос                                    |
| База упала в работе     | запросы висят 5–10 с → 500                                   | 500 сразу; idle-соединения → `pool.on('error')`                            |
| Shutdown                | `mongoose.disconnect()`; без него процесс висит вечно        | `pool.end()`; без него выходит через ~10 с (`idleTimeoutMillis`)           |
| SQL / запросы в логе    | нет                                                          | `logger: true` — каждый SQL с параметрами                                  |
| Зависимости             | `mongoose`                                                   | `drizzle-orm`, `pg`, `zod` (+ dev: `drizzle-kit`, `@types/pg`)             |
| Новые файлы             | `mappers/`                                                   | `drizzle.config.ts`, `drizzle/`; без `mappers/`                            |
| Без изменений           | errors, helpers, middlewares, `task.router.ts`, `task.repository.ts`, цепочка в `app.ts` | ←                                              |

## Чем отличается от express/postgres

| Что                     | express/postgres                                                         | node/postgres                                              |
| ----------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------- |
| Сервер                  | `express()`, `app.listen(port, cb(err))`                                 | `createServer(app)` + событие `'error'`                    |
| Слои                    | router → **`TaskService`** → repository                                  | router → repository (как node/local, node/mongo)           |
| Валидация тела          | `validateBody(schema)` middleware → `ValidationError` (400)              | `safeParse` в хендлере → `sendJson(400)`                   |
| 404 задачи              | `NotFoundError` из сервиса → error handler                               | `sendJson(404)` прямо в роутере                            |
| PATCH `title` у выполненной задачи | **409** `Completed task cannot be renamed` (правило в сервисе)     | 200, правила нет                                           |
| PATCH: запросов к базе  | 2 (`getById` в сервисе + `UPDATE`)                                       | 1 (`UPDATE … RETURNING`)                                   |
| Тело / CORS / логи      | `express.json()`, `cors()`, `morgan('tiny')`                             | `readJson`, handlers `cors`, `logger`                      |
| 404 на неизвестный путь | `Not found`                                                              | `Not Found`                                                |
| `text/plain` в POST     | 400 (тело пропущено)                                                     | 415                                                        |
| Shutdown                | `server.close` → `closeDatabase()` → `process.exit(0)`, без лога сигнала | + `closeIdleConnections`, таймаут 10 с, выход без `exit`   |
| tsconfig                | `tsconfig.json` (noEmit) + `tsconfig.build.json`                         | один `tsconfig.json` (или так же, если повторил шаг 1)     |
| Порт / база             | 3203 / `rest_express`                                                    | 3103 / `rest_node`                                         |
| **Слой данных**         | `db/drizzle.ts`, `models/`, `drizzle-task.repository.ts`, `drizzle.config.ts`, `drizzle/` | **тот же код**                            |
| Кривой id, сообщения, формы ответов | 404 `Task 1 not found`, `{ task }`/`{ tasks }`/`{ message }` | то же                                                      |

Остальные мелкие расхождения HTTP-слоя (`/TASKS`, `//`, `HEAD`, `ETag`, charset) те же, что между express/local и node/local: см. таблицу «Behavioral differences» в `node/local/EXPLANATION.md`.

---

## Заметка: что прячет Drizzle по сравнению с сырым `pg`

Альтернатива — только `pg` без ORM. Здесь мы её **не строим**, но полезно знать, что пришлось бы делать руками. Например, `findById`:

```ts
const { rows } = await pool.query(
  'SELECT id, title, is_completed AS "isCompleted" FROM tasks WHERE id = $1 LIMIT 1',
  [id],
);
return rows[0];
```

| Drizzle делает за тебя                                              | С сырым `pg`                                                                                                   |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Строит SQL из `select().from().where(eq(...))`                      | пишешь SQL строкой; опечатка в имени колонки видна только в рантайме                                           |
| Параметры `$1, $2` подставляются сами                               | ставишь `$n` руками и передаёшь массив; **никогда** не вклеивай значения через `${}` в строку — SQL-инъекция   |
| `is_completed` ↔ `isCompleted` по описанию колонки                  | алиасы `AS "isCompleted"` в каждом запросе (кавычки обязательны: без них Postgres приведёт имя к нижнему регистру) или маппер |
| Тип результата выводится из `pgTable` и выборки                     | `rows` имеет тип `any[]`; `pool.query<TaskDto>(…)` — просто утверждение, никакой проверки                     |
| `set(data)` включает только переданные поля                         | собирать `SET title = $1, is_completed = $2` динамически под каждый PATCH и следить за номерами `$n`           |
| `.returning(taskColumns)`                                           | `RETURNING id, title, is_completed AS "isCompleted"` руками                                                    |
| `rowCount` пробрасывается как есть                                  | то же самое: `const { rowCount } = await pool.query('DELETE …')`                                               |
| Миграции: `db:generate` пишет DDL по диффу схемы, `db:migrate` ведёт журнал | писать `CREATE TABLE`/`ALTER TABLE` руками и самому учитывать, что уже применено (или взять node-pg-migrate) |
| `DrizzleQueryError` с текстом запроса и `cause`                     | сырой `DatabaseError` с `code`, `detail`, `constraint` (Drizzle его и кладёт в `cause`)                        |
| Логгер запросов (`logger: true`)                                    | `console.log` вокруг `pool.query` руками                                                                       |
| —                                                                   | `Pool`, `pool.on('error')`, `pool.end()`, `connectionTimeoutMillis`: **то же самое**, это уже уровень драйвера, и Drizzle его не прячет |

Drizzle — тонкий слой: он почти 1:1 повторяет SQL, а пул, соединения и ошибки остаются от `pg`. Поэтому lifecycle-код (`db/drizzle.ts`, `index.ts`) выглядел бы так же и без ORM. Если захочешь сделать `node/postgres` совсем без библиотек, заменить придётся только `db/`, `models/` (на SQL-файлы миграций) и `drizzle-task.repository.ts`. Интерфейс `TaskRepository` и весь HTTP-слой останутся прежними.
