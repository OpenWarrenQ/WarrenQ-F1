// home 子页：设置（thin wrapper，统一加 home-view-embed 壳）。
import { SettingsPanel } from "../../settings/SettingsPanel";

export function HomeSettingsSubPage() {
  return (
    <div className="home-view-embed">
      <SettingsPanel />
    </div>
  );
}
