// 弹窗「最近使用」键列表（对标源 skill-popup/file-popup 的 localStorage 逻辑）。
import { useCallback, useState } from "react";
import { getSafeLocalStorage } from "../../shared/lib/localStorage";

const MAX_RECENT = 20;

function readKeys(storageKey: string): string[] {
  try {
    const raw = getSafeLocalStorage()?.getItem(storageKey);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

export function useRecentKeys(storageKey: string): {
  keys: string[];
  save: (key: string) => void;
} {
  const [keys, setKeys] = useState<string[]>(() => readKeys(storageKey));

  const save = useCallback(
    (key: string) => {
      if (!key) return;
      setKeys((current) => {
        const next = [key, ...current.filter((item) => item !== key)].slice(
          0,
          MAX_RECENT,
        );
        try {
          getSafeLocalStorage()?.setItem(storageKey, JSON.stringify(next));
        } catch {
          // 存储不可用时仅保留内存态。
        }
        return next;
      });
    },
    [storageKey],
  );

  return { keys, save };
}
