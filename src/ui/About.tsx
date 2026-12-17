// "About" panel on the start screen: version, who made what, data and font credits, what is unfinished.
// A modal dialog: Esc or either close button shuts it, Tab stays inside, focus goes back to the opener.
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { version } from '../../package.json';

/** "0.10.0" → "v0.10" */
export const VERSION_SHORT = `v${version.split('.').slice(0, 2).join('.')}`;
export const VERSION_FULL = `v${version}`;

const CREDITS: [who: string, what: string][] = [
  [
    '制作人（作者本人）',
    '发起项目，定下原创世界观、只做北美、战役和征服两种模式；试玩至少 4 轮挑问题；提出工业值造兵、兵力归零解散、划线指挥、将领和局外国策、立绘、难度选择、12 国全开、外交事件弹窗确认、拖框选军团、按兵种区分的军团图标、花钱外交、临时同盟等设计；在 AI 给的方案里拍板。没有写代码，也没有画图。',
  ],
  ['Claude Code（Anthropic Claude Opus 5.5）', '可行性评估、设计文档、世界观和游戏名、地图生成脚本、全部代码和测试、出图提示词、应用图标（用代码画）。'],
  ['Codex（OpenAI）', '用内置图像生成出了 36 张图（国旗 12、兵种 9、将领 8、地区图 7）。'],
  ['本机 Krea2 模型', '另外 5 张地区图。'],
];

const FOCUSABLE = 'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

export function AboutPanel(props: { onClose: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;
  const close = () => onCloseRef.current();

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      onCloseRef.current();
    };
    // focus that lands outside the dialog comes back in
    const onFocusIn = (e: FocusEvent) => {
      if (boxRef.current && e.target instanceof Node && !boxRef.current.contains(e.target)) closeRef.current?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn);
      opener?.focus();
    };
  }, []);

  // Tab and Shift+Tab wrap around inside the dialog
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Tab' || !boxRef.current) return;
    const items = [...boxRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    const at = document.activeElement;
    if (e.shiftKey && (at === first || !boxRef.current.contains(at))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && (at === last || !boxRef.current.contains(at))) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="overlay about-overlay" onMouseDown={close}>
      <div
        ref={boxRef}
        className="about panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="about-head">
          <h2 id="about-title">关于本作</h2>
          <span className="about-ver">{VERSION_FULL} · 开发中</span>
          <button ref={closeRef} className="close" onClick={close} aria-label="关闭">
            ×
          </button>
        </div>
        <div className="about-body" tabIndex={0} aria-label="关于本作的内容">
          <p className="about-lead">
            <b>霓虹裂土 NEON FRACTURE</b>：原创赛博朋克北美大战略。
          </p>

          <h3>分工</h3>
          <dl className="about-credits">
            {CREDITS.map(([who, what]) => (
              <div key={who}>
                <dt>{who}</dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>

          <h3>数据来源</h3>
          <p>地图：Natural Earth 公共领域地理数据（Made with Natural Earth），由脚本切成 221 个省。</p>

          <h3>字体许可</h3>
          <p>字体：Rajdhani、Share Tech Mono（SIL Open Font License 1.1）。许可全文见随游戏附带的 OFL.txt。</p>

          <h3>现状</h3>
          <p>开发中 {VERSION_SHORT}。征服模式没有胜利条件和结局；战役只有第 1 关「底特律防线」；游戏没有音乐和音效。</p>
        </div>
        <div className="about-foot">
          <button className="about-ok" onClick={close}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
