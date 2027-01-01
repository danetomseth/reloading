// Dates are stored as YYYY-MM-DD in the phone's own time zone. (toISOString()
// is UTC, which is already tomorrow on a Pacific evening.)
const pad2 = (n: number) => String(n).padStart(2, '0');

export const toYmd = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const todayYmd = () => toYmd(new Date());

export function fromYmd(s?: string | null): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((s || '').trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12);
  return isNaN(d.getTime()) ? null : d;
}
