"use strict";

const cloudbase = require("@cloudbase/node-sdk");

const COLLECTIONS = Object.freeze({
  members: "rl_demo_members",
  meta: "rl_demo_meta",
  persons: "rl_demo_persons",
  families: "rl_demo_families",
  familyChildren: "rl_demo_family_children",
  events: "rl_demo_events",
});

const ALLOWED_ROLES = new Set(["admin", "member"]);
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const ACTION_READ_GRAPH_PAGE = "readGraphPage";

const PRIVATE_PERSON_FIELDS = [
  "phone1",
  "phone2",
  "email1",
  "email2",
  "imAccount1",
  "imAccount2",
  "imAccount3",
  "socialUrl1",
  "socialUrl2",
];
const PERSON_FIELDS = [
  "id",
  "surname",
  "middleName",
  "givenName",
  "courtesyName",
  "artName",
  "gender",
  "generationNum",
  "generationChar",
  "branchName",
  "birthDate",
  "deathDate",
  "isLiving",
  "birthPlace",
  "burialPlace",
  "avatarAssetHash",
  "lifePhotoHashes",
  "foreignName1",
  "foreignName2",
  "alias",
  "currentResidence",
  "occupation",
  "organization",
  "jobTitle",
  "highestEducation",
  "almaMater",
  "bloodType",
  "religion",
  "notes",
  "bioMarkdown",
  "updatedAt",
  "deletedAt",
  "deviceId",
];
const FAMILY_FIELDS = [
  "id",
  "partner1Id",
  "partner2Id",
  "unionType",
  "startDate",
  "endDate",
  "notes",
  "updatedAt",
  "deletedAt",
  "deviceId",
];
const FAMILY_CHILD_FIELDS = [
  "id",
  "familyId",
  "childId",
  "relationType",
  "birthOrder",
  "updatedAt",
  "deletedAt",
  "deviceId",
];
const EVENT_FIELDS = [
  "id",
  "personId",
  "familyId",
  "eventType",
  "title",
  "eventDate",
  "place",
  "description",
  "sourceCitation",
  "updatedAt",
  "deletedAt",
  "deviceId",
];
const META_FIELDS = [
  "familyName",
  "hallName",
  "ancestralHome",
  "generationPoem",
  "generationOffset",
  "notes",
  "updatedAt",
  "deviceId",
  "suggestedFocalId",
];

const ERROR_MESSAGES = Object.freeze({
  AUTH_REQUIRED: "请先登录授权的云端账号。",
  AUTH_NOT_MEMBER: "此账号未被管理员加入成员名单。",
  MEMBERSHIP_REVOKED: "此账号的成员资格已停用，请联系管理员。",
  MEMBERSHIP_INVALID: "成员资料无效，请联系管理员。",
  ACTION_NOT_ALLOWED: "云端只读演示尚未开放此操作。",
  INVALID_REQUEST: "请求参数无效。",
  SNAPSHOT_CHANGED: "云端族谱快照已变更，请重新载入。",
  SNAPSHOT_UNAVAILABLE: "云端族谱快照尚未准备完成。",
  INTERNAL_ERROR: "云端读取暂时不可用，请稍后重试。",
});

class ReadApiError extends Error {
  constructor(code, message) {
    super(message || ERROR_MESSAGES[code] || ERROR_MESSAGES.INTERNAL_ERROR);
    this.name = "ReadApiError";
    this.code = ERROR_MESSAGES[code] ? code : "INTERNAL_ERROR";
  }
}

function fail(code, message) {
  throw new ReadApiError(code, message);
}

function publicError(code) {
  const safeCode = ERROR_MESSAGES[code] ? code : "INTERNAL_ERROR";
  return {
    ok: false,
    error: { code: safeCode, message: ERROR_MESSAGES[safeCode] },
  };
}

