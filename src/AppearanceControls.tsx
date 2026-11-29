import { ACCENTS, type Appearance, type UiAccent, type UiDensity, type UiMotion } from './appearance';

export function AppearanceControls({ value, onChange }: { value: Appearance; onChange: (patch: Partial<Appearance>) => void }) {
  return <div className="display-controls appearance-controls setting-rows">
    <label className="setting-row"><span className="setting-copy"><strong>强调色</strong></span>
      <span className="accent-picker"><i aria-hidden="true" /><select aria-label="强调色" value={value.uiAccent} onChange={event => onChange({ uiAccent: event.target.value as UiAccent })}>
        {ACCENTS.map(accent => <option key={accent.id} value={accent.id}>{accent.label}</option>)}
      </select></span>
    </label>
    <fieldset className="interaction-settings"><legend>浏览与操作</legend>
      <label className="setting-row"><span className="setting-copy"><strong>界面密度</strong></span><select value={value.uiDensity} onChange={event => onChange({ uiDensity: event.target.value as UiDensity })} aria-label="界面密度"><option value="compact">紧凑（默认）</option><option value="comfortable">舒适</option></select></label>
      <label className="setting-row"><span className="setting-copy"><strong>动效</strong></span><select value={value.uiMotion} onChange={event => onChange({ uiMotion: event.target.value as UiMotion })} aria-label="动效"><option value="system">跟随系统（默认）</option><option value="light">轻动效</option><option value="none">关闭动效</option></select></label>
    </fieldset>
  </div>;
}
