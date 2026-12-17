/** Debug control: preview how the map looks as every province develops. */
export function DevPreview({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <div className="devpreview panel">
      <div className="dp-head">
        <span>未来预览</span>
        <span className="tag">调试</span>
        <span className="num">+{value} 级</span>
      </div>
      <input type="range" min={0} max={8} step={1} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <div className="dp-scale">
        <span>2071</span>
        <span>发展 +4</span>
        <span>+8</span>
      </div>
    </div>
  );
}
