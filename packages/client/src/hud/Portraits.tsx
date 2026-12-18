import { getGameView } from '../game/view';
import { teamColorHex } from '../game/placeholders';
import { useWorld } from '../store';
import { useUi } from '../i18n';
import { ProviderEmblem } from './ProviderEmblem';

export function Portraits() {
  const heroes = useWorld((s) => s.heroes);
  const selectedIds = useWorld((s) => s.selectedSessionIds);
  const setSelection = useWorld((s) => s.setSelection);
  const toggleSelect = useWorld((s) => s.toggleSelect);
  const t = useUi();

  const list = Object.values(heroes).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  if (list.length === 0) return null;

  return (
    <div className="hud-panel portraits">
      {list.map((hero) => {
        const cssColor = teamColorHex(hero.teamColor);
        const isSel = selectedIds.includes(hero.sessionId);
        return (
          <div
            key={hero.sessionId}
            className={`portrait${isSel ? ' selected' : ''}`}
            style={{
              borderColor: cssColor,
              opacity: hero.state === 'sleeping' ? 0.5 : 1,
              boxShadow: isSel ? `0 0 0 2px ${cssColor}, 0 6px 16px ${cssColor}66` : undefined,
            }}
            title={hero.title}
            onClick={(event) => {
              if (event.shiftKey) {
                toggleSelect(hero.sessionId);
                return;
              }
              setSelection([hero.sessionId]);
              getGameView()?.centerOnUnit(hero.sessionId);
            }}
            onDoubleClick={() => {
              setSelection([hero.sessionId]);
              getGameView()?.focusOnUnit(hero.sessionId);
            }}
          >
            <span className="emblem-badge">
              <ProviderEmblem agent={hero.agent} variant="chip" />
            </span>
            <div className="face" style={{ background: cssColor }}>
              {hero.title.slice(0, 1).toUpperCase()}
            </div>
            <div className="state">
              {hero.state === 'awaiting-input' ? '❗ ' : ''}
              {t.states[hero.state]}
            </div>
          </div>
        );
      })}
    </div>
  );
}
