// home 子页：技能广场（thin wrapper，统一加 home-view-embed 壳）。
import { SkillsPanel } from "../../skills/SkillsPanel";

export function HomeSkillsSubPage() {
  return (
    <div className="home-view-embed">
      <SkillsPanel />
    </div>
  );
}
