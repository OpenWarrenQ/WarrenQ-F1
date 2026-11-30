// 安全存储取数（对标源 `ui/src/local-storage.ts` 去 lit 化原样拷贝）。
// SSR/隐私模式下拿不到存储时返回 null，调用方退化为纯内存。

function isStorage(value: unknown): value is Storage {
  return (
    Boolean(value) &&
    typeof (value as Storage).getItem === "function" &&
    typeof (value as Storage).setItem === "function"
  );
}

function getSafeStorage(name: "localStorage" | "sessionStorage"): Storage | null {
  const g = globalThis as Record<string, unknown>;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);

  // Vitest 下 globalThis 上可能是 stub：只有数据描述符且确为 Storage 才用。
  const vitest = (g["process"] as { env?: Record<string, string> } | undefined)?.env?.VITEST;
  if (vitest) {
    return descriptor && !descriptor.get && isStorage(descriptor.value)
      ? (descriptor.value as Storage)
      : null;
  }

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    try {
      const storage = window[name];
      return isStorage(storage) ? storage : null;
    } catch {
      return null;
    }
  }

  return descriptor && !descriptor.get && isStorage(descriptor.value)
    ? (descriptor.value as Storage)
    : null;
}

export function getSafeLocalStorage(): Storage | null {
  return getSafeStorage("localStorage");
}

export function getSafeSessionStorage(): Storage | null {
  return getSafeStorage("sessionStorage");
}
