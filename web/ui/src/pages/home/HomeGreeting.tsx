// Home 问候块（release home-task-page.ts 问候区原样 React 版：robot 图 + 个性化称呼）。
import { parseGreetingName } from "./greeting";

export { parseGreetingName };

export function HomeGreeting({ name }: { name: string | null }) {
  return (
    <section className="home-task__greeting">
      <img
        className="home-task__avatar"
        src="/figma/home-robot-5be94d.png"
        alt=""
        aria-hidden="true"
        loading="eager"
        decoding="async"
      />
      <h1 className="home-task__greeting-text">
        {name ?? "您好"}，我是小Q，今天想研究点什么？我陪你理清思路
      </h1>
    </section>
  );
}
