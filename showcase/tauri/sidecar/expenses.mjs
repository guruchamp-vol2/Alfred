// Spending from receipts: the model reads a receipt (a photo, the camera, a photo sent from the phone) and records
// the shop, date, total and a category; here they're kept (Data/expenses.json) and added up by month and category.
import fsp from 'node:fs/promises';
import path from 'node:path';

export const CATEGORIES = ['food', 'groceries', 'transport', 'shopping', 'bills', 'fun', 'health', 'other'];
export function createExpenses({ file, fs = fsp, now = () => Date.now() }) {
  let data = null;
  const load = async () => { if (!data) data = await fs.readFile(file, 'utf8').then(JSON.parse, () => ({ items: [], n: 0 })); return data; };
  const save = async () => { await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, JSON.stringify(data, null, 1)); };
  const month = (ms) => new Date(ms).toISOString().slice(0, 7);
  return {
    async add({ shop, total, date, category = 'other', currency = '', note = '' }) {
      await load();
      const t = Number(String(total).replace(/[^\d.-]/g, ''));
      if (!Number.isFinite(t) || t <= 0) throw new Error('Give the total as a number.');
      const when = Date.parse(date ?? '') || now();
      const it = { id: ++data.n, shop: String(shop || 'Unknown').slice(0, 60), total: Math.round(t * 100) / 100, currency: String(currency).slice(0, 4), date: when, category: CATEGORIES.includes(category) ? category : 'other', note: String(note).slice(0, 120) };
      data.items.push(it); await save(); return it;
    },
    async remove(id) { await load(); const before = data.items.length; data.items = data.items.filter((i) => i.id !== Number(id)); await save(); return before !== data.items.length; },
    /** A month ("2026-12", this month by default): the items and the totals by category. */
    async summary(m) {
      await load();
      const key = /^\d{4}-\d{2}$/.test(String(m)) ? m : month(now()), items = data.items.filter((i) => month(i.date) === key);
      const by = {};
      for (const i of items) by[i.category] = Math.round(((by[i.category] ?? 0) + i.total) * 100) / 100;
      return { month: key, items, total: Math.round(items.reduce((s, i) => s + i.total, 0) * 100) / 100, by };
    },
  };
}
export const expensesText = (s) => (s.items.length
  ? `${s.month}: ${s.total} in ${s.items.length} receipt${s.items.length === 1 ? '' : 's'}.\nBy category: ${Object.entries(s.by).sort((a, b) => b[1] - a[1]).map(([c, v]) => `${c} ${v}`).join(', ')}\nLatest: ${s.items.slice(-5).reverse().map((i) => `#${i.id} ${i.shop} ${i.total}${i.currency ? ` ${i.currency}` : ''} (${new Date(i.date).toLocaleDateString()})`).join('; ')}`
  : `Nothing recorded for ${s.month}.`);
