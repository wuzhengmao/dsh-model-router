/**
 * Per-session latest route, keyed by the gateway's 8-hex session short hash.
 *
 * The gateway omits `session` on older builds and on requests it could not
 * associate; such events must not disturb the map. A session keeps its last
 * known route until a later event or snapshot row supersedes it, so an idle
 * conversation still displays the instance that served its last request.
 */

export const SESSION_HASH_PATTERN = /^[0-9a-f]{8}$/;

function validSession(value) {
  return typeof value === "string" && SESSION_HASH_PATTERN.test(value) ? value : undefined;
}

function nonEmpty(value) {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function timestamp(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

export class RouteStore {
  constructor() {
    this.routes = new Map();
    this.revision = 0;
  }

  get size() {
    return this.routes.size;
  }

  /** Latest route for one short hash, or null when this session has none yet. */
  get(sessionHash) {
    const route = this.routes.get(sessionHash);
    if (route === undefined) return null;
    return {
      instName: route.instName,
      upstreamModel: route.upstreamModel,
      updatedAt: route.updatedAt,
    };
  }

  /**
   * Apply one decoded gateway frame. Returns true when the stored state
   * changed. Unknown frame types, frames without a session, and rows without
   * an instance name are ignored.
   */
  apply(event, now = Date.now()) {
    if (event === null || typeof event !== "object") return false;
    if (event.type === "snapshot") return this.applySnapshot(event.requests, now);
    if (event.type !== "start" && event.type !== "retry") return false;
    return this.applyRouteEvent(event, now);
  }

  applyRouteEvent(event, now) {
    const session = validSession(event.session);
    const instName = nonEmpty(event.instName);
    if (session === undefined || instName === undefined) return false;
    // A retry names an attempt that just happened and carries no timestamp.
    const updatedAt = event.type === "retry" ? now : timestamp(event.ts, now);
    return this.set(session, instName, nonEmpty(event.upstreamModel) ?? "", updatedAt);
  }

  /**
   * Seed from the current monitor ring. Rows are newest-first; a row only
   * replaces a route when it is at least as new, so reconnecting never
   * regresses a value learned from a live event.
   */
  applySnapshot(requests, now) {
    if (!Array.isArray(requests)) return false;
    let changed = false;
    for (const row of requests) {
      if (row === null || typeof row !== "object") continue;
      const session = validSession(row.session);
      const instName = nonEmpty(row.instName);
      if (session === undefined || instName === undefined) continue;
      const updatedAt = timestamp(row.ts, now);
      const existing = this.routes.get(session);
      if (existing !== undefined && existing.updatedAt > updatedAt) continue;
      if (this.set(session, instName, nonEmpty(row.upstreamModel) ?? "", updatedAt)) changed = true;
    }
    return changed;
  }

  set(session, instName, upstreamModel, updatedAt) {
    const existing = this.routes.get(session);
    if (
      existing !== undefined
      && existing.instName === instName
      && existing.upstreamModel === upstreamModel
      && existing.updatedAt === updatedAt
    ) {
      return false;
    }
    this.routes.set(session, Object.freeze({ instName, upstreamModel, updatedAt }));
    this.revision += 1;
    return true;
  }
}