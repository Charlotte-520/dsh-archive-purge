/**
 * Host half of dsh-archive-purge.
 *
 * DSH archives sessions through ctx.workspaceRegistry but ships no deletion:
 * the persistence seam documents pruning as "out-of-band backend maintenance"
 * (dsh-session-persistence README, Known Limitations). This plugin owns that
 * out-of-band operation for archived sessions only. For each selected
 * archived session it removes:
 *
 *  - the JSONL persistence session directory resolved from the backend's own
 *    `location.path` (dsh-session-persistence-jsonl on-disk layout), which
 *    carries every canonical format generation of the conversation log;
 *  - the per-session projection-cache record at
 *    `<DSH_HOME>/storages/session_projcache/sessions/<id>.json`
 *    (dsh-session-projection-cache durable shape);
 *  - the archive-set membership through workspaceRegistry.unarchiveSession,
 *    which performs no existence probe, so a purged id never dangles.
 *
 * Subagent-origin descendants (header.parentSession chain) are deleted with
 * their parent so no orphan logs remain. Sessions forked FROM an archived
 * conversation keep their inherited copy: an ordinary fork records no
 * parentSession (dsh-session types), so it is not reachable and not deleted —
 * the Client copy says so. A session (or descendant) that is still resident —
 * `ctx.sessions.get(id)` or `ctx.agents.get(id)` — is refused: its
 * persistence handle may still hold the log file.
 *
 * Deliberately NOT deleted: content-addressed attachments under
 * `<DSH_HOME>/attachments` (shared across sessions), files in the user's
 * working directory (workspace removal is a separate, separately-confirmed
 * capability per the workspace README), and OS-temp spill files
 * (dsh-spill-local sweeps them itself). The session-query SQLite index
 * reconciles vanished sessions on refresh.
 *
 * The Client half calls these routes through the browser session cookie
 * (dsh-client-connection exact Fetch routes: owner Peer only), always with
 * `confirm: true`, so no scripted caller deletes by accident.
 */
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const inject = ['agents', 'connection', 'sessionPersistence', 'sessions', 'workspaceRegistry'];

const LIST_PATH = '/api/archive-purge/list';
const PURGE_PATH = '/api/archive-purge/purge';
/** Session ids are injectively escaped to one safe path segment; the shipped layout stores the raw UUID-shaped id. */
const SESSION_ID = /^session-[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** One canonical generation file inside a session-owned directory. */
const SESSION_FILE = /^session(\.v\d+)?\.jsonl(\.zstd)?$/i;
/** Upper bound of ids per purge request; the Client chunks to stay under it. */
const MAX_IDS = 200;

function storagesRoot() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
  return path.join(home, 'storages');
}

