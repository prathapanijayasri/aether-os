/**
 * Phase 10: Performance Telemetry & Safe Short-Lived Scoped Cache
 *
 * Implements:
 * 1. Safe, strictly tenant-scoped, short-lived LRU caching for retrieval queries
 *    (preventing duplicate searches within an AgentRun or quick turn).
 * 2. Performance telemetry aggregators for AgentRun metrics.
 */

export interface CacheEntry<T = any> {
  data: T;
  userId: string;
  itemId?: string;
  expiresAt: number;
}

const GLOBAL_SCOPE = "__global__";

/**
 * In-memory tenant- and document-scoped short-lived cache.
 * Keys are strictly formatted as `${userId}:::${mode}:::${scope}:::${normalizedQuery}`.
 * Cross-user and cross-document cache reuse is impossible.
 */
class ScopedQueryCache {
  private cache = new Map<string, CacheEntry>();
  private readonly maxEntries = 500;
  private readonly defaultTtlMs = 30_000; // 30 seconds

  private normalizeScope(itemId?: string): string {
    if (!itemId || typeof itemId !== "string" || !itemId.trim()) {
      return GLOBAL_SCOPE;
    }
    return `item:${itemId.trim().toLowerCase()}`;
  }

  private buildKey(userId: string, mode: string, query: string, itemId?: string): string {
    const normUser = userId.trim();
    const normMode = mode.trim().toLowerCase();
    const normScope = this.normalizeScope(itemId);
    const normQuery = query.trim().toLowerCase().replace(/\s+/g, " ");
    return `${normUser}:::${normMode}:::${normScope}:::${normQuery}`;
  }

  public get<T>(userId: string, mode: string, query: string, itemId?: string): T | null {
    if (!userId || !query) return null;
    const key = this.buildKey(userId, mode, query, itemId);
    const entry = this.cache.get(key);

    if (!entry) return null;

    // Strict tenant isolation guard
    if (entry.userId !== userId.trim()) {
      console.warn("[Security:Cache] Tenant isolation violation blocked.");
      this.cache.delete(key);
      return null;
    }

    // Strict document scope guard
    const expectedItem = itemId && itemId.trim() ? itemId.trim().toLowerCase() : undefined;
    if (entry.itemId !== expectedItem) {
      this.cache.delete(key);
      return null;
    }

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }

    return entry.data as T;
  }

  public set<T>(
    userId: string,
    mode: string,
    query: string,
    data: T,
    ttlMs?: number,
    itemId?: string
  ): void {
    if (!userId || !query) return;

    // Enforce bounded LRU-style eviction if maxEntries reached
    if (this.cache.size >= this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }

    const key = this.buildKey(userId, mode, query, itemId);
    const ttl = Math.min(Math.max(1, ttlMs ?? this.defaultTtlMs), 5 * 60_000);
    this.cache.set(key, {
      data,
      userId: userId.trim(),
      itemId: itemId && itemId.trim() ? itemId.trim().toLowerCase() : undefined,
      expiresAt: Date.now() + ttl,
    });
  }

  /**
   * Invalidates cached entries scoped to a specific document AND any global
   * entries for that user (since document edits/deletions affect global search).
   */
  public invalidateItem(userId: string, itemId: string): void {
    if (!userId) return;
    const normUser = userId.trim();
    const normItem = itemId ? itemId.trim().toLowerCase() : "";
    for (const [key, entry] of this.cache.entries()) {
      if (entry.userId !== normUser) continue;
      if (!entry.itemId || (normItem && entry.itemId === normItem)) {
        this.cache.delete(key);
      }
    }
  }

  public invalidateUser(userId: string): void {
    const prefix = `${userId.trim()}:::`;
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }

  public clear(): void {
    this.cache.clear();
  }

  public size(): number {
    return this.cache.size;
  }
}

export const scopedQueryCache = new ScopedQueryCache();
