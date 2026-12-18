// 시간표 칸(slots) → 수업 ID 맞추기. 화면(QSA·학생 페이지)이 같은 코드를 씀.
// course: { id, subject, section, slots:[[요일, 교시], ...] }
export function cellCore(t) {
  const s = String(t || '').trim();
  const video = /퀀텀$/.test(s);
  const core = s.replace(/퀀텀$/, '').replace(/\d{1,4}호(\s*\d+번)?$/, '').replace(/\s+$/, '');
  return { core, video };
}
export function buildIndex(courses) {
  const byKey = new Map();
  for (const c of Object.values(courses)) {
    const k = (c.subject || '') + (c.section || '');
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(c);
  }
  return byKey;
}
// 돌려줌: { courses:[id], video:[id], unmatched:[칸 글자] }
export function matchSlots(slots, index) {
  const cs = [], vs = [], un = [];
  for (const { d, p, t } of slots || []) {
    const { core, video } = cellCore(t);
    const cands = index.get(core) || [];
    const hit = cands.find((c) => c.slots.some(([d2, p2]) => d2 === d && p2 === p)) || null;
    if (!hit) { un.push(t); continue; }
    if (!cs.includes(hit.id)) cs.push(hit.id);
    if (video && !vs.includes(hit.id)) vs.push(hit.id);
  }
  return { courses: cs, video: vs, unmatched: un };
}