function isPlainObject(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function assertReadListResult(res) {
  if (isPlainObject(res) && typeof res.code === "string" && res.code) {
    fail("INTERNAL_ERROR");
  }
  if (!isPlainObject(res) || !Array.isArray(res.data)) {
    fail("INTERNAL_ERROR");
  }
  return res.data;
}

function requireId(doc, fields) {
  if (!isPlainObject(doc) || typeof doc.id !== "string" || !doc.id) {
    fail("INTERNAL_ERROR");
  }
  const out = {};
  for (const field of fields) {
    if (Object.prototype.hasOwnProperty.call(doc, field)) {
      out[field] = doc[field];
    }
  }
  return out;
}

function sanitizePerson(doc) {
  const out = requireId(doc, PERSON_FIELDS);
  for (const field of PRIVATE_PERSON_FIELDS) {
    out[field] = null;
  }
  out.lifePhotoHashes = Array.isArray(doc.lifePhotoHashes)
    ? doc.lifePhotoHashes.filter((item) => typeof item === "string")
    : [];
  out.customFields = {};
  return out;
}

function sanitizeFamily(doc) {
  return requireId(doc, FAMILY_FIELDS);
}

function sanitizeFamilyChild(doc) {
  return requireId(doc, FAMILY_CHILD_FIELDS);
}

function sanitizeEvent(doc) {
  return requireId(doc, EVENT_FIELDS);
}

function sanitizeMeta(doc) {
  const out = {};
  for (const field of META_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(doc, field)) {
      out[field] = doc[field];
    }
  }
  if (typeof out.suggestedFocalId !== "string") {
    out.suggestedFocalId = null;
  }
  return out;
}

const PAGE_COLLECTIONS = Object.freeze([
  { key: "persons", collection: COLLECTIONS.persons, sanitize: sanitizePerson },
  { key: "families", collection: COLLECTIONS.families, sanitize: sanitizeFamily },
  {
    key: "family_children",
    collection: COLLECTIONS.familyChildren,
    sanitize: sanitizeFamilyChild,
  },
  { key: "events", collection: COLLECTIONS.events, sanitize: sanitizeEvent },
]);
const PAGE_COLLECTION_MAP = new Map(
  PAGE_COLLECTIONS.map((entry, index) => [entry.key, { ...entry, index }]),
);

async function queryList(db, collection, filter, limit) {
  const res = await db
    .collection(collection)
    .where(filter)
    .orderBy("id", "asc")
    .limit(limit)
    .get();
  return assertReadListResult(res);
}

async function loadMeta(db) {
  const res = await db
    .collection(COLLECTIONS.meta)
    .where({ id: "main" })
    .limit(1)
    .get();
  const docs = assertReadListResult(res);
  if (docs.length !== 1) {
    fail("SNAPSHOT_UNAVAILABLE");
  }
  const meta = docs[0];
  if (
    !isPlainObject(meta) ||
    !Number.isInteger(meta.version) ||
    meta.version < 1
  ) {
    fail("SNAPSHOT_UNAVAILABLE");
  }
  return meta;
}

function resolveCallerUid(auth) {
  if (!auth || typeof auth.getUserInfo !== "function") {
    fail("AUTH_REQUIRED");
  }
  let info;
  try {
    info = auth.getUserInfo();
  } catch {
    fail("AUTH_REQUIRED");
  }
  if (!isPlainObject(info) || typeof info.uid !== "string" || !info.uid.trim()) {
    fail("AUTH_REQUIRED");
  }
  return info.uid;
}

async function loadActiveMembership(db, uid) {
  const res = await db
    .collection(COLLECTIONS.members)
    .where({ uid })
    .limit(2)
    .get();
  const docs = assertReadListResult(res);
  if (docs.length === 0) {
    fail("AUTH_NOT_MEMBER");
  }
  if (docs.length !== 1) {
    fail("MEMBERSHIP_INVALID");
  }
  const member = docs[0];
  if (
    !isPlainObject(member) ||
    member.uid !== uid ||
    !ALLOWED_ROLES.has(member.role)
  ) {
    fail("MEMBERSHIP_INVALID");
  }
  if (member.active !== true) {
    fail("MEMBERSHIP_REVOKED");
  }
  return { role: member.role };
}

