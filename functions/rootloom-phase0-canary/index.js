"use strict";

const { createHash, randomUUID } = require("node:crypto");
const cloudbase = require("@cloudbase/node-sdk");

const CANARY_PREFIX = "__rootloom_phase0_canary__";
const COLLECTIONS = Object.freeze({
  persons: "rl_phase0_persons",
  families: "rl_phase0_families",
  revisions: "rl_phase0_revisions",
  requests: "rl_phase0_requests",
});
const ENTITY_COLLECTION = Object.freeze({
  personA: COLLECTIONS.persons,
  personB: COLLECTIONS.persons,
  familyA: COLLECTIONS.families,
  familyB: COLLECTIONS.families,
});
const ENTITY_KEYS = Object.freeze(Object.keys(ENTITY_COLLECTION));
const SERVER_TIME = "2027-01-01T00:00:00.000Z";
const SIZE_PROBE_DOCS_PER_COLLECTION = 5;

class CanaryError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`);
    this.name = "CanaryError";
    this.code = code;
  }
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function payloadHash(request) {
  const payload = {
    namespace: request.namespace,
    actorId: request.actorId,
    ids: request.ids,
    baseVersions: request.baseVersions,
    updates: request.updates,
  };
  return createHash("sha256").update(stableStringify(payload)).digest("hex");
}

function stripId(doc) {
  const { _id, ...clean } = doc;
  return clean;
}

function safeSdkCode(code) {
  if (typeof code === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(code)) {
    return code;
  }
  return "SDK_ERROR";
}

function failureCodeFrom(error) {
  if (error instanceof CanaryError) {
    return safeSdkCode(error.code);
  }
  if (error && typeof error === "object" && error.code) {
    return safeSdkCode(error.code);
  }
  return "UNEXPECTED_ERROR";
}

function assertNoSdkError(res) {
  if (res && typeof res === "object" && typeof res.code === "string" && res.code) {
    throw new CanaryError(safeSdkCode(res.code), "sdk returned soft error");
  }
}

function assertWriteResult(res, fallbackCode) {
  assertNoSdkError(res);
  if (!res || typeof res !== "object" || Array.isArray(res)) {
    throw new CanaryError(fallbackCode, "sdk returned empty write result");
  }
  const hasCount = ["updated", "deleted", "inserted"].some(
    (key) => typeof res[key] === "number",
  );
  const hasUpsert =
    res.upsertedId !== undefined ||
    (Array.isArray(res.upserted) && res.upserted.length > 0) ||
    (Array.isArray(res.ids) && res.ids.length > 0);
  if (!hasCount && !hasUpsert) {
    throw new CanaryError(fallbackCode, "sdk write result missing fields");
  }
}

function readList(res) {
  assertNoSdkError(res);
  if (!res || typeof res !== "object" || !Array.isArray(res.data)) {
    throw new CanaryError("SDK_INVALID_READ_RESULT", "sdk read result invalid");
  }
  return res.data;
}

function readTxDoc(res) {
  assertNoSdkError(res);
  if (!res || typeof res !== "object" || !("data" in res)) {
    throw new CanaryError("SDK_INVALID_READ_RESULT", "sdk transaction read invalid");
  }
  const data = res.data;
  if (Array.isArray(data)) {
    return data[0] || null;
  }
  return data || null;
}

async function readDoc(db, collection, id, namespace) {
  // Compound filter keeps this on the list query path; missing documents are [].
  const res = await db
    .collection(collection)
    .where({ _id: id, namespace })
    .limit(1)
    .get();
  const docs = readList(res);
  if (docs.length > 1) {
    throw new CanaryError("SDK_INVALID_READ_RESULT", "sdk read returned too many docs");
  }
  return docs[0] || null;
}

async function countNamespace(db, collection, namespace) {
  const res = await db.collection(collection).where({ namespace }).count();
  assertNoSdkError(res);
  if (res && typeof res.total === "number") {
    return res.total;
  }
  if (res && res.data && typeof res.data.total === "number") {
    return res.data.total;
  }
  throw new CanaryError("SDK_INVALID_COUNT_RESULT", "sdk count result invalid");
}

function makeFixture(namespace) {
  const ids = {
    personA: `${namespace}-person-a`,
    personB: `${namespace}-person-b`,
    familyA: `${namespace}-family-a`,
    familyB: `${namespace}-family-b`,
  };
  return {
    ids,
    docs: {
      [COLLECTIONS.persons]: {
        [ids.personA]: {
          id: ids.personA,
          namespace,
          name: "[fixture] Person A",
          notes: "fixture initial person A",
          version: 1,
          updatedAt: SERVER_TIME,
          deletedAt: null,
        },
        [ids.personB]: {
          id: ids.personB,
          namespace,
          name: "[fixture] Person B",
          notes: "fixture initial person B",
          version: 1,
          updatedAt: SERVER_TIME,
          deletedAt: null,
        },
      },
      [COLLECTIONS.families]: {
        [ids.familyA]: {
          id: ids.familyA,
          namespace,
          partner1Id: ids.personA,
          partner2Id: ids.personB,
          unionType: "marriage",
          notes: "fixture initial family A",
          version: 1,
          updatedAt: SERVER_TIME,
          deletedAt: null,
        },
        [ids.familyB]: {
          id: ids.familyB,
          namespace,
          partner1Id: ids.personA,
          partner2Id: null,
          unionType: "partnership",
          notes: "fixture initial family B",
          version: 1,
          updatedAt: SERVER_TIME,
          deletedAt: null,
        },
      },
    },
  };
}

function makeRequest(namespace, fixture) {
  return {
    namespace,
    requestId: `${namespace}-req-${randomUUID()}`,
    actorId: `${namespace}-actor-1`,
    ids: { ...fixture.ids },
    baseVersions: {
      personA: 1,
      personB: 1,
      familyA: 1,
      familyB: 1,
    },
    updates: {
      personA: { notes: "[fixture] Person A updated" },
      personB: { notes: "[fixture] Person B updated" },
      familyA: { notes: "[fixture] Family A updated" },
      familyB: { notes: "[fixture] Family B updated" },
    },
  };
}

function assertTransactionApi(db) {
  if (typeof db.startTransaction !== "function") {
    throw new CanaryError(
      "TRANSACTION_API_UNAVAILABLE",
      "db.startTransaction required",
    );
  }
}

function assertTransaction(tx) {
  if (
    !tx ||
    typeof tx.collection !== "function" ||
    typeof tx.commit !== "function" ||
    typeof tx.rollback !== "function"
  ) {
    throw new CanaryError(
      "TRANSACTION_API_UNAVAILABLE",
      "transaction collection/commit/rollback required",
    );
  }
  if (typeof tx.getTransactionId === "function") {
    const transactionId = tx.getTransactionId();
    if (typeof transactionId !== "string" || !transactionId) {
      throw new CanaryError(
        "TRANSACTION_START_INVALID",
        "transaction id missing",
      );
    }
  }
}

async function withExplicitTransaction(db, work) {
  assertTransactionApi(db);
  let tx = null;
  try {
    tx = await db.startTransaction();
    assertTransaction(tx);
    const result = await work(tx);
    const commitRes = await tx.commit();
    assertNoSdkError(commitRes);
    if (!commitRes || typeof commitRes !== "object") {
      throw new CanaryError("SDK_INVALID_COMMIT_RESULT", "commit result invalid");
    }
    if (tx.commited !== true) {
      throw new CanaryError("COMMIT_NOT_CONFIRMED", "commit not confirmed");
    }
    return result;
  } catch (error) {
    if (tx && tx.commited !== true && tx.aborted !== true) {
      try {
        const rollbackRes = await tx.rollback();
        assertNoSdkError(rollbackRes);
      } catch {
        // Preserve the original callback/commit error.
      }
    }
    throw error;
  }
}

async function applyRequest(db, request, failAfterWrites = false) {
  if (
    typeof db.command !== "object" ||
    typeof db.command.inc !== "function"
  ) {
    throw new CanaryError("COMMAND_API_UNAVAILABLE", "db.command.inc required");
  }
  const hash = payloadHash(request);

  // Nontransactional pre-read: missing request is an empty list, not a 404.
  const priorRaw = await readDoc(
    db,
    COLLECTIONS.requests,
    request.requestId,
    request.namespace,
  );
  if (priorRaw) {
    const priorRequest = stripId(priorRaw);
    if (
      priorRequest.requestId !== request.requestId ||
      priorRequest.namespace !== request.namespace ||
      !priorRequest.result ||
      priorRequest.result.committed !== true
    ) {
      throw new CanaryError(
        "REQUEST_RECORD_INVALID",
        "existing request record malformed",
      );
    }
    if (priorRequest.payloadHash !== hash) {
      throw new CanaryError(
        "REQUEST_ID_CONFLICT",
        "same requestId was previously committed with different payload",
      );
    }
    return priorRequest.result;
  }

  return withExplicitTransaction(db, async (tx) => {
    // Transaction uses doc reads only; all four entities are provisioned.
    const before = {};
    const after = {};
    for (const key of ENTITY_KEYS) {
      const collection = ENTITY_COLLECTION[key];
      const id = request.ids[key];
      const raw = readTxDoc(
        await tx.collection(collection).doc(id).get(),
      );
      if (!raw || raw.deletedAt !== null) {
        throw new CanaryError("ENTITY_NOT_FOUND", `${key} not found`);
      }
      const current = stripId(raw);
      if (current.version !== request.baseVersions[key]) {
        throw new CanaryError(
          "VERSION_CONFLICT",
          `${key} expected version ${request.baseVersions[key]}, got ${current.version}`,
        );
      }
      before[key] = current;
      after[key] = {
        ...current,
        ...request.updates[key],
        id: current.id,
        namespace: request.namespace,
        version: current.version + 1,
        updatedAt: SERVER_TIME,
        deletedAt: current.deletedAt,
      };
    }

    // Writes: no _id is ever sent in data.
    for (const key of ENTITY_KEYS) {
      const collection = ENTITY_COLLECTION[key];
      const id = request.ids[key];
      const res = await tx
        .collection(collection)
        .doc(id)
        .update({
          ...request.updates[key],
          updatedAt: SERVER_TIME,
          version: db.command.inc(1),
        });
      assertWriteResult(res, "SDK_INVALID_WRITE_RESULT");
    }

    const revisionId = `${request.requestId}-revision`;
    const revisionRes = await tx
      .collection(COLLECTIONS.revisions)
      .doc(revisionId)
      .set({
        id: revisionId,
        namespace: request.namespace,
        requestId: request.requestId,
        actorId: request.actorId,
        serverTime: SERVER_TIME,
        before,
        after,
      });
    assertWriteResult(revisionRes, "SDK_INVALID_WRITE_RESULT");

    const result = {
      requestId: request.requestId,
      committed: true,
      serverTime: SERVER_TIME,
      revisionId,
      changed: ENTITY_KEYS,
      versions: Object.fromEntries(
        ENTITY_KEYS.map((key) => [key, after[key].version]),
      ),
    };

    const requestRes = await tx
      .collection(COLLECTIONS.requests)
      .doc(request.requestId)
      .set({
        id: request.requestId,
        requestId: request.requestId,
        namespace: request.namespace,
        actorId: request.actorId,
        payloadHash: hash,
        result,
        createdAt: SERVER_TIME,
      });
    assertWriteResult(requestRes, "SDK_INVALID_WRITE_RESULT");

    if (failAfterWrites) {
      throw new CanaryError(
        "INTERNAL_ROLLBACK_PROBE",
        "deliberate rollback probe",
      );
    }
    return result;
  });
}

function makeSizeProbeDocs(namespace) {
  const docs = [];
  for (const collection of Object.values(COLLECTIONS)) {
    for (let i = 0; i < SIZE_PROBE_DOCS_PER_COLLECTION; i += 1) {
      const id = `${namespace}-size-${collection}-${i}`;
      docs.push([
        collection,
        id,
        {
          id,
          namespace,
          probe: true,
          index: i,
          updatedAt: SERVER_TIME,
          deletedAt: null,
        },
      ]);
    }
  }
  return docs;
}

async function runSizeProbe(db, namespace, probeDocs, expectedCounts) {
  try {
    await withExplicitTransaction(db, async (tx) => {
      for (const [collection, id, doc] of probeDocs) {
        const res = await tx.collection(collection).doc(id).set(doc);
        assertWriteResult(res, "SDK_INVALID_WRITE_RESULT");
      }
      throw new CanaryError(
        "SIZE_PROBE_ROLLBACK",
        "deliberate transaction-size probe rollback",
      );
    });
    throw new CanaryError(
      "SIZE_PROBE_DID_NOT_ROLLBACK",
      "size probe transaction unexpectedly succeeded",
    );
  } catch (error) {
    if (
      !(error instanceof CanaryError) ||
      error.code !== "SIZE_PROBE_ROLLBACK"
    ) {
      throw error;
    }
  }

  const remaining = await Promise.all(
    Object.values(COLLECTIONS).map((collection) =>
      countNamespace(db, collection, namespace),
    ),
  );
  if (
    remaining.some(
      (count, index) => count !== expectedCounts[index],
    )
  ) {
    throw new CanaryError(
      "SIZE_PROBE_NOT_ROLLED_BACK",
      "probe docs persisted after rollback",
    );
  }
}

async function readEntities(db, fixture, namespace) {
  const state = {};
  for (const key of ENTITY_KEYS) {
    const collection = ENTITY_COLLECTION[key];
    state[key] = await readDoc(db, collection, fixture.ids[key], namespace);
  }
  return state;
}

function createAssertions() {
  return {
    commandApiAvailable: false,
    fixtureProvisioned: false,
    fixtureInitialCounts: false,
    rollbackProbeTriggered: false,
    rollbackEntitiesUnchanged: false,
    rollbackRevisionCountZero: false,
    rollbackRequestCountZero: false,
    rollbackRevisionAbsent: false,
    rollbackRequestAbsent: false,
    transactionSizeProbeRolledBack: false,
    commitSucceeded: false,
    commitVersionsAreTwo: false,
    retryReturnsIdenticalResult: false,
    finalVersionsAreTwo: false,
    finalNotesUpdated: false,
    finalRelationshipsPreserved: false,
    revisionRecordMatches: false,
    requestRecordMatches: false,
    revisionCountIsOne: false,
    requestCountIsOne: false,
    personCountIsTwo: false,
    familyCountIsTwo: false,
    noUnexpectedError: false,
    cleanupCompleted: false,
  };
}

async function runSuite(db) {
  const assertions = createAssertions();
  const namespace = `${CANARY_PREFIX}${randomUUID()}`;
  const fixture = makeFixture(namespace);
  const request = makeRequest(namespace, fixture);
  const revisionId = `${request.requestId}-revision`;
  const probeDocs = makeSizeProbeDocs(namespace);
  const ownedDocs = [
    [COLLECTIONS.persons, fixture.ids.personA],
    [COLLECTIONS.persons, fixture.ids.personB],
    [COLLECTIONS.families, fixture.ids.familyA],
    [COLLECTIONS.families, fixture.ids.familyB],
    [COLLECTIONS.revisions, revisionId],
    [COLLECTIONS.requests, request.requestId],
  ];
  let currentStep = "init";
  let failure = null;
  let probeNeedsCleanup = false;

  try {
    assertions.commandApiAvailable =
      typeof db.command === "object" &&
      typeof db.command.inc === "function";

    // Provision fixture documents without _id in data.
    currentStep = "provision";
    for (const key of ENTITY_KEYS) {
      const collection = ENTITY_COLLECTION[key];
      const id = fixture.ids[key];
      const res = await db
        .collection(collection)
        .doc(id)
        .set(fixture.docs[collection][id]);
      assertWriteResult(res, "SDK_INVALID_WRITE_RESULT");
    }

    currentStep = "initialRead";
    const initial = await readEntities(db, fixture, namespace);
    assertions.fixtureProvisioned = ENTITY_KEYS.every(
      (key) => initial[key] && initial[key].version === 1,
    );

    currentStep = "initialCount";
    const initialCounts = await Promise.all([
      countNamespace(db, COLLECTIONS.persons, namespace),
      countNamespace(db, COLLECTIONS.families, namespace),
      countNamespace(db, COLLECTIONS.revisions, namespace),
      countNamespace(db, COLLECTIONS.requests, namespace),
    ]);
    assertions.fixtureInitialCounts =
      initialCounts[0] === 2 &&
      initialCounts[1] === 2 &&
      initialCounts[2] === 0 &&
      initialCounts[3] === 0;

    // Real transaction rollback probe: writes all documents, then throws.
    currentStep = "rollbackProbe";
    let rollbackError = null;
    try {
      await applyRequest(db, request, true);
    } catch (error) {
      rollbackError = error;
    }
    if (
      !rollbackError ||
      rollbackError.code !== "INTERNAL_ROLLBACK_PROBE"
    ) {
      throw rollbackError || new CanaryError("ROLLBACK_PROBE_NOT_TRIGGERED", "probe did not throw");
    }
    assertions.rollbackProbeTriggered = true;

    currentStep = "rollbackVerify";
    const afterRollback = await readEntities(db, fixture, namespace);
    assertions.rollbackEntitiesUnchanged = ENTITY_KEYS.every(
      (key) =>
        afterRollback[key] &&
        afterRollback[key].version === 1 &&
        afterRollback[key].notes ===
          fixture.docs[ENTITY_COLLECTION[key]][fixture.ids[key]].notes,
    );
    assertions.rollbackRevisionCountZero =
      (await countNamespace(db, COLLECTIONS.revisions, namespace)) === 0;
    assertions.rollbackRequestCountZero =
      (await countNamespace(db, COLLECTIONS.requests, namespace)) === 0;
    assertions.rollbackRevisionAbsent =
      (await readDoc(db, COLLECTIONS.revisions, revisionId, namespace)) === null;
    assertions.rollbackRequestAbsent =
      (await readDoc(db, COLLECTIONS.requests, request.requestId, namespace)) ===
      null;
    if (
      !assertions.rollbackEntitiesUnchanged ||
      !assertions.rollbackRevisionCountZero ||
      !assertions.rollbackRequestCountZero ||
      !assertions.rollbackRevisionAbsent ||
      !assertions.rollbackRequestAbsent
    ) {
      throw new CanaryError(
        "ROLLBACK_NOT_CONFIRMED",
        "persisted values show rollback did not complete",
      );
    }

    // Bounded size probe: rollback writes across all four isolated collections.
    currentStep = "sizeProbe";
    probeNeedsCleanup = true;
    await runSizeProbe(db, namespace, probeDocs, initialCounts);
    assertions.transactionSizeProbeRolledBack = true;
    probeNeedsCleanup = false;

    // Retry with the same request id commits once.
    currentStep = "commit";
    const committed = await applyRequest(db, request);
    assertions.commitSucceeded =
      !!committed && committed.committed === true;
    assertions.commitVersionsAreTwo = ENTITY_KEYS.every(
      (key) => committed && committed.versions && committed.versions[key] === 2,
    );

    currentStep = "retry";
    const retried = await applyRequest(db, request);
    assertions.retryReturnsIdenticalResult =
      stableStringify(retried) === stableStringify(committed);

    currentStep = "finalVerify";
    const finalState = await readEntities(db, fixture, namespace);
    assertions.finalVersionsAreTwo = ENTITY_KEYS.every(
      (key) => finalState[key] && finalState[key].version === 2,
    );
    assertions.finalNotesUpdated = ENTITY_KEYS.every(
      (key) =>
        finalState[key] &&
        finalState[key].notes === request.updates[key].notes,
    );
    assertions.finalRelationshipsPreserved =
      finalState.familyA &&
      finalState.familyA.partner1Id === fixture.ids.personA &&
      finalState.familyA.partner2Id === fixture.ids.personB &&
      finalState.familyB &&
      finalState.familyB.partner1Id === fixture.ids.personA &&
      finalState.familyB.partner2Id === null;

    const revision = await readDoc(
      db,
      COLLECTIONS.revisions,
      revisionId,
      namespace,
    );
    assertions.revisionRecordMatches =
      !!revision &&
      revision.requestId === request.requestId &&
      revision.actorId === request.actorId &&
      revision.before &&
      revision.before.personA &&
      revision.before.personA.version === 1 &&
      revision.after &&
      revision.after.personA &&
      revision.after.personA.version === 2 &&
      revision.after.familyA &&
      revision.after.familyA.notes === request.updates.familyA.notes;

    const requestRecord = await readDoc(
      db,
      COLLECTIONS.requests,
      request.requestId,
      namespace,
    );
    assertions.requestRecordMatches =
      !!requestRecord &&
      requestRecord.payloadHash === payloadHash(request) &&
      stableStringify(requestRecord.result) === stableStringify(committed);

    assertions.revisionCountIsOne =
      (await countNamespace(db, COLLECTIONS.revisions, namespace)) === 1;
    assertions.requestCountIsOne =
      (await countNamespace(db, COLLECTIONS.requests, namespace)) === 1;
    assertions.personCountIsTwo =
      (await countNamespace(db, COLLECTIONS.persons, namespace)) === 2;
    assertions.familyCountIsTwo =
      (await countNamespace(db, COLLECTIONS.families, namespace)) === 2;

    assertions.noUnexpectedError = true;
    currentStep = "complete";
  } catch (error) {
    assertions.noUnexpectedError = false;
    if (!failure) {
      failure = {
        step: currentStep,
        code: failureCodeFrom(error),
      };
    }
  } finally {
    const cleanupStep = currentStep;
    for (const [collection, id] of ownedDocs) {
      try {
        await db.collection(collection).doc(id).remove();
      } catch {
        // Verified below by fixture namespace counts.
      }
    }
    if (probeNeedsCleanup) {
      for (const [collection, id] of probeDocs) {
        try {
          await db.collection(collection).doc(id).remove();
        } catch {
          // Verified below by fixture namespace counts.
        }
      }
    }
    try {
      const remaining = await Promise.all(
        Object.values(COLLECTIONS).map((collection) =>
          countNamespace(db, collection, namespace),
        ),
      );
      assertions.cleanupCompleted = remaining.every((count) => count === 0);
    } catch {
      assertions.cleanupCompleted = false;
    }
    if (!assertions.cleanupCompleted && !failure) {
      failure = { step: "cleanup", code: "CLEANUP_FAILED" };
    }
    if (failure === null) {
      currentStep = cleanupStep;
    }
  }

  const ok = Object.values(assertions).every((value) => value === true);
  if (!ok && !failure) {
    failure = { step: currentStep, code: "ASSERTION_FAILED" };
  }

  return {
    ok,
    assertions,
    failure,
    transactionSizeProbe: {
      collections: Object.keys(COLLECTIONS).length,
      docsPerCollection: SIZE_PROBE_DOCS_PER_COLLECTION,
      docsTotal:
        SIZE_PROBE_DOCS_PER_COLLECTION * Object.keys(COLLECTIONS).length,
    },
  };
}

exports.main = async () => {
  const app = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
  const db = app.database();
  return runSuite(db);
};
