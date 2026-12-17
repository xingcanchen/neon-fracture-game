export function fmt(n: number, digits = 0): string {
  const a = Math.abs(n);
  if (a >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(1)}k`;
  return n.toFixed(digits);
}

export function signed(n: number, digits = 1): string {
  const s = fmt(n, digits);
  return n >= 0 ? `+${s}` : s.replace('-', '−');
}

export function formatDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${y}年${m}月${d}日`;
}

export function pct(n: number) {
  return `${Math.round(n * 100)}%`;
}
