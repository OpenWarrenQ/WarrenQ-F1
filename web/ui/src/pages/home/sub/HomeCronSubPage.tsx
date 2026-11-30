// home 子页：定时任务（thin wrapper，统一加 home-view-embed 壳）。
import { CronPage } from "../../cron/CronPage";

export function HomeCronSubPage() {
  return (
    <div className="home-view-embed">
      <CronPage />
    </div>
  );
}
