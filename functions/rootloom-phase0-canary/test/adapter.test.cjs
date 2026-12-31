"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");
const fs = require("node:fs");
const path = require("node:path");

function createFakeCloud(options = {}) {
  let collections = {};
  const opts = { ...options };
  const stats = {
    startTransactionCount: 0,
    commitCount: 0,
    rollbackCount: 0,
    incCalls: 0,
    docGetCalls: 0,
    whereGetCalls: 0,
    missingDocGetCalls: 0,
    setDatas: [],
    updateDatas: [],
    namespaces: new Set(),
  };

  const clone = (value) => structuredClone(value);
  const restore = (snapshot) => {
    collections = clone(snapshot);
  };

  function sdkError(code, message = "injected sdk failure") {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  function assertNoId(data, label) {
    if (
      data &&
      typeof data === "object" &&
      Object.prototype.hasOwnProperty.call(data, "_id")
    ) {
      throw new Error(`_ID_IN_DATA:${label}`);
    }
  }

  function applyUpdate(existing, data) {
    assertNoId(data, "update");
    const next = clone(existing);
    for (const [key, value] of Object.entries(data)) {
      if (value && typeof value === "object" && "__fakeInc" in value) {
        next[key] =
          (typeof next[key] === "number" ? next[key] : 0) + value.__fakeInc;
      } else {
        next[key] = clone(value);
      }
    }
    return next;
  }

  function makeDocRef(coll, id, tx) {
    return {
      async get() {
        stats.docGetCalls += 1;
        if (tx) {
          if (tx.writeStarted) {
            throw new Error("READ_AFTER_WRITE");
          }
          const doc = collections[coll] && collections[coll][id];
          if (!doc) {
            stats.missingDocGetCalls += 1;
            throw sdkError("DATABASE_DOCUMENT_NOT_EXIST", "missing doc");
          }
          return { data: clone(doc), requestId: "fake-doc-get" };
        }
        const doc = collections[coll] && collections[coll][id];
        if (!doc) {
          stats.missingDocGetCalls += 1;
          throw sdkError("DATABASE_DOCUMENT_NOT_EXIST", "missing doc");
        }
        return { data: [clone(doc)], requestId: "fake-doc-get" };
      },
      async set(data) {
        assertNoId(data, "set");
        if (tx) {
          tx.writeStarted = true;
        }
        if (opts.softSetOnce) {
          opts.softSetOnce = false;
          return {
            code: "DATABASE_REQUEST_FAILED",
            message: "soft secret message namespace rl_phase0",
          };
        }
        stats.setDatas.push(clone(data));
        if (typeof data.namespace === "string") {
          stats.namespaces.add(data.namespace);
        }
        collections[coll] = collections[coll] || {};
        collections[coll][id] = { ...clone(data), _id: id };
        if (tx) {
          return {
            updated: 1,
            upserted: [{ _id: id }],
            requestId: "fake-tx-set",
          };
        }
        return { updated: 1, upsertedId: id, requestId: "fake-set" };
      },
      async update(data) {
        assertNoId(data, "update");
        if (tx) {
          tx.writeStarted = true;
        }
        stats.updateDatas.push(clone(data));
        const existing = collections[coll] && collections[coll][id];
        if (!existing) {
          throw new Error("UPDATE_MISSING_DOC");
        }
        collections[coll][id] = applyUpdate(existing, data);
        return { updated: 1, requestId: "fake-update" };
      },
      async remove() {
        let deleted = 0;
        if (collections[coll] && collections[coll][id]) {
          delete collections[coll][id];
          deleted = 1;
        }
        return { deleted, requestId: "fake-remove" };
      },
    };
  }

  const command = {
    inc(delta) {
      stats.incCalls += 1;
      return { __fakeInc: delta };
    },
  };

  function filterDocs(coll, filter) {
    return Object.values(collections[coll] || {}).filter((doc) =>
      Object.entries(filter).every(([key, value]) => doc[key] === value),
    );
  }

  const db = {
    command,
    collection(coll) {
      return {
        doc(id) {
          return makeDocRef(coll, id, null);
        },
        where(filter) {
          const getWithLimit = async (limit) => {
            stats.whereGetCalls += 1;
            if (opts.emptyWhereGetOnce) {
              opts.emptyWhereGetOnce = false;
              return {};
            }
            let docs = filterDocs(coll, filter);
            if (limit !== undefined) {
              docs = docs.slice(0, limit);
            }
            return {
              data: docs.map((doc) => clone(doc)),
              requestId: "fake-where-get",
            };
          };
          return {
            async count() {
              return { total: filterDocs(coll, filter).length };
            },
            async get() {
              return getWithLimit(undefined);
            },
            limit(limit) {
              return { get: () => getWithLimit(limit) };
            },
          };
        },
      };
    },
    async startTransaction() {
      stats.startTransactionCount += 1;
      const snapshot = clone(collections);
      const txId = `fake-tx-${stats.startTransactionCount}`;
      const tx = {
        commited: false,
        aborted: false,
        inited: true,
        writeStarted: false,
        getTransactionId() {
          return txId;
        },
        collection(coll) {
          return {
            doc(id) {
              return makeDocRef(coll, id, tx);
            },
          };
        },
        async commit() {
          if (opts.softCommitOnce) {
            opts.softCommitOnce = false;
            return {
              code: "DATABASE_TRANSACTION_CONFLICT",
              message: "soft commit secret",
            };
          }
          if (opts.failCommitOnce) {
            opts.failCommitOnce = false;
            throw sdkError("INJECTED_COMMIT_FAILURE");
          }
          tx.commited = true;
          stats.commitCount += 1;
          return { requestId: `commit-${txId}` };
        },
        async rollback() {
          if (opts.failRollbackOnce) {
            opts.failRollbackOnce = false;
            throw sdkError("INJECTED_ROLLBACK_FAILURE");
          }
          restore(snapshot);
          tx.aborted = true;
          stats.rollbackCount += 1;
          return { requestId: `rollback-${txId}` };
        },
      };
      return tx;
    },
    snapshot() {
      const counts = {};
      for (const [coll, docs] of Object.entries(collections)) {
        counts[coll] = Object.keys(docs).length;
      }
      return { counts, collections: clone(collections) };
    },
  };

  return { db, stats };
}

let currentDb;
const fakeSdk = {
  SYMBOL_CURRENT_ENV: Symbol("current-env"),
  init() {
    return { database: () => currentDb };
  },
};

const originalLoad = Module._load;
Module._load = function load(request, parent, isMain) {
  if (request === "@cloudbase/node-sdk") {
    return fakeSdk;
  }
  return originalLoad.call(this, request, parent, isMain);
};
const adapter = require("../index.js");
Module._load = originalLoad;

function hasNoLeakedInternals(result) {
  const serialized = JSON.stringify(result);
  return (
    !serialized.includes("__rootloom_phase0_canary__") &&
    !serialized.includes("rl_phase0") &&
    !serialized.includes("soft secret") &&
    !serialized.includes("injected sdk failure") &&
    !serialized.includes("stack")
  );
}

test("adapter runs synthetic commit, rollback, size probe, retry and cleanup in one invocation", async () => {
  const fake = createFakeCloud();
  currentDb = fake.db;

  const result = await adapter.main(
    {
      namespace: "real-tenant",
      actorId: "attacker",
      requestId: "caller-request",
      simulateFailure: "after-writes",
      action: "runTransaction",
    },
    {},
  );

  assert.equal(result.ok, true);
  assert.deepEqual(
    Object.entries(result.assertions)
      .filter(([, value]) => value !== true)
      .map(([name]) => name),
    [],
  );
  assert.equal(result.failure, null);
  assert.deepEqual(result.transactionSizeProbe, {
    collections: 4,
    docsPerCollection: 5,
    docsTotal: 20,
  });
  assert.equal(fake.stats.commitCount, 1, "single commit; retry is idempotent");
  assert.equal(
    fake.stats.startTransactionCount,
    3,
    "rollback probe, size probe, commit",
  );
  assert.equal(fake.stats.rollbackCount, 2, "rollback probe and size probe");
  assert.equal(
    fake.stats.missingDocGetCalls,
    0,
    "missing docs are read with where limit, never doc.get",
  );
  assert.ok(fake.stats.whereGetCalls > 0, "nontransactional reads use where");
  assert.ok(fake.stats.incCalls > 0, "db.command.inc used");
  assert.ok(fake.stats.namespaces.size >= 1);
  for (const namespace of fake.stats.namespaces) {
    assert.ok(namespace.startsWith("__rootloom_phase0_canary__"));
    assert.notEqual(namespace, "real-tenant");
  }
  assert.equal(hasNoLeakedInternals(result), true);
  const snapshot = fake.db.snapshot();
  assert.deepEqual(snapshot.counts, {
    rl_phase0_persons: 0,
    rl_phase0_families: 0,
    rl_phase0_revisions: 0,
    rl_phase0_requests: 0,
  });
});

test("adapter cleans fixture documents in finally after a commit failure", async () => {
  const fake = createFakeCloud({ failCommitOnce: true });
  currentDb = fake.db;

  const result = await adapter.main({}, {});

  assert.equal(result.ok, false);
  assert.equal(result.assertions.noUnexpectedError, false);
  assert.equal(result.assertions.cleanupCompleted, true);
  assert.deepEqual(result.failure, {
    step: "commit",
    code: "INJECTED_COMMIT_FAILURE",
  });
  assert.equal(hasNoLeakedInternals(result), true);
  const snapshot = fake.db.snapshot();
  assert.equal(
    Object.values(snapshot.collections).reduce(
      (sum, docs) => sum + Object.keys(docs).length,
      0,
    ),
    0,
  );
});

test("adapter treats soft SDK code and empty read result as failures without leaking messages", async () => {
  const soft = createFakeCloud({ softSetOnce: true });
  currentDb = soft.db;
  const softResult = await adapter.main({}, {});
  assert.equal(softResult.ok, false);
  assert.deepEqual(softResult.failure, {
    step: "provision",
    code: "DATABASE_REQUEST_FAILED",
  });
  assert.equal(softResult.assertions.cleanupCompleted, true);
  assert.equal(hasNoLeakedInternals(softResult), true);

  const empty = createFakeCloud({ emptyWhereGetOnce: true });
  currentDb = empty.db;
  const emptyResult = await adapter.main({}, {});
  assert.equal(emptyResult.ok, false);
  assert.deepEqual(emptyResult.failure, {
    step: "initialRead",
    code: "SDK_INVALID_READ_RESULT",
  });
  assert.equal(emptyResult.assertions.cleanupCompleted, true);
  assert.equal(hasNoLeakedInternals(emptyResult), true);
});

test("adapter checks soft commit result codes", async () => {
  const fake = createFakeCloud({ softCommitOnce: true });
  currentDb = fake.db;

  const result = await adapter.main({}, {});

  assert.equal(result.ok, false);
  assert.deepEqual(result.failure, {
    step: "commit",
    code: "DATABASE_TRANSACTION_CONFLICT",
  });
  assert.equal(result.assertions.commitSucceeded, false);
  assert.equal(result.assertions.cleanupCompleted, true);
  assert.equal(hasNoLeakedInternals(result), true);
});

test("adapter preserves callback error when rollback itself fails and reports unconfirmed rollback", async () => {
  const fake = createFakeCloud({ failRollbackOnce: true });
  currentDb = fake.db;

  const result = await adapter.main({}, {});

  assert.equal(result.ok, false);
  assert.equal(
    result.assertions.rollbackProbeTriggered,
    true,
    "original INTERNAL_ROLLBACK_PROBE error preserved",
  );
  assert.equal(result.assertions.rollbackEntitiesUnchanged, false);
  assert.equal(result.assertions.transactionSizeProbeRolledBack, false);
  assert.deepEqual(result.failure, {
    step: "rollbackVerify",
    code: "ROLLBACK_NOT_CONFIRMED",
  });
  assert.equal(result.assertions.cleanupCompleted, true);
  assert.equal(hasNoLeakedInternals(result), true);
});

test("package.json pins the server SDK and exposes a CommonJS SCF main", () => {
  const dir = path.resolve(__dirname, "..");
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  assert.equal(pkg.type, "commonjs");
  assert.equal(pkg.main, "index.js");
  assert.match(pkg.dependencies["@cloudbase/node-sdk"], /^\d+\.\d+\.\d+$/);
  assert.equal(typeof adapter.main, "function");
});
