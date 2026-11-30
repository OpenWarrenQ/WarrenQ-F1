// 加载指示（源 `dui-loading` 去 lit 化 React 重写）。
// 源只渲染 spinner（预留的 text 样式保留，新增可选 text 以便复用）。

export interface LoadingProps {
  text?: string;
}

export function Loading({ text }: LoadingProps) {
  return (
    <div className="dui-loading" role="status" aria-live="polite">
      <div className="dui-loading__spinner" />
      {text ? <p className="dui-loading__text">{text}</p> : null}
    </div>
  );
}
