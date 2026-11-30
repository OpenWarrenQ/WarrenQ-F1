// 本地存储键值仓（对标源 `ui/src/ui/components/local-storage-repository.ts` 原样拷贝，去 lit）。
// 唯一可直拷的通用组件：纯逻辑、无 JSX、无 lit 依赖。

import { getSafeLocalStorage } from "./localStorage";

export type LocalStorageRepositoryRecord<T> = Record<string, T>;

export interface LocalStorageRepositoryOptions<T> {
  storageKey: string;
  storage?: Storage | null;
  initialData?: LocalStorageRepositoryRecord<T>;
}

export class LocalStorageRepository<T = Record<string, unknown>> {
  private readonly storageKey: string;
  private readonly storage: Storage | null;
  private data: LocalStorageRepositoryRecord<T>;

  constructor(options: LocalStorageRepositoryOptions<T>) {
    this.storageKey = options.storageKey;
    this.storage = options.storage ?? getSafeLocalStorage();
    this.data = this.loadDataFromStorage();

    if (options.initialData) {
      this.data = { ...this.data, ...options.initialData };
      this.persist();
    }
  }

  private loadDataFromStorage(): LocalStorageRepositoryRecord<T> {
    try {
      const raw = this.storage?.getItem(this.storageKey);
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return parsed as LocalStorageRepositoryRecord<T>;
    } catch {
      return {};
    }
  }

  private persist(): void {
    try {
      if (!this.storage) return;
      this.storage.setItem(this.storageKey, JSON.stringify(this.data));
    } catch {
      // Best-effort persistence only.
    }
  }

  get(id: string): T | null {
    return Object.prototype.hasOwnProperty.call(this.data, id) ? this.data[id] : null;
  }

  has(id: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.data, id);
  }

  getAll(): LocalStorageRepositoryRecord<T> {
    return { ...this.data };
  }

  set(id: string, value: T): void {
    this.data[id] = value;
    this.persist();
  }

  update(id: string, update: Partial<T> | ((current: T | null) => T)): T | null {
    const current = this.get(id);
    const next =
      typeof update === "function"
        ? (update as (current: T | null) => T)(current)
        : { ...((current ?? {}) as T), ...update };
    if (next == null) return null;
    this.set(id, next);
    return next;
  }

  delete(id: string): boolean {
    if (!this.has(id)) return false;
    delete this.data[id];
    this.persist();
    return true;
  }

  clear(): void {
    this.data = {};
    try {
      this.storage?.removeItem(this.storageKey);
    } catch {
      // Best-effort cleanup.
    }
  }

  bind(id: string): LocalStorageRecordBinder<T> {
    return new LocalStorageRecordBinder<T>(this, id);
  }
}

export class LocalStorageRecordBinder<T> {
  constructor(
    private repository: LocalStorageRepository<T>,
    public readonly id: string,
  ) {}

  get(): T | null {
    return this.repository.get(this.id);
  }

  has(): boolean {
    return this.repository.has(this.id);
  }

  set(value: T): void {
    this.repository.set(this.id, value);
  }

  update(update: Partial<T> | ((current: T | null) => T)): T | null {
    return this.repository.update(this.id, update);
  }

  delete(): boolean {
    return this.repository.delete(this.id);
  }
}