function projcacheFile(root, id) {
  return path.join(root, 'session_projcache', 'sessions', `${id}.json`);
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/** One cold read of every stored session, indexed by id and parent. */
async function loadPersisted(ctx) {
  const snapshots = new Map();
  const childrenOf = new Map();
  const list = await ctx.sessionPersistence.list();
  for (const snap of list) {
    const id = String(snap.header.id);
    snapshots.set(id, snap);
    if (snap.header.origin === 'subagent' && snap.header.parentSession !== undefined) {
      const parent = String(snap.header.parentSession);
      const bucket = childrenOf.get(parent);
      if (bucket === undefined) childrenOf.set(parent, [id]);
      else bucket.push(id);
    }
  }
  return { snapshots, childrenOf };
}

/** The session plus its transitive subagent descendants, breadth-first. */
function closureOf(childrenOf, id) {
  const members = [];
  const seen = new Set([id]);
  const queue = [id];
  while (queue.length > 0) {
    const current = queue.shift();
    members.push(current);
    for (const child of childrenOf.get(current) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      queue.push(child);
    }
  }
  return members;
}

/** Display title from the projection-cache row; null when the row carries none. */
async function readTitle(root, id) {
  try {
    const raw = await fsp.readFile(projcacheFile(root, id), 'utf8');
    const title = JSON.parse(raw)?.record?.rows?.title?.val;
    return typeof title === 'string' && title !== '' ? title : null;
  } catch {
    return null;
  }
}

function isLive(ctx, id) {
  return ctx.sessions.get(id) !== undefined || ctx.agents.get(id) !== undefined;
}

async function listArchived(ctx, root) {
  const archived = ctx.workspaceRegistry.archivedSessionIds.map(String);
  const { snapshots, childrenOf } = await loadPersisted(ctx);
  const rows = [];
  for (const id of archived) {
    if (!SESSION_ID.test(id)) {
      rows.push({ sessionId: id, title: null, persisted: false, badId: true, active: false, children: 0, childTitles: [] });
      continue;
    }
    const snap = snapshots.get(id);
    const members = closureOf(childrenOf, id);
    const childTitles = [];
    for (const member of members.slice(1)) childTitles.push((await readTitle(root, member)) ?? member);
    rows.push({
      sessionId: id,
      title: snap === undefined ? null : await readTitle(root, id),
      cwd: snap?.header?.cwd ?? null,
      createdAt: typeof snap?.header?.createdAt === 'number' ? snap.header.createdAt : null,
      sizeBytes: typeof snap?.sizeBytes === 'number' ? snap.sizeBytes : null,
      persisted: snap !== undefined,
      children: members.length - 1,
      childTitles,
      active: members.some((member) => isLive(ctx, member)),
    });
  }
  return { rows };
}

/** Delete one session's durable artifacts. Returns the removed paths. */
async function deleteSessionData(root, id, snapshots) {
  const removed = [];
  const snap = snapshots.get(id);
  const logPath = snap?.location?.path;
  if (typeof logPath === 'string' && SESSION_FILE.test(path.basename(logPath))) {
    let exists = true;
    try {
      await fsp.stat(logPath);
    } catch {
      exists = false;
    }
    if (exists) {
      const dir = path.dirname(logPath);
      if (path.basename(dir) === id) {
        // Session-owned directory: remove it whole, including every historical generation.
        await fsp.rm(dir, { recursive: true, force: true });
        removed.push(dir);
      } else {
        await fsp.rm(logPath, { force: true });
        removed.push(logPath);
      }
    }
  }
  await fsp.rm(projcacheFile(root, id), { force: true });
  return removed;
}

async function purgeSession(ctx, root, id, snapshots, childrenOf, archivedSet) {
  if (!SESSION_ID.test(id)) return { id, status: 'skipped', reason: 'bad-id' };
  if (!archivedSet.has(id)) return { id, status: 'skipped', reason: 'not-archived' };
  const members = closureOf(childrenOf, id);
  if (members.some((member) => isLive(ctx, member))) {
    return { id, status: 'skipped', reason: 'open' };
  }
  const removed = [];
  for (const member of members) removed.push(...(await deleteSessionData(root, member, snapshots)));
  for (const member of members) {
    if (!archivedSet.has(member)) continue;
    try {
      await ctx.workspaceRegistry.unarchiveSession(member);
    } catch (error) {
      // Data is gone; a stale archive entry is inert (restore of an unknown id writes nothing).
      ctx.logger?.warn?.(`archive-purge: unarchive of "${member}" failed: ${messageOf(error)}`);
    }
  }
  return { id, status: 'deleted', members: members.length, removed };
}

export function apply(ctx) {
  const root = storagesRoot();
  ctx.effect(() => ctx.connection.fetch.register({
    path: LIST_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async () => {
      try {
        return json(200, await listArchived(ctx, root));
      } catch (error) {
        ctx.logger?.warn?.(`archive-purge: list failed: ${messageOf(error)}`);
        return json(500, { error: 'list-failed' });
      }
    },
  }), 'archive-purge: list route');
  ctx.effect(() => ctx.connection.fetch.register({
    path: PURGE_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      let body;
      try {
        body = await request.json();
      } catch {
        return json(400, { error: 'invalid-json' });
      }
      if (body?.confirm !== true) return json(400, { error: 'confirm-required' });
      const ids = Array.isArray(body.sessionIds) ? body.sessionIds.filter((id) => typeof id === 'string') : null;
      if (ids === null || ids.length === 0 || ids.length > MAX_IDS) return json(400, { error: 'invalid-request' });
      try {
        const { snapshots, childrenOf } = await loadPersisted(ctx);
        const archivedSet = new Set(ctx.workspaceRegistry.archivedSessionIds.map(String));
        const results = [];
        for (const id of ids) {
          try {
            results.push(await purgeSession(ctx, root, id, snapshots, childrenOf, archivedSet));
          } catch (error) {
            // The OS message names absolute paths: keep it in the log, give the UI a stable code.
            ctx.logger?.warn?.(`archive-purge: purge of "${id}" failed: ${messageOf(error)}`);
            results.push({ id, status: 'failed', reason: 'failed' });
          }
        }
        return json(200, { results });
      } catch (error) {
        ctx.logger?.warn?.(`archive-purge: purge request failed: ${messageOf(error)}`);
        return json(500, { error: 'purge-failed' });
      }
    },
  }), 'archive-purge: purge route');
}
