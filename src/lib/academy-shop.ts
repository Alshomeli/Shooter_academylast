export const demoShopProducts: { id: string; kind: 'product'; payload: Record<string,string> }[] = [
  { id: 'demo-shirt', kind: 'product', payload: { title:'تيشيرت شوتر', title_en:'Shooter shirt', body:'مثال توضيحي لتيشيرت التدريب.', body_en:'Example training shirt.', price_bhd:'8.500', sizes:'XS, S, M, L', availability:'available', category:'clothing' } },
  { id: 'demo-ball', kind: 'product', payload: { title:'كرة تدريب', title_en:'Training football', body:'مثال توضيحي لأدوات الأكاديمية.', body_en:'Example academy equipment.', price_bhd:'6.000', availability:'available', category:'equipment' } },
];
export function parseShopPrice(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-0x660))
    .replace(/[۰-۹]/g,c=>String(c.charCodeAt(0)-0x6f0)).replace('٫','.');
  return /^\d{1,6}(?:\.\d{1,3})?$/.test(normalized) && Number(normalized)>0 ? Number(normalized) : null;
}
export function validShopProduct(payload: Record<string,string>): boolean {
  return Boolean(payload.title?.trim()) && parseShopPrice(payload.price_bhd) !== null
    && ['available','unavailable'].includes(payload.availability)
    && ['clothing','equipment','other'].includes(payload.category);
}