function parseCursor(rawCursor) {
  if (rawCursor === undefined || rawCursor === null) {
    return { collection: null, lastId: null };
  }
  if (typeof rawCursor !== "string") {
    fail("INVALID_REQUEST");
  }
  const separator = rawCursor.indexOf(":");
  if (separator <= 0 || separator === rawCursor.length - 1) {
    fail("INVALID_REQUEST");
  }
  const collection = rawCursor.slice(0, separator);
  const lastId = rawCursor.slice(separator + 1);
  const entry = PAGE_COLLECTION_MAP.get(collection);
  if (!entry || !/^[A-Za-z0-9_.-]{1,128}$/.test(lastId)) {
    fail("INVALID_REQUEST");
  }
  return { collection, lastId };
}

function parseRequest(event) {
  const payload = isPlainObject(event) ? event : {};
  if (typeof payload.action !== "string" || !payload.action) {
    fail("INVALID_REQUEST");
  }
  if (payload.action !== ACTION_READ_GRAPH_PAGE) {
    fail("ACTION_NOT_ALLOWED");
  }

  let limit = DEFAULT_PAGE_SIZE;
  if (payload.limit !== undefined && payload.limit !== null) {
    if (
      !Number.isInteger(payload.limit) ||
      payload.limit < 1 ||
      payload.limit > MAX_PAGE_SIZE
    ) {
      fail("INVALID_REQUEST");
    }
    limit = payload.limit;
  }

  const cursor = parseCursor(payload.cursor);
  let snapshotVersion = null;
  if (payload.snapshotVersion !== undefined && payload.snapshotVersion !== null) {
    if (!Number.isInteger(payload.snapshotVersion) || payload.snapshotVersion < 1) {
      fail("INVALID_REQUEST");
    }
    snapshotVersion = payload.snapshotVersion;
  }
  if (cursor.collection !== null && snapshotVersion === null) {
    fail("INVALID_REQUEST");
  }
  return { limit, cursor, snapshotVersion };
}

async function readGraphPage(db, request, meta, role, command) {
  if (request.snapshotVersion !== null && request.snapshotVersion !== meta.version) {
    fail("SNAPSHOT_CHANGED");
  }
  let startIndex = 0;
  let lastId = null;
  if (request.cursor.collection !== null) {
    const start = PAGE_COLLECTION_MAP.get(request.cursor.collection);
    if (!start) {
      fail("INVALID_REQUEST");
    }
    startIndex = start.index;
    lastId = request.cursor.lastId;
  }

  const items = [];
  let nextCursor = null;
  let done = true;

  for (let i = startIndex; i < PAGE_COLLECTIONS.length; i += 1) {
    const entry = PAGE_COLLECTIONS[i];
    const remaining = request.limit - items.length;
    if (remaining <= 0) break;
    const filter = { deletedAt: null };
    if (lastId !== null) {
      if (!command || typeof command.gt !== "function") {
        fail("INTERNAL_ERROR");
      }
      filter.id = command.gt(lastId);
    }
    const docs = await queryList(db, entry.collection, filter, remaining);
    for (const doc of docs) {
      const sanitized = entry.sanitize(doc);
      items.push({ collection: entry.key, doc: sanitized });
      lastId = sanitized.id;
    }
    if (docs.length === remaining) {
      nextCursor = `${entry.key}:${lastId}`;
      done = false;
      break;
    }
    lastId = null;
  }

  const metaOut = sanitizeMeta(meta);
  return {
    ok: true,
    action: ACTION_READ_GRAPH_PAGE,
    snapshotVersion: meta.version,
    role,
    meta: metaOut,
    items,
    nextCursor,
    done,
  };
}

async function handle(app, event) {
  const callerUid = resolveCallerUid(app.auth());
  const db = app.database();
  const membership = await loadActiveMembership(db, callerUid);
  const request = parseRequest(event);
  const meta = await loadMeta(db);
  return readGraphPage(db, request, meta, membership.role, db.command);
}

exports.main = async (event) => {
  try {
    const app = cloudbase.init({ env: cloudbase.SYMBOL_CURRENT_ENV });
    return await handle(app, event);
  } catch (error) {
    if (error instanceof ReadApiError) {
      return publicError(error.code);
    }
    return publicError("INTERNAL_ERROR");
  }
};
