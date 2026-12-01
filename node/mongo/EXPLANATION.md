# rest-node-vanilla-mongo

The Task CRUD API (`{ id, title, isCompleted }`) built on plain `node:http` and stored in MongoDB through Mongoose. It is one of nine implementations in this study repo (node, express and nest, each backed by a local JSON file, mongo or postgres). The package combines two existing pieces: the framework-free HTTP layer of `node/local` (routing, body parsing, CORS, logging, error handling, graceful shutdown) and the Mongoose data layer of `express/mongo` (connection, model, mapper, repository). Because the data layer matches `express/mongo`, a comparison of the two packages shows only what Express does on the HTTP side. Compared with `node/local`, it shows what a real database adds: a connection that must exist before the port opens, a health check that reports the database state, an id format owned by the database, and a shutdown that must release the driver's sockets.

Runtime dependencies are only `@rest/contract` (shared zod schemas and DTOs) and `mongoose` (9.11). `zod` is not a direct dependency: the code only calls `CreateTaskSchema.safeParse` and `UpdateTaskSchema.safeParse`, which come from `@rest/contract`.

## Quick start

```sh
pnpm db:up                                        # docker compose up -d: mongo:8 on 27017, root/root
cp node/mongo/.env.example node/mongo/.env        # --env-file fails if .env is missing

pnpm --filter rest-node-vanilla-mongo dev                 # tsx watch --env-file=.env src/index.ts
pnpm --filter rest-node-vanilla-mongo typecheck           # tsc --noEmit
pnpm --filter rest-node-vanilla-mongo build               # tsc -> dist/
pnpm --filter rest-node-vanilla-mongo start               # node --env-file=.env dist/index.js

pnpm dev:node                                     # all node/* packages via turbo
```

Requirements: Node 22+ (developed on 22.19), pnpm workspaces and a running MongoDB (the `mongo` service in the root `docker-compose.yml`). The package is ESM (`"type": "module"`) and uses a single `tsconfig.json` (extends `../../tsconfig.base.json`, `rootDir: ./src`, `outDir: ./dist`), the same setup as `node/local`.

| Variable    | Default                                                            | Meaning                                                              |
| ----------- | ------------------------------------------------------------------ | -------------------------------------------------------------------- |
| `PORT`      | `3102`                                                             | Listen port, parsed with `parseInt` and not otherwise validated.     |
| `MONGO_URL` | `mongodb://root:root@localhost:27017/rest_node?authSource=admin`   | Connection string passed to `mongoose.connect`.                      |

- `rest_node` is the database of this package. `express/mongo` uses `rest_express`, so the two never share data.
- `authSource=admin` is required: the `root` user is created in the `admin` database by `MONGO_INITDB_ROOT_*`. Without it the server answers `Authentication failed`.
- The database and the `tasks` collection do not need to be created. MongoDB creates both on the first insert.

## API

All bodies are JSON. Errors always have the shape `{ "message": string }`. Task ids are 24-character hex strings (the hex form of a MongoDB `ObjectId`).

| Method    | Path         | Success                                     | Errors                                                       |
| --------- | ------------ | ------------------------------------------- | ------------------------------------------------------------ |
| `GET`     | `/health`    | 200 `{ status: "ok", db: "up" \| "down" }`  | none (200 even when the database is down)                    |
| `GET`     | `/tasks`     | 200 `{ tasks }`, newest first               | 500 (database unavailable)                                   |
| `GET`     | `/tasks/:id` | 200 `{ task }`                              | 400 (bad percent-encoding), 404 (unknown or malformed id)    |
| `POST`    | `/tasks`     | 201 `{ task }`                              | 400 (invalid JSON or validation), 413, 415                   |
| `PATCH`   | `/tasks/:id` | 200 `{ task }` (the updated document)       | 400, 404, 413, 415                                           |
| `DELETE`  | `/tasks/:id` | 204, no body                                | 400 (bad percent-encoding), 404                              |
| `OPTIONS` | any path     | 204 (CORS preflight)                        | none                                                         |
| any other | any path     | none                                        | 404 `{ message: "Not Found" }` (there is no 405)             |

Any unexpected exception, including every driver error, becomes 500 `{ "message": "Something went wrong!" }`, and the error is printed to stderr.

## Project structure

