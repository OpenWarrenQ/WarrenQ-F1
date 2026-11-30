// home 子页：专家智库（thin wrapper，统一加 home-view-embed 壳）。
import { ExpertPanel } from "../../expert/ExpertPanel";

export function HomeExpertSubPage() {
  return (
    <div className="home-view-embed">
      <ExpertPanel />
    </div>
  );
}
