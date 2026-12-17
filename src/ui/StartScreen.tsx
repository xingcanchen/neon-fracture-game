import { useState } from 'react';
import type { FactionDef } from '../sim/types';
import { LEVELS } from '../sim/levels';
import type { Profile } from '../sim/meta';
import { ArtImg, showArt } from './Art';
import { HQ } from './HQ';
import { DIFFICULTIES, DIFFICULTY, type Difficulty } from '../sim/difficulty';
import { SaveList, useSaves } from './Saves';
import { AboutPanel, VERSION_SHORT } from './About';

function LoadTab(props: { factions: FactionDef[]; onLoad: (id: string) => Promise<string | null> }) {
  const [version, setVersion] = useState(0);
  const { saves, error } = useSaves(version);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <div className="start-sub">继续之前的对局：手动存档、F5 快速存档和每月自动存档</div>
      {err && <div className="save-empty">读取失败：{err}</div>}
      <div className="start-saves">
        <SaveList
          factions={props.factions}
          saves={saves}
          error={error}
          onLoad={async (id) => setErr(await props.onLoad(id))}
          onDeleted={() => setVersion((v) => v + 1)}
          empty="还没有存档。在游戏里点工具栏的「存档」或按 F5。"
        />
      </div>
    </>
  );
}

function DifficultyPicker(props: { value: Difficulty; onChange: (d: Difficulty) => void }) {
  return (
    <div className="start-difficulty">
      <span className="muted">难度</span>
      {DIFFICULTIES.map((d) => (
        <button key={d.id} className={`diff-${d.id} ${props.value === d.id ? 'active' : ''}`} onClick={() => props.onChange(d.id)} title={d.desc}>
          {d.name}
        </button>
      ))}
      <span className="muted diff-desc">{DIFFICULTY[props.value].desc}</span>
    </div>
  );
}

export function StartScreen({
  factions,
  onStart,
  onCampaign,
  profile,
  onProfile,
  difficulty,
  onDifficulty,
  onLoad,
}: {
  factions: FactionDef[];
  onStart: (player: number) => void;
  onCampaign: (level: string) => void;
  profile: Profile;
  onProfile: (p: Profile) => void;
  difficulty: Difficulty;
  onDifficulty: (d: Difficulty) => void;
  onLoad: (id: string) => Promise<string | null>;
}) {
  const [tab, setTab] = useState<'campaign' | 'conquest' | 'load' | 'hq'>('campaign');
  const [pick, setPick] = useState(0);
  const [level, setLevel] = useState(LEVELS[0]?.id ?? '');
  const [about, setAbout] = useState(false);
  const f = pick >= 0 ? factions[pick] : null;
  const lv = LEVELS.find((l) => l.id === level);
  return (
    <div className="start">
      <div className="start-box panel">
        <div className="start-title">
          <span className="brand-zh">霓虹裂土</span>
          <span className="brand-en">NEON FRACTURE</span>
          <span className="start-ver">{VERSION_SHORT} · 开发中</span>
          <button className="start-about" onClick={() => setAbout(true)} aria-haspopup="dialog">
            关于
          </button>
        </div>
        <div className="start-tabs">
          <button className={tab === 'campaign' ? 'active' : ''} onClick={() => setTab('campaign')}>
            战役
          </button>
          <button className={tab === 'conquest' ? 'active' : ''} onClick={() => setTab('conquest')}>
            征服
          </button>
          <button className={tab === 'load' ? 'active' : ''} onClick={() => setTab('load')}>
            读档
          </button>
          <button className={tab === 'hq' ? 'active' : ''} onClick={() => setTab('hq')}>
            指挥部
            {profile.merit > 0 && <span className="mono tab-merit">{profile.merit}</span>}
          </button>
        </div>
        {tab === 'hq' ? (
          <HQ profile={profile} onChange={onProfile} />
        ) : tab === 'load' ? (
          <LoadTab factions={factions} onLoad={onLoad} />
        ) : tab === 'campaign' ? (
          <>
            <div className="start-sub">剧情关卡：只开放一部分地图，有明确目标和时限，附带新手教学</div>
            <div className="start-grid levels">
              {LEVELS.map((l) => (
                <button
                  key={l.id}
                  className={`start-faction ${level === l.id ? 'active' : ''}`}
                  style={{ ['--accent' as string]: factions.find((x) => x.id === l.player)?.color }}
                  onClick={() => setLevel(l.id)}
                  onDoubleClick={() => onCampaign(l.id)}
                >
                  <span className="sf-name">
                    第 {l.order} 关 · {l.name}
                  </span>
                  <span className="sf-en">
                    {l.name_en}
                    {profile.cleared.includes(l.id) && ' · 已通关'}
                  </span>
                </button>
              ))}
              <button className="start-faction locked" disabled>
                <span className="sf-name">第 2 关</span>
                <span className="sf-en">制作中</span>
              </button>
            </div>
            <div className="start-desc" style={{ borderColor: factions.find((x) => x.id === lv?.player)?.color ?? '#888' }}>
              {lv && (
                <>
                  扮演 <b>{factions.find((x) => x.id === lv.player)?.name}</b>，对抗 {factions.find((x) => x.id === lv.enemy)?.name}。
                  {lv.victory.map((o) => o.text).join('；')}。
                </>
              )}
            </div>
            <DifficultyPicker value={difficulty} onChange={onDifficulty} />
            <button className="start-go" onClick={() => lv && onCampaign(lv.id)}>
              开始
            </button>
          </>
        ) : (
          <>
            <div className="start-sub">剧本：重铸之年 · 2071 年 3 月 1 日</div>
            <div className="start-grid factions-all">
              {factions.map((x, i) =>
                x.playable ? (
                  <button
                    key={x.id}
                    className={`start-faction ${pick === i ? 'active' : ''}`}
                    style={{ ['--accent' as string]: x.color }}
                    onClick={() => setPick(i)}
                    onDoubleClick={() => onStart(i)}
                  >
                    <ArtImg className="sf-flag" group="flags" id={x.id} />
                    <span className="sf-name">{x.name}</span>
                    <span className="sf-en">{x.name_en}</span>
                  </button>
                ) : null,
              )}
              <button className={`start-faction observer ${pick === -1 ? 'active' : ''}`} onClick={() => setPick(-1)}>
                <span className="sf-name">观战模式</span>
                <span className="sf-en">OBSERVER · AI 全自动</span>
              </button>
            </div>
            <div className="start-desc" style={{ borderColor: f?.color ?? '#888' }}>
              {f && (
                <ArtImg
                  className="start-region"
                  group="regions"
                  id={f.id}
                  title="查看大图"
                  onClick={() => showArt({ group: 'regions', id: f.id, title: f.name, subtitle: f.name_en, text: f.desc, flag: f.id, accent: f.color })}
                />
              )}
              {f ? f.desc : '所有势力都由 AI 控制，可以观察经济发展和地图变化。'}
            </div>
            {pick >= 0 && <DifficultyPicker value={difficulty} onChange={onDifficulty} />}
            <button className="start-go" onClick={() => onStart(pick)}>
              开始
            </button>
          </>
        )}
      </div>
      {about && <AboutPanel onClose={() => setAbout(false)} />}
    </div>
  );
}