```text
node/mongo/
├── .env.example                      PORT=3102, MONGO_URL
├── api.http                          REST Client: create -> get -> patch -> delete, chained by name
├── package.json                      rest-node-vanilla-mongo; dev/build/start/typecheck
├── tsconfig.json                     extends ../../tsconfig.base.json, src -> dist
└── src/
    ├── index.ts                      connect -> listen, startup error, graceful shutdown + disconnect
    ├── app.ts                        handler chain + top-level try/catch (as in node/local)
    ├── configs/app.config.ts         PORT and MONGO_URL from process.env
    ├── db/mongoose.ts                connectToDatabase, isDatabaseConnected, disconnectFromDatabase
    ├── models/task.model.ts          Schema + model('Task') -> collection "tasks"
    ├── mappers/task.mapper.ts        toTaskDto: _id -> id, timestamps dropped
    ├── errors/http.error.ts          HttpError(status, message)                     (node/local)
    ├── helpers/
    │   ├── router.helper.ts          Handler/Route types, matchPath, createRouter    (node/local)
    │   ├── json-body.helper.ts       readJson                                        (node/local)
    │   └── send.helper.ts            sendJson                                        (node/local)
    ├── middlewares/
    │   ├── cors.middleware.ts                                                        (node/local)
    │   ├── logger.middleware.ts                                                      (node/local)
    │   └── error-handler.middleware.ts                                               (node/local)
    ├── repositories/
    │   ├── task.repository.ts        TaskRepository interface                        (node/local)
    │   └── mongoose-task.repository.ts  Mongoose implementation (same as express/mongo)
    └── routes/
        ├── task.router.ts            /tasks CRUD + zod validation                    (node/local)
        └── health.router.ts          GET /health with the db field
```

Files marked `(node/local)` match `node/local` apart from comments and formatting (for example, `router.helper.ts` moves the URL base into a `URL_BASE` constant). The data-layer files (`db/`, `models/`, `mappers/`, `repositories/mongoose-task.repository.ts`) match `express/mongo`, plus `disconnectFromDatabase`, which `express/mongo` does not have because it has no shutdown.

## Request lifecycle

```mermaid
flowchart TD
    req([request]) --> chain["app (RequestListener)<br/>cors -> logger -> taskRouter -> healthRouter -> notFound<br/>(same chain as node/local)"]
    chain -- "GET /health" --> health["sendJson 200 { status: 'ok', db }<br/>db = readyState === 1 ? 'up' : 'down'"]
    chain -- "/tasks routes" --> handler["handler: readJson (POST/PATCH) -> zod -> repository"]
    handler -- "GET /tasks, POST /tasks" --> query
    handler -- "routes with :id" --> guard{"isObjectIdOrHexString(id)?"}
    guard -- no --> notfound["return undefined / false<br/>router sends 404 Task id not found"]
    guard -- yes --> query["TaskModel query + .lean()<br/>Mongoose casts id to ObjectId, wraps update in $set"]
    query --> mongo[("MongoDB<br/>rest_node.tasks")]
    mongo --> mapper["toTaskDto<br/>_id -> id, createdAt/updatedAt dropped"]
    mapper --> send["sendJson 200 / 201 / 204<br/>or 404 when nothing matched"]
    query -. "driver error: server selection,<br/>buffer timeout" .-> catch["catch in app -> errorHandler -> 500"]
```

## How it works

### HTTP layer

