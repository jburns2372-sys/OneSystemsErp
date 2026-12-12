// Preserve fractional sizes, decimal points, Unicode dimensions and unit case.
export type SourceMaterial = {category:string|null;description:string;unit:string|null;quantity:number;totalCost:number;itemCode:string|null};
const clean = (s:string|null)=> (s || '').trim().replace(/\s+/g,' ');
export function materialParts(items:SourceMaterial[]) {
  const grouped = new Map<string,{heading:string;spec:string;unit:string;quantity:number;amount:number}>();
  for(const item of items){
    const spec=clean(item.description), unit=clean(item.unit);
    const category=clean(item.category);
    const wire=/\b(?:THHN|THWN|XHHW)\b/i.test(spec);
    const heading=wire && !/wire|cable/i.test(category) ? ['Wire',category].filter(Boolean).join(' · ') : category;
    const key=JSON.stringify([heading,spec,unit,clean(item.itemCode)]);
    const part=grouped.get(key) || {heading,spec,unit,quantity:0,amount:0};
    part.quantity+=item.quantity;
    part.amount+=item.totalCost;
    grouped.set(key,part);
  }
  return [...grouped.values()];
}
