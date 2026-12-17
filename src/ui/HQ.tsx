// 指挥部: spend merit on generals and doctrines between matches.
import {
  BRANCH_NAMES,
  DOCTRINES,
  GENERALS,
  LEVEL_COST,
  MAX_LEVEL,
  MERIT,
  RECRUIT_COST,
  STYLE_NAMES,
  TIER_MERIT,
  buyDoctrine,
  doctrineBlocker,
  generalBonus,
  recruitBlocker,
  recruitGeneral,
  upgradeBlocker,
  upgradeGeneral,
  type DoctrineBranch,
  type Profile,
} from '../sim/meta';
import { ArtImg, showArt } from './Art';

const pct = (v: number) => `+${Math.round(v * 100)}%`;

export function HQ({ profile, onChange }: { profile: Profile; onChange: (p: Profile) => void }) {
  const branches = Object.keys(BRANCH_NAMES) as DoctrineBranch[];
  return (
    <div className="hq">
      <div className="hq-merit">
        <span>
          战功 <b className="mono">{profile.merit}</b>
        </span>
        <span className="muted">累计 {profile.totalMerit}</span>
        <span className="muted hq-how">
          打赢一场战斗 +{MERIT.battle}，占领一个省 +{MERIT.occupy}，敌国投降 +{MERIT.capitulation}，首次通关战役 +{MERIT.campaignFirst}
        </span>
      </div>

      <h3>将领</h3>
      <div className="hq-generals">
        {GENERALS.map((g) => {
          const lv = profile.generals[g.id] ?? 0;
          const b = generalBonus(g.style, Math.max(1, lv));
          const block = lv ? upgradeBlocker(profile, g.id) : recruitBlocker(profile, g.id);
          return (
            <div key={g.id} className={`hq-general ${lv ? '' : 'locked'}`}>
              <div
                className="hq-portrait"
                onClick={() => showArt({ group: 'generals', id: g.id, title: g.name, subtitle: `${g.name_en} · ${STYLE_NAMES[g.style]}型`, text: g.bio })}
              >
                <ArtImg group="generals" id={g.id} />
              </div>
              <div className="hq-g-name">
                {g.name}
                <span className={`tag style-${g.style}`}>{STYLE_NAMES[g.style]}</span>
              </div>
              <div className="hq-g-lv mono">
                {lv ? (
                  <>
                    {'★'.repeat(lv)}
                    <span className="muted">{'☆'.repeat(MAX_LEVEL - lv)}</span>
                  </>
                ) : (
                  <span className="muted">未招募</span>
                )}
              </div>
              <div className="hq-g-bonus mono">
                攻 {pct(b.atk)} · 防 {pct(b.def)}
                {!lv && <span className="muted">（1 级）</span>}
              </div>
              {lv < MAX_LEVEL && (
                <button
                  disabled={!!block}
                  title={block ?? ''}
                  onClick={() => onChange(lv ? upgradeGeneral(profile, g.id) : recruitGeneral(profile, g.id))}
                >
                  {lv ? `升级 · ${LEVEL_COST[lv]}` : `招募 · ${RECRUIT_COST}`}
                </button>
              )}
            </div>
          );
        })}
      </div>

      <h3>国策</h3>
      <div className="hq-doctrines">
        {branches.map((br) => (
          <div key={br} className="hq-branch">
            <div className="hq-branch-name">{BRANCH_NAMES[br]}</div>
            {DOCTRINES.filter((d) => d.branch === br)
              .sort((a, b) => a.tier - b.tier)
              .map((d) => {
                const owned = profile.doctrines.includes(d.id);
                const block = owned ? null : doctrineBlocker(profile, d.id);
                const tierLocked = profile.totalMerit < TIER_MERIT[d.tier];
                return (
                  <button
                    key={d.id}
                    className={`hq-doctrine ${owned ? 'owned' : ''} ${tierLocked ? 'locked' : ''}`}
                    disabled={owned || !!block}
                    title={block ?? ''}
                    onClick={() => onChange(buyDoctrine(profile, d.id))}
                  >
                    <span className="hq-d-name">{d.name}</span>
                    <span className="hq-d-desc">{d.desc}</span>
                    <span className="hq-d-cost mono">{owned ? '已拥有' : tierLocked ? `累计 ${TIER_MERIT[d.tier]} 解锁` : `${d.cost} 战功`}</span>
                  </button>
                );
              })}
          </div>
        ))}
      </div>
    </div>
  );
}