The server, handler chain, router, body parsing, validation, responses, `HttpError`, CORS and logger are the same code as in `node/local` and are documented in [`../local/EXPLANATION.md`](../local/EXPLANATION.md#how-it-works). Only two things in the HTTP layer change:

```ts
const taskRepository = new MongooseTaskRepository();

const handlers = [cors, logger, createTaskRouter(taskRepository), createHealthRouter(isDatabaseConnected), notFound];
```

- `createTaskRouter` receives a `MongooseTaskRepository` instead of a `FileTaskRepository`. `task.router.ts` is unchanged: it depends only on the `TaskRepository` interface, so messages (`Task ${id} not found`, zod messages), status codes and response shapes (`{ task }`, `{ tasks }`, `{ message }`) stay identical.
- `createHealthRouter` receives the database check as a function, so the router does not import Mongoose.

Creating the repository at module load, before the database is connected, is safe: `model('Task', taskSchema)` only registers the schema and does not talk to the server.

### Configuration

```ts
const MONGO_URL_DEFAULT = 'mongodb://root:root@localhost:27017/rest_node?authSource=admin';

const port = parseInt(process.env.PORT ?? '3102');
const mongoUrl = process.env.MONGO_URL ?? MONGO_URL_DEFAULT;

export const config = { port, mongoUrl };
```

`.env` is loaded by `node --env-file=.env` (in `dev` and `start`). A variable that is already set in the environment takes precedence over the file, so `PORT=3192 pnpm --filter rest-node-vanilla-mongo dev` runs a second copy on another port.

### Connection: connect, then listen

`db/mongoose.ts`:

```ts
export const connectToDatabase = async () => {
  try {
    await mongoose.connect(config.mongoUrl, {
      serverSelectionTimeoutMS: 5000,
    });
    console.log('Connected to database');
  } catch (error) {
    console.error('Failed to connect to database', error);
    process.exit(1);
  }
};

export const isDatabaseConnected = () => mongoose.connection.readyState === 1;

export const disconnectFromDatabase = async () => mongoose.disconnect();
```

`index.ts`:

```ts
const startServer = async () => {
  await connectToDatabase();

  server.listen(config.port, () => console.log(`Server is running on port: ${config.port}`));

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
};

void startServer();
```

- **`serverSelectionTimeoutMS: 5000`.** The driver default is 30 s. With a stopped database, `connect()` rejects after about 5 s instead of half a minute.
- **The first connection is not retried.** If the initial `mongoose.connect` fails, the promise rejects and Mongoose does not reconnect on its own. Without a database the server is useless, so the process logs the error and exits with code 1 before the port is opened.
- **Connect before listen.** Mongoose buffers model operations while it is not connected (`bufferCommands`, on by default) and fails them after `bufferTimeoutMS` (10 s by default). If the port opened first, an early request would hang for up to 10 s and then get a 500. Opening the port only after `connect` resolves means every accepted request has a database behind it.
- **Signals are registered after `listen`.** A Ctrl+C during the connection attempt still uses Node's default handler and kills the process immediately, which is fine because nothing needs closing yet.
- `createServer(app)` and `server.on('error', ...)` stay at module level, as in `node/local`. `EADDRINUSE` is still reported as `Failed to start server: ...` followed by exit code 1.

### Health check

```ts
export const createHealthRouter = (isDatabaseConnected: () => boolean) =>
  createRouter([
    {
      method: 'GET',
      path: '/health',
      handler: (_req, res) => sendJson(res, 200, { status: 'ok', db: isDatabaseConnected() ? 'up' : 'down' }),
    },
  ]);
```

`isDatabaseConnected` is synchronous: it reads `mongoose.connection.readyState` (`0` disconnected, `1` connected, `2` connecting, `3` disconnecting; typed as `mongoose.ConnectionStates`). The driver tracks the connection state in the background through its heartbeat, so the health check costs no round trip to the database. The status stays 200 even when `db` is `"down"`, the same as `express/mongo`. A Kubernetes-style readiness probe would usually return 503 instead.

### Model

```ts
const taskSchema = new Schema(
  {
    title: { type: String, required: true, trim: true },
    isCompleted: { type: Boolean, required: true, default: false },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export type TaskDocument = InferSchemaType<typeof taskSchema>;
export const TaskModel = model('Task', taskSchema);
```

- `model('Task', ...)` maps to the collection `tasks`: Mongoose lower-cases and pluralizes the model name.
- `timestamps: true` adds `createdAt` and `updatedAt` and keeps `updatedAt` current on updates. Neither is returned by the API, but `createdAt` drives the sort order.
- `versionKey: false` removes the `__v` field. A stored document has exactly `_id`, `title`, `isCompleted`, `createdAt` and `updatedAt`.
- `required`, `trim` and `default` duplicate the zod contract. Zod is the main validation; the schema is a second line of defence at the storage level.
- `InferSchemaType` derives the TypeScript type from the schema, so there is no hand-written interface.

### Mapper

```ts
type TaskWithId = TaskDocument & { _id: Types.ObjectId };

export const toTaskDto = (task: TaskWithId): TaskDto => ({
  id: task._id.toHexString(),
  title: task.title,
  isCompleted: task.isCompleted,
});
```

`toTaskDto` is the only place where the MongoDB shape (`_id`, timestamps) becomes the contract shape (`{ id, title, isCompleted }`):

- The repository reads with `.lean()`, and lean results are plain objects without virtuals, getters or methods. They have no `id` virtual, only `_id: ObjectId`.
- `ObjectId` is an object. `JSON.stringify` would turn it into a string anyway, but only an explicit `toHexString()` matches the `TaskDto.id: string` type honestly.
- Listing fields explicitly keeps `createdAt` and `updatedAt` out of responses.
- The mapper accepts both a lean object (from `findById().lean()`) and a full document (from `TaskModel.create`), since both have `_id`, `title` and `isCompleted`.

### Repository

`MongooseTaskRepository` implements the same `TaskRepository` interface as `FileTaskRepository` in `node/local`, and its logic matches `express/mongo` (here `findAll` and `create` are written as one-line expressions):

```ts
async findById(id: string) {
  if (!isObjectIdOrHexString(id)) return undefined;

  const task = await TaskModel.findById(id).lean();

  return task ? toTaskDto(task) : undefined;
}

async update(id: string, data: UpdateTaskDto) {
  if (!isObjectIdOrHexString(id)) return undefined;

  const task = await TaskModel.findByIdAndUpdate(id, data, { returnDocument: 'after' }).lean();

  return task ? toTaskDto(task) : undefined;
}

async delete(id: string) {
  if (!isObjectIdOrHexString(id)) return false;

  const { deletedCount } = await TaskModel.deleteOne({ _id: id });

  return Boolean(deletedCount);
}
```

- **A malformed id is "not found".** `findById('1')` would throw a `CastError` because `'1'` cannot be cast to an `ObjectId`, and the client would get a 500. The guard returns `undefined` (or `false` for `delete`) before any query, so `GET /tasks/1` answers `404 { message: "Task 1 not found" }`, the same as `express/mongo`. A well-formed id that does not exist (`000000000000000000000000`) reaches the database and also ends in 404.
- **`isObjectIdOrHexString`, not `isValidObjectId`.** `isObjectIdOrHexString` accepts only an `ObjectId` instance or a 24-character hex string, which is exactly the format the API returns as `id`. `isValidObjectId` is documented as accepting anything Mongoose can cast to an `ObjectId` (documents, 12-byte values and, in older versions, any 12-character string or number). With the installed version, `isValidObjectId('0123456789ab')` is `false`, but a 12-byte `Buffer` still passes. The strict check does not depend on these casting rules.
- **`.lean()`** skips hydration (change tracking, getters, `save()`), which a read-only API does not need. The `_id` type stays `Types.ObjectId`, so the mapper is type-checked.
- **`findByIdAndUpdate(id, data, { returnDocument: 'after' })`.** By default the method returns the document as it was before the update, so PATCH would echo stale data. `{ new: true }` and `returnOriginal: false` are marked `@deprecated` in the Mongoose 9 typings, which point to `returnDocument: 'after'` (the name the native driver uses).
- **No `$set` needed.** `data` is `{ isCompleted: true }`. Mongoose wraps top-level fields in `$set` and casts their types. Update validators are off by default (`runValidators: false`), so schema `required` is not re-checked on update. `UpdateTaskSchema` has already rejected bad input, including an empty body (400 `at least one field is required`).
- **`deleteOne({ _id: id })`.** Mongoose casts the string to an `ObjectId`. `deletedCount` is 0 or 1, hence `Boolean(...)`.
- **Order.** `find().sort({ createdAt: -1 })` returns the newest tasks first. `node/local` returns them in insertion order.
- **No write queue.** `node/local` serializes mutations (`#mutate`/`#queue`) because it rewrites the whole file on every change. Each MongoDB operation here is atomic at the document level inside the server, so concurrent requests cannot overwrite each other.

### Errors from Mongoose

`error-handler.middleware.ts` is the `node/local` version: anything that is not an `HttpError` becomes `500 Something went wrong!` and is printed to stderr. `express/mongo` behaves the same way (`err.status ?? 500`), and neither package maps Mongoose errors:

| Error                               | When it happens                                             | Reachable here?                                         |
| ----------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------- |
| `mongoose.Error.CastError`          | a value cannot be cast to the schema type (`findById('1')`) | no: `isObjectIdOrHexString` guard in the repository     |
| `mongoose.Error.ValidationError`    | `create` breaks the schema (`required`, empty `title`)      | no: zod rejects first, update validators are off         |
| `MongooseServerSelectionError` etc. | the database is unreachable                                 | yes: 500, which is the correct answer                   |

Errors are translated in the repository (guard returns `undefined`, router sends 404) rather than in the error handler, so the HTTP layer stays unaware of Mongoose. A `CastError` message (`Cast to ObjectId failed for value "1" (type string) at path "_id" for model "Task"`) would leak internals if it were forwarded as a 4xx message.

### Graceful shutdown

```ts
const shutdown = (signal: NodeJS.Signals) => {
  console.log(`${signal} received, closing server`);

  server.close(async (err) => {
    if (err) {
      console.error(err);
      process.exitCode = 1;
    }

    await disconnectFromDatabase();
  });

  server.closeIdleConnections();

  setTimeout(() => server.closeAllConnections(), 10_000).unref();
};
```

This is the `node/local` shutdown (`server.close`, `closeIdleConnections`, a 10 s `closeAllConnections` fallback, `process.once`) with one addition: `disconnectFromDatabase()` runs in the `server.close` callback.

- **Why disconnect is required.** In `node/local`, `server.close` is enough: once the last HTTP connection ends, the event loop is empty and the process exits. Here the MongoDB driver keeps a connection pool and heartbeat timers alive. A standalone check with the installed Mongoose confirmed it: after `mongoose.connect` and no `disconnect`, the process was still alive 15 s later. Because `process.once('SIGINT')` replaces the default "kill" behaviour, a missing disconnect would leave the process hanging after the first Ctrl+C until a second one.
- **Why inside the `server.close` callback.** The callback runs after every HTTP connection has ended, so in-flight requests have already received their responses. Disconnecting earlier would make them fail with 500.
- **Why after the `if (err)` block, not inside it.** The database is closed in both cases. `if (err)` only logs and sets the exit code.
- `mongoose.disconnect()` closes every Mongoose connection and returns a promise (no callbacks in Mongoose 9). `mongoose.connection.close()` is the single-connection equivalent.
- `disconnectFromDatabase` does not log and has no `try/catch`. A successful shutdown prints only `SIGINT received, closing server` (or `SIGTERM ...`). If `disconnect()` ever rejected, the rejection from the async `server.close` callback would be unhandled, and Node's default `--unhandled-rejections=throw` would end the process with a non-zero code.
- Observed: with the database up and no open client connections, the process exited about 0.03 s after SIGINT.

## Database lifecycle

| Scenario                                  | What happens                                                                                                                                         |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| MongoDB not running at startup            | `connect()` rejects after `serverSelectionTimeoutMS` with `MongooseServerSelectionError: connect ECONNREFUSED ...`, then exit 1. The port never opens. Observed: about 5.3 s. |
| Wrong password or missing `authSource`    | Fast rejection with `MongoServerError: Authentication failed.` (`codeName: 'AuthenticationFailed'`), then exit 1. Observed: about 0.3 s.            |
| MongoDB goes down while the app runs      | Once the driver notices (heartbeat), `readyState` leaves `1` and `/health` reports `db: "down"`. `/tasks` requests wait for server selection (5 s) or the Mongoose command buffer (10 s) and then fail with 500. |
| MongoDB comes back                        | After a successful initial connection the driver reconnects on its own. `/health` returns `db: "up"` and requests work again without a restart.      |
| SIGINT / SIGTERM                          | `server.close` waits for in-flight requests, then `mongoose.disconnect()`, then the process exits by itself (the 10 s timer is `unref`ed).           |

The first two rows were observed by starting the package with a `MONGO_URL` pointing to a closed port and with a wrong password. The runtime rows describe driver and Mongoose behaviour and were not reproduced here, because that requires stopping the database container. Under `tsx watch`, an `exit(1)` ends only the child process: the watcher stays alive and restarts the app on the next file change. Under `pnpm start`, the process ends with code 1.

## Differences from node/local

| Aspect               | node/local                                       | node/mongo                                                            |
| -------------------- | ------------------------------------------------ | --------------------------------------------------------------------- |
| Storage              | `FileTaskRepository`, `db.json`                  | `MongooseTaskRepository`, collection `rest_node.tasks`                |
| Config               | `PORT=3101`, `DB`                                | `PORT=3102`, `MONGO_URL`                                              |
| id                   | `randomUUID()` (UUID v4), generated in code      | `ObjectId` generated by the driver, returned as 24 hex via the mapper |
| Malformed id         | not found, 404                                   | `isObjectIdOrHexString` guard, 404 (a `CastError` and 500 without it) |
| Concurrency          | `#mutate` write queue + atomic `rename`          | not needed: document-level atomicity in MongoDB                       |
| `GET /tasks` order   | insertion order                                  | `createdAt` descending (newest first)                                 |
| Startup              | `listen` immediately                             | `await connectToDatabase()`, then `listen`; no database, exit 1       |
| `/health`            | `{ status }`                                     | `{ status, db: 'up' \| 'down' }` from `readyState`                    |
| Shutdown             | `server.close` is enough                         | `server.close`, then `mongoose.disconnect()` (otherwise no exit)      |
| New folders          | none                                             | `db/`, `models/`, `mappers/`                                          |
| Dependencies         | `@rest/contract`, `zod`                          | `@rest/contract`, `mongoose`                                          |
| Unchanged            | `errors/`, `helpers/`, `middlewares/`, `task.router.ts`, `task.repository.ts`, the chain in `app.ts` | same                                   |

## Express → Node mapping

Only the rows that differ from the `express/local` → `node/local` mapping are listed. The HTTP-layer rows (`app.use`, `Router`, `express.json()`, `res.json`, `cors()`, `morgan('tiny')`, error middleware) are in [`../local/EXPLANATION.md`](../local/EXPLANATION.md#express--node-mapping).

| Express (express/mongo)                                              | Here                                                                         |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `app.listen(port, (err) => ...)` inside `startServer`, after connect | module-level `createServer(app)` + `'error'` event; `server.listen` after `await connectToDatabase()` (`index.ts`) |
| `app.use(createHealthRouter(() => isDatabaseConnected()))`, `Router().get('/health')` | `createHealthRouter(isDatabaseConnected)` built on `createRouter` (`health.router.ts`) |
| `app.use('/tasks', createTaskRouter(new MongooseTaskRepository()))`  | `createTaskRouter(taskRepository)` in the `handlers` array, full paths (`app.ts`) |
| `req.params.id` passed to the repository                             | positional `id` argument, already percent-decoded by `createRouter`          |
| `res.status(204).end()`                                              | `sendJson(res, 204)`                                                         |
| no shutdown (default SIGINT kills the process)                       | `shutdown` on SIGINT/SIGTERM + `disconnectFromDatabase()` (`index.ts`, `db/mongoose.ts`) |
| `db/mongoose.ts`, `models/`, `mappers/`, `mongoose-task.repository.ts` | same code; `findAll`/`create` written as one-liners                        |

## What Express does that this package does not

Everything in [the node/local list](../local/EXPLANATION.md#what-express-does-that-this-package-does-not) applies unchanged: no ETag/304, no `HEAD`, no `X-Powered-By`, no query parser, no req/res prototype extensions, no `trust proxy`, no mounting, no path-to-regexp features, a reduced body parser, and fixed morgan/cors options. The data layer adds nothing to this list, because it is the same Mongoose code in both packages. In the other direction, this package does something `express/mongo` does not: it shuts down gracefully and closes the Mongoose connection.

## Behavioral differences from express/mongo

Checked with curl against both servers running side by side on the same MongoDB (separate databases).

| Request                                                | express/mongo                                     | node/mongo                                    |
| ------------------------------------------------------ | ------------------------------------------------- | --------------------------------------------- |
| `POST /tasks`, `Content-Type: text/plain`, JSON body   | 400 `body must be a JSON object` (body skipped)   | 415 `Content-Type must be application/json`   |
| `POST /tasks`, body `"str"`                            | 400 JSON parse error (strict mode)                | 400 `body must be a JSON object`              |
| `GET /TASKS`                                           | 200 (case-insensitive)                            | 404                                           |
| `HEAD /tasks`                                          | 200                                               | 404                                           |
| 404 message for an unknown path                        | `Not found`                                       | `Not Found`                                   |
| `X-Powered-By`, `ETag`                                 | yes                                               | no                                            |
| default `PORT` / database                              | 3202 / `rest_express`                             | 3102 / `rest_node`                            |
| SIGINT                                                 | immediate default exit, no log, connection not closed | `SIGINT received, closing server`, `server.close`, `mongoose.disconnect()` |

These behave the same in both: `GET /health` (`{"status":"ok","db":"up"}`), `GET /tasks/1` (404 `Task 1 not found`), `PATCH` with `{}` (400 `at least one field is required`), validation messages, the 500 message, startup failure handling (log + exit 1), and the response shapes. The remaining HTTP-layer differences (charset handling, `/tasks//<id>`, broken JSON sent to an unknown route) are the same as between `express/local` and `node/local`; see [that table](../local/EXPLANATION.md#behavioral-differences-from-expresslocal).

## What Mongoose hides vs the raw driver

The alternative is the official `mongodb` package (`MongoClient`) without an ODM. This package does not use it, but the comparison shows what Mongoose does:

| Mongoose                                                         | Raw `mongodb` driver                                                                                      |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Schema with `required`, `trim`, `default` and types              | no schema; only zod, or a `$jsonSchema` validator on the collection inside MongoDB                         |
| Casts the string `id` to `ObjectId` in `findById`/`deleteOne`    | `new ObjectId(id)` by hand; it throws `BSONError` on a malformed string, so the same guard is needed       |
| `CastError` / `ValidationError` with field details               | raw `MongoServerError` (for example code 121 for a `$jsonSchema` violation)                               |
| Wraps update fields in `$set`                                    | `updateOne({ _id }, { $set: data })`; an update without operators fails ("Update document requires atomic operators") |
| `timestamps`                                                     | set `createdAt`/`updatedAt` by hand in `insertOne` and `$set`                                             |
| Buffers commands until connected                                 | no buffering; connect-before-listen is still needed                                                       |
| `model('Task')` maps to the `tasks` collection                   | `client.db('rest_node').collection('tasks')` explicitly                                                   |
| Documents with an `id` virtual and `toJSON`                      | plain objects with `_id`; a `_id -> id` mapper is still needed (as with `.lean()` here)                   |
| `mongoose.disconnect()`                                          | `client.close()`; without it the process does not exit either                                             |

With `.lean()` and an explicit mapper, the repository is already close to driver style. Replacing Mongoose would touch only `db/`, `models/` and `mongoose-task.repository.ts`; the `TaskRepository` interface and the whole HTTP layer would stay as they are.

## Testing

`api.http` (VS Code REST Client) holds four chained requests. The first is named with `# @name createTask`, and the others take the id from its response through `@taskId = {{createTask.response.body.task.id}}`:

1. `POST /tasks` with `{ "title": "First task" }`: 201.
2. `GET /tasks/{{taskId}}`: 200.
3. `PATCH /tasks/{{taskId}}` with `{ "isCompleted": true }`: 200.
4. `DELETE /tasks/{{taskId}}`: 204, and 404 when sent a second time.

`{{taskId}}` resolves only after the create request has run. The named-request syntax belongs to REST Client; the JetBrains HTTP Client needs a response handler script instead.

```sh
B=http://localhost:3102
curl -i $B/health                                                                    # 200 {"status":"ok","db":"up"}
curl -i -X POST $B/tasks -H 'Content-Type: application/json' -d '{"title":"  Buy milk  "}'
# 201 {"task":{"id":"<24 hex>","title":"Buy milk","isCompleted":false}}   trimmed, default isCompleted
curl -i -X PATCH $B/tasks/<id> -H 'Content-Type: application/json' -d '{"isCompleted":true}'   # 200, new value
curl -i -X DELETE $B/tasks/<id>                                                      # 204, then 404
curl -i $B/tasks/1                                                                   # 404 Task 1 not found (guard)
curl -i $B/tasks/0123456789ab                                                        # 404 (12 characters, guard)
curl -i $B/tasks/000000000000000000000000                                            # 404 (valid ObjectId, no such task)
curl -i -X POST $B/tasks -H 'Content-Type: text/plain' -d '{"title":"x"}'            # 415
```

The remaining HTTP-layer cases (413, percent-encoding, CORS preflight) are listed in [the node/local testing section](../local/EXPLANATION.md#testing) and behave the same on port 3102.

Inspecting the stored data (read-only):

```sh
docker compose exec mongo mongosh -u root -p root --quiet \
  --eval 'db.getSiblingDB("rest_node").tasks.find().toArray()'
# _id: ObjectId(...), title, isCompleted, createdAt, updatedAt; no __v
```

Compared with the API response, `_id` has become `id` and the timestamps are hidden: that is the mapper's work.
