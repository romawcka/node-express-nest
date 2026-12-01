# REST: Node vs Express vs Nest

<details open>
<summary><b>English</b></summary>

<br/>

A study monorepo: the same Task CRUD REST API is built 9 times — with plain Node, Express and NestJS, each with three storages (local JSON file, MongoDB, Postgres). The goal is to understand what Express and Nest do under the hood and what they hide from us. Fastify, Deno and Bun are [planned](#planned) next.

Every implementation exposes the same API:

| Method   | Path         | Description             |
| -------- | ------------ | ----------------------- |
| `GET`    | `/tasks`     | list tasks              |
| `GET`    | `/tasks/:id` | get one task            |
| `POST`   | `/tasks`     | create a task           |
| `PATCH`  | `/tasks/:id` | partially update a task |
| `DELETE` | `/tasks/:id` | delete a task           |
| `GET`    | `/health`    | service (and DB) status |

### Implementation matrix

|             | local (JSON file) | mongo (MongoDB)  | postgres (Drizzle) |
| ----------- | ----------------- | ---------------- | ------------------ |
| **node**    | done `:3101`      | done `:3102`     | done `:3103`       |
| **express** | done `:3201`      | done `:3202`     | done `:3203`       |
| **nest**    | scaffold `:3301`  | scaffold `:3302` | scaffold `:3303`   |
| fastify     | planned `:3401`   | planned `:3402`  | planned `:3403`    |
| deno        | planned `:3501`   | planned `:3502`  | planned `:3503`    |
| bun         | planned `:3601`   | planned `:3602`  | planned `:3603`    |

**done** — implemented · **scaffold** — `package.json`, `tsconfig.json`, `.env.example` (and `nest-cli.json`, `.swcrc`) are set up, `src/` is still empty · **planned** — only an empty folder with `.gitkeep`

### Packages

| Folder             | Package (`--filter`)         | Port | Storage (file / database)   | Docs                                         |
| ------------------ | ---------------------------- | ---- | --------------------------- | -------------------------------------------- |
| `node/local`       | `rest-node-vanilla-local`    | 3101 | `db.json`                   | [EXPLANATION.md](node/local/EXPLANATION.md)    |
| `node/mongo`       | `rest-node-vanilla-mongo`            | 3102 | `rest_node`                 | [EXPLANATION.md](node/mongo/EXPLANATION.md)    |
| `node/postgres`    | `rest-node-vanilla-postgres`         | 3103 | `rest_node`                 | [EXPLANATION.md](node/postgres/EXPLANATION.md) |
| `express/local`    | `rest-node-express-local`    | 3201 | `db.json`                   | —                                            |
| `express/mongo`    | `rest-node-express-mongo`    | 3202 | `rest_express`              | —                                            |
| `express/postgres` | `rest-node-express-postgres` | 3203 | `rest_express`              | —                                            |
| `nest/local`       | `rest-node-nest-local`       | 3301 | —                         | —                                            |
| `nest/mongo`       | `rest-node-nest-mongo`       | 3302 | `rest_nest`                 | —                                            |
| `nest/postgres`    | `rest-node-nest-postgres`    | 3303 | `rest_nest`                 | —                                            |

Each finished `node/*` package has an `EXPLANATION.md`: how it works, what Express does that it doesn't, and how it differs from the matching `express/*` package. The `express/*` and `nest/*` packages don't have one yet.

### Architecture

```mermaid
flowchart LR
    client["Client<br/>api.http / curl"] --> routes

    subgraph app["App (node / express / nest)"]
        routes["Routes<br/>/tasks, /health"] --> validation["zod validation<br/>CreateTaskSchema / UpdateTaskSchema"]
        validation --> repo["TaskRepository<br/>(interface)"]
        validation -.-> service["TaskService<br/>(express/postgres only)"]
        service -.-> repo
    end

    contract["@rest/contract<br/>schemas and DTOs"] -.-> validation

    repo --> fileRepo["FileTaskRepository"]
    repo --> mongoRepo["MongooseTaskRepository"]
    repo --> pgRepo["DrizzleTaskRepository"]

    fileRepo --> json[("db.json")]
    mongoRepo --> mongo[("MongoDB")]
    pgRepo --> pg[("Postgres")]
```

`express/postgres` also tries out a service layer: `routes/task.router.ts` → `services/task.service.ts` (`TaskService`) → `TaskRepository`. Validation runs in `middlewares/validate-body.middleware.ts`, and errors are classes from `errors/app.error.ts` (`NotFoundError` 404, `ValidationError` 400, `ConflictError` 409 — a completed task cannot be renamed). `routes/task-no-service.router.ts` (the same router without a service) and `db/drizzle-no-pool.ts` (Drizzle without a separate `Pool`) are not used and are kept for comparison. All `node/*` packages use plain `router → repository`.

### Stack

- **Node 22** (`.nvmrc`), **TypeScript**, ESM
- **pnpm workspaces** + **catalogs** (shared dependency versions in `pnpm-workspace.yaml`; nest uses the named `catalog:nest` for TypeScript 6)
- **Turborepo** (`turbo.json`) — runs `dev` / `build` / `typecheck` across packages
- **zod** — input validation
- **Express 5**, **NestJS 12**; plain Node uses only `node:http`
- **Mongoose 9** for MongoDB, **Drizzle ORM** + **pg** for Postgres (migrations in each package's `drizzle/`)
- `packages/contract` (`@rest/contract`) — shared schemas and types: `CreateTaskSchema`, `UpdateTaskSchema`, `TaskDto`, `CreateTaskDto`, `UpdateTaskDto`. Consumed straight from source (`exports: ./src/index.ts`), no build step.
- **Docker Compose** — MongoDB 8 and Postgres 18 for local development

### Structure

```
.
├── docker/postgres/init.sql    # creates rest_node, rest_express, rest_nest databases
├── docker-compose.yml          # mongo + postgres
├── packages/
│   └── contract/               # @rest/contract: zod schemas and DTOs
├── node/                       # plain Node, no framework
│   ├── local/
│   ├── mongo/
│   └── postgres/
├── express/
│   ├── local/
│   ├── mongo/
│   └── postgres/
├── nest/
│   ├── local/
│   ├── mongo/
│   └── postgres/
├── fastify/                    # planned: local/, mongo/, postgres/ (only .gitkeep)
├── deno/                       # planned: local/, mongo/, postgres/ (only .gitkeep)
├── bun/                        # planned: local/, mongo/, postgres/ (only .gitkeep)
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── turbo.json
```

Example app — `express/mongo`:

```
express/mongo/
├── .env.example
├── api.http
├── package.json
├── tsconfig.json
└── src/
    ├── app.ts
    ├── index.ts
    ├── configs/
    │   └── app.config.ts
    ├── db/
    │   └── mongoose.ts
    ├── mappers/
    │   └── task.mapper.ts
    ├── middlewares/
    │   └── error-handler.middleware.ts
    ├── models/
    │   └── task.model.ts
    ├── repositories/
    │   ├── mongoose-task.repository.ts
    │   └── task.repository.ts
    └── routes/
        ├── health.router.ts
        └── task.router.ts
```

`node/*` adds what Express gives for free: `helpers/` (`router.helper.ts`, `json-body.helper.ts`, `send.helper.ts`), `errors/http.error.ts` and the `cors` / `logger` middlewares. Postgres packages add `drizzle.config.ts`, `drizzle/` (migrations) and `tsconfig.build.json`.

### Quick start

```bash
nvm use                 # Node 22 from .nvmrc
pnpm install

# in every app you want to run
cp express/mongo/.env.example express/mongo/.env

# mongo/postgres apps only
pnpm db:up              # start MongoDB and Postgres (pnpm db:down to stop)

# postgres apps only: create the tables (once, and after schema changes)
pnpm --filter rest-node-express-postgres db:migrate

# run one app
pnpm --filter rest-node-express-mongo dev

# or a group / everything (via turbo)
pnpm dev:express        # also dev:node, dev:nest, dev (scaffolds without src/ will fail)
```

> On macOS you can run Docker via [colima](https://github.com/abiosoft/colima):
> `colima start --dns 1.1.1.1 --dns 8.8.8.8`

Package names for `--filter` are in the [Packages](#packages) table: `rest-node-<framework>-<storage>` for everything on Node (`rest-node-vanilla-*` for plain Node, `rest-node-express-*`, `rest-node-nest-*`, later `rest-node-fastify-*`); other runtimes will be `rest-deno-*` and `rest-bun-*`.

Ports and environment variables are in each app's `.env.example` (`PORT`, plus `DB` for local, `MONGO_URL` for mongo, `DATABASE_URL` for postgres).

Finished apps include an `api.http` file for manual API testing (REST Client in VS Code / HTTP Client in JetBrains).

Type checking and build (the nest scaffolds without `src/` fail for now):

```bash
pnpm typecheck
pnpm build
```

### Conventions

- Files are named `<entity>.<role>.ts`: `task.router.ts`, `task.repository.ts`, `mongoose-task.repository.ts`, `error-handler.middleware.ts`, `app.config.ts`, `task.model.ts`, `task.mapper.ts`, `json-body.helper.ts`, `http.error.ts`, `task.service.ts`. The exception is `db/` (`mongoose.ts`, `drizzle.ts`).
- Role folders are plural (`configs/`, `routes/`, `repositories/`, `models/`, `middlewares/`, `mappers/`, `helpers/`, `errors/`, `services/`); the exception is `db/`.
- Task types and schemas are not duplicated in apps — they are imported from `@rest/contract` only.
- Every app has a `TaskRepository` interface; routes (or `TaskService` in `express/postgres`) depend on it, not on a concrete storage.

### Planned

Recommended order: **fastify → deno → bun**. Right now each folder only has `.gitkeep`. When a package is created, add its workspace glob to `pnpm-workspace.yaml`, a `dev:<group>` script to the root `package.json`, its dependencies to the catalog, and for postgres a `CREATE DATABASE rest_<group>;` line to `docker/postgres/init.sql` (it runs only on an empty volume, so an existing volume needs the database created by hand).

#### Fastify — `fastify/*`, ports 3401–3403

Packages `rest-node-fastify-{local,mongo,postgres}`. It stays on Node and reuses `@rest/contract` and the repositories, so it fits between Express (a thin layer over `node:http`) and Nest (a full framework). Nest can later run on top of it via `@nestjs/platform-fastify`.

What it teaches:

- route `schema` validation and typing via `@fastify/type-provider-zod` (no Express `ParamsDictionary` pain);
- plugins with encapsulation (`register`, `fastify-plugin`) and `decorate`;
- lifecycle hooks: `onRequest` / `preValidation` / `preHandler` / `onSend` / `onResponse` / `onClose`;
- built-in pino logger, `app.inject()` for tests, `app.close()` for graceful shutdown.

Defaults that differ from express/node:

- body limit 1MB; unknown content type → 415; empty body with `Content-Type: application/json` → 400;
- error shape `{ statusCode, code, error, message }` — a custom `setErrorHandler` is needed to return `{ message }` and to hide 500 messages;
- routing is case-sensitive and `/health/` → 404 without `ignoreTrailingSlash`;
- no ETag; `@fastify/cors` allows only `GET,HEAD,POST` by default.

#### Deno — `deno/*`, ports 3501–3503 · Bun — `bun/*`, ports 3601–3603

Packages `rest-deno-{local,mongo,postgres}` and `rest-bun-{local,mongo,postgres}` (not `rest-node-*`: these are not Node).

What they teach:

- the Web-standard `(req: Request) => Response` handler instead of `IncomingMessage` / `ServerResponse`, with no mutable `res`;
- body limits: Deno's `req.json()` has none (stream `req.body` and count bytes), Bun has `maxRequestBodySize`;
- `URLPattern` for routing;
- shutdown: `Deno.serve` + `server.shutdown()` + `Deno.addSignalListener`; Bun's `server.stop()`;
- Deno permissions (`--allow-net`, …); TypeScript runs without tsx, but `deno run` does not typecheck (`deno check` does).

How they fit into pnpm: each is a normal pnpm package whose `package.json` scripts call `deno` / `bun`. **pnpm installs dependencies, deno and bun only run the code — never run `bun install`** (it conflicts with pnpm). Deno reads pnpm's `node_modules`, so `@rest/contract`, mongoose and pg work without a `deno.json`; `deno check` needs `@types/node` in devDependencies. Bun needs `@types/bun` and `"types": ["bun"]`.

</details>

<details>
<summary><b>Українська</b></summary>

<br/>

Навчальний монорепозиторій: той самий REST API для задач (Task CRUD) реалізується 9 разів — на чистому Node, на Express і на NestJS, кожен із трьома сховищами (локальний JSON-файл, MongoDB, Postgres). Мета — зрозуміти, що Express і Nest роблять «під капотом» і що вони від нас приховують. Далі [заплановані](#заплановано) Fastify, Deno і Bun.

API в усіх реалізацій однаковий:

| Метод    | Шлях         | Опис                  |
| -------- | ------------ | --------------------- |
| `GET`    | `/tasks`     | список задач          |
| `GET`    | `/tasks/:id` | одна задача           |
| `POST`   | `/tasks`     | створити задачу       |
| `PATCH`  | `/tasks/:id` | частково оновити      |
| `DELETE` | `/tasks/:id` | видалити              |
| `GET`    | `/health`    | статус сервісу (і БД) |

### Матриця реалізацій

|             | local (JSON-файл) | mongo (MongoDB)   | postgres (Drizzle) |
| ----------- | ----------------- | ----------------- | ------------------ |
| **node**    | готово `:3101`    | готово `:3102`    | готово `:3103`     |
| **express** | готово `:3201`    | готово `:3202`    | готово `:3203`     |
| **nest**    | заготовка `:3301` | заготовка `:3302` | заготовка `:3303`  |
| fastify     | у планах `:3401`  | у планах `:3402`  | у планах `:3403`   |
| deno        | у планах `:3501`  | у планах `:3502`  | у планах `:3503`   |
| bun         | у планах `:3601`  | у планах `:3602`  | у планах `:3603`   |

**готово** — реалізовано · **заготовка** — налаштовані `package.json`, `tsconfig.json`, `.env.example` (і `nest-cli.json`, `.swcrc`), але `src/` поки порожній · **у планах** — лише порожня папка з `.gitkeep`

### Пакети

| Папка              | Пакет (`--filter`)           | Порт | Сховище (файл / БД)  | Документація                                 |
| ------------------ | ---------------------------- | ---- | --------------------- | -------------------------------------------- |
| `node/local`       | `rest-node-vanilla-local`    | 3101 | `db.json`             | [EXPLANATION.md](node/local/EXPLANATION.md)    |
| `node/mongo`       | `rest-node-vanilla-mongo`            | 3102 | `rest_node`           | [EXPLANATION.md](node/mongo/EXPLANATION.md)    |
| `node/postgres`    | `rest-node-vanilla-postgres`         | 3103 | `rest_node`           | [EXPLANATION.md](node/postgres/EXPLANATION.md) |
| `express/local`    | `rest-node-express-local`    | 3201 | `db.json`             | —                                            |
| `express/mongo`    | `rest-node-express-mongo`    | 3202 | `rest_express`        | —                                            |
| `express/postgres` | `rest-node-express-postgres` | 3203 | `rest_express`        | —                                            |
| `nest/local`       | `rest-node-nest-local`       | 3301 | —                   | —                                            |
| `nest/mongo`       | `rest-node-nest-mongo`       | 3302 | `rest_nest`           | —                                            |
| `nest/postgres`    | `rest-node-nest-postgres`    | 3303 | `rest_nest`           | —                                            |

У кожному готовому пакеті `node/*` є `EXPLANATION.md` (англійською): як він працює, що робить Express, чого цей пакет не робить, і чим він відрізняється від відповідного пакета `express/*`. У `express/*` і `nest/*` такого файлу поки немає.

### Архітектура

```mermaid
flowchart LR
    client["Клієнт<br/>api.http / curl"] --> routes

    subgraph app["Застосунок (node / express / nest)"]
        routes["Роути<br/>/tasks, /health"] --> validation["Валідація zod<br/>CreateTaskSchema / UpdateTaskSchema"]
        validation --> repo["TaskRepository<br/>(інтерфейс)"]
        validation -.-> service["TaskService<br/>(лише express/postgres)"]
        service -.-> repo
    end

    contract["@rest/contract<br/>схеми та DTO"] -.-> validation

    repo --> fileRepo["FileTaskRepository"]
    repo --> mongoRepo["MongooseTaskRepository"]
    repo --> pgRepo["DrizzleTaskRepository"]

    fileRepo --> json[("db.json")]
    mongoRepo --> mongo[("MongoDB")]
    pgRepo --> pg[("Postgres")]
```

У `express/postgres` додатково випробувано сервісний шар: `routes/task.router.ts` → `services/task.service.ts` (`TaskService`) → `TaskRepository`. Валідація — у `middlewares/validate-body.middleware.ts`, помилки — класи з `errors/app.error.ts` (`NotFoundError` 404, `ValidationError` 400, `ConflictError` 409 — виконану задачу не можна перейменувати). `routes/task-no-service.router.ts` (той самий роутер без сервісу) і `db/drizzle-no-pool.ts` (Drizzle без окремого `Pool`) не використовуються й лишені для порівняння. Усі пакети `node/*` мають просту схему `router → repository`.

### Стек

- **Node 22** (`.nvmrc`), **TypeScript**, ESM
- **pnpm workspaces** + **catalogs** (єдині версії залежностей у `pnpm-workspace.yaml`; nest бере TypeScript 6 з іменованого `catalog:nest`)
- **Turborepo** (`turbo.json`) — запуск `dev` / `build` / `typecheck` по всіх пакетах
- **zod** — валідація вхідних даних
- **Express 5**, **NestJS 12**; чистий Node — лише `node:http`
- **Mongoose 9** для MongoDB, **Drizzle ORM** + **pg** для Postgres (міграції — у `drizzle/` кожного пакета)
- `packages/contract` (`@rest/contract`) — спільні схеми й типи: `CreateTaskSchema`, `UpdateTaskSchema`, `TaskDto`, `CreateTaskDto`, `UpdateTaskDto`. Підключається напряму з вихідного коду (`exports: ./src/index.ts`), без збірки.
- **Docker Compose** — MongoDB 8 і Postgres 18 для локальної розробки

### Структура

```
.
├── docker/postgres/init.sql    # створює БД rest_node, rest_express, rest_nest
├── docker-compose.yml          # mongo + postgres
├── packages/
│   └── contract/               # @rest/contract: zod-схеми та DTO
├── node/                       # чистий Node, без фреймворків
│   ├── local/
│   ├── mongo/
│   └── postgres/
├── express/
│   ├── local/
│   ├── mongo/
│   └── postgres/
├── nest/
│   ├── local/
│   ├── mongo/
│   └── postgres/
├── fastify/                    # у планах: local/, mongo/, postgres/ (лише .gitkeep)
├── deno/                       # у планах: local/, mongo/, postgres/ (лише .gitkeep)
├── bun/                        # у планах: local/, mongo/, postgres/ (лише .gitkeep)
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── turbo.json
```

Приклад застосунку — `express/mongo`:

```
express/mongo/
├── .env.example
├── api.http
├── package.json
├── tsconfig.json
└── src/
    ├── app.ts
    ├── index.ts
    ├── configs/
    │   └── app.config.ts
    ├── db/
    │   └── mongoose.ts
    ├── mappers/
    │   └── task.mapper.ts
    ├── middlewares/
    │   └── error-handler.middleware.ts
    ├── models/
    │   └── task.model.ts
    ├── repositories/
    │   ├── mongoose-task.repository.ts
    │   └── task.repository.ts
    └── routes/
        ├── health.router.ts
        └── task.router.ts
```

`node/*` додає те, що Express дає «з коробки»: `helpers/` (`router.helper.ts`, `json-body.helper.ts`, `send.helper.ts`), `errors/http.error.ts` і middleware `cors` / `logger`. Postgres-пакети додають `drizzle.config.ts`, `drizzle/` (міграції) і `tsconfig.build.json`.

### Швидкий старт

```bash
nvm use                 # Node 22 з .nvmrc
pnpm install

# у кожному потрібному застосунку
cp express/mongo/.env.example express/mongo/.env

# лише для mongo/postgres-застосунків
pnpm db:up              # підняти MongoDB і Postgres (pnpm db:down — зупинити)

# лише для postgres-застосунків: створити таблиці (один раз і після змін схеми)
pnpm --filter rest-node-express-postgres db:migrate

# запустити один застосунок
pnpm --filter rest-node-express-mongo dev

# або групу / все одразу (через turbo)
pnpm dev:express        # також dev:node, dev:nest, dev (заготовки без src/ впадуть)
```

> На macOS Docker можна запускати через [colima](https://github.com/abiosoft/colima):
> `colima start --dns 1.1.1.1 --dns 8.8.8.8`

Імена пакетів для `--filter` — у таблиці [Пакети](#пакети): `rest-node-<framework>-<storage>` для всього на Node (`rest-node-vanilla-*` для чистого Node, `rest-node-express-*`, `rest-node-nest-*`, пізніше `rest-node-fastify-*`); інші рантайми матимуть `rest-deno-*` і `rest-bun-*`.

Порти та змінні оточення — у `.env.example` кожного застосунку (`PORT`, плюс `DB` для local, `MONGO_URL` для mongo, `DATABASE_URL` для postgres).

Для ручної перевірки API в готових застосунках є `api.http` (REST Client у VS Code / HTTP Client у JetBrains).

Перевірка типів і збірка (заготовки nest без `src/` поки що падають):

```bash
pnpm typecheck
pnpm build
```

### Домовленості

- Файли називаються `<entity>.<role>.ts`: `task.router.ts`, `task.repository.ts`, `mongoose-task.repository.ts`, `error-handler.middleware.ts`, `app.config.ts`, `task.model.ts`, `task.mapper.ts`, `json-body.helper.ts`, `http.error.ts`, `task.service.ts`. Виняток — `db/` (`mongoose.ts`, `drizzle.ts`).
- Папки ролей — у множині (`configs/`, `routes/`, `repositories/`, `models/`, `middlewares/`, `mappers/`, `helpers/`, `errors/`, `services/`); виняток — `db/`.
- Типи та схеми Task не дублюються в застосунках — лише імпорт із `@rest/contract`.
- У кожному застосунку є інтерфейс `TaskRepository`; роути (або `TaskService` у `express/postgres`) залежать від нього, а не від конкретного сховища.

### Заплановано

Рекомендований порядок: **fastify → deno → bun**. Поки в кожній папці лише `.gitkeep`. Коли створюється пакет, треба додати його glob у `pnpm-workspace.yaml`, скрипт `dev:<group>` у кореневий `package.json`, залежності в catalog, а для postgres — рядок `CREATE DATABASE rest_<group>;` у `docker/postgres/init.sql` (він виконується лише на порожньому volume, тож в наявному volume базу треба створити вручну).

#### Fastify — `fastify/*`, порти 3401–3403

Пакети `rest-node-fastify-{local,mongo,postgres}`. Лишається на Node і перевикористовує `@rest/contract` та репозиторії, тож стоїть між Express (тонкий шар над `node:http`) і Nest (повноцінний фреймворк). Пізніше Nest можна запустити поверх нього через `@nestjs/platform-fastify`.

Чого вчить:

- валідація й типізація через `schema` роуту та `@fastify/type-provider-zod` (без болю з `ParamsDictionary` з Express);
- плагіни з інкапсуляцією (`register`, `fastify-plugin`) і `decorate`;
- хуки життєвого циклу: `onRequest` / `preValidation` / `preHandler` / `onSend` / `onResponse` / `onClose`;
- вбудований логер pino, `app.inject()` для тестів, `app.close()` для graceful shutdown.

Поведінка за замовчуванням, що відрізняється від express/node:

- ліміт тіла 1MB; невідомий content type → 415; порожнє тіло з `Content-Type: application/json` → 400;
- формат помилки `{ statusCode, code, error, message }` — щоб повертати `{ message }` і ховати повідомлення 500, потрібен свій `setErrorHandler`;
- роутинг чутливий до регістру, а `/health/` → 404 без `ignoreTrailingSlash`;
- немає ETag; `@fastify/cors` за замовчуванням дозволяє лише `GET,HEAD,POST`.

#### Deno — `deno/*`, порти 3501–3503 · Bun — `bun/*`, порти 3601–3603

Пакети `rest-deno-{local,mongo,postgres}` і `rest-bun-{local,mongo,postgres}` (не `rest-node-*`: це не Node).

Чого вчать:

- веб-стандартний обробник `(req: Request) => Response` замість `IncomingMessage` / `ServerResponse`, без змінюваного `res`;
- ліміти тіла: у Deno `req.json()` ліміту не має (читати потік `req.body` і рахувати байти), у Bun є `maxRequestBodySize`;
- `URLPattern` для роутингу;
- завершення: `Deno.serve` + `server.shutdown()` + `Deno.addSignalListener`; у Bun — `server.stop()`;
- дозволи Deno (`--allow-net`, …); TypeScript запускається без tsx, але `deno run` не перевіряє типи (це робить `deno check`).

Як вони вписуються в pnpm: кожен — звичайний pnpm-пакет, скрипти якого в `package.json` викликають `deno` / `bun`. **Залежності ставить pnpm, deno і bun лише запускають код — ніколи не запускайте `bun install`** (він конфліктує з pnpm). Deno читає `node_modules` від pnpm, тож `@rest/contract`, mongoose і pg працюють без `deno.json`; для `deno check` потрібен `@types/node` у devDependencies. Для Bun потрібні `@types/bun` і `"types": ["bun"]`.

</details>
