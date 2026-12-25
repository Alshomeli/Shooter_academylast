import {useEffect,useState} from 'react';
import {CircleDot, Shirt, ShoppingBag} from 'lucide-react';
import {academyContact} from '@/data/public-academy';
import {parseShopPrice,validShopProduct,demoShopProducts} from '@/lib/academy-shop';
import type {ContentItem} from '@/lib/site-content';
import type {Lang} from '@/types';

type ShopRow = Pick<ContentItem,'id'|'payload'>;
export function AcademyShopCards({items,lang,demo=false}:{items: ShopRow[];lang:Lang;demo?:boolean}) {
  const ar=lang==='ar';
  const itemsToShow=items.filter(item=>validShopProduct(item.payload));
  if(!itemsToShow.length) return null;
  const money=new Intl.NumberFormat(ar?'ar-BH':'en-BH',{style:'currency',currency:'BHD',minimumFractionDigits:3});
  return <section aria-labelledby={demo?'shop-demo-title':'shop-title'} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-700 dark:bg-slate-900" dir={ar?'rtl':'ltr'}>
    <h2 id={demo?'shop-demo-title':'shop-title'} className="flex items-center gap-2 text-lg font-black text-slate-900 dark:text-white"><ShoppingBag size={20} aria-hidden="true"/>{ar?'متجر الأكاديمية':'Academy shop'}</h2>
    <p className="mt-1 text-sm text-slate-700 dark:text-slate-200">{demo?(ar?'معاينة فقط: منتجات وأسعار وهمية، والطلب معطّل.':'Preview only: sample products and prices; ordering is disabled.'):(ar?'منتجات الأكاديمية. أكّد المقاس والتوافر مع الأكاديمية قبل الدفع.':'Academy products. Confirm size and availability with the academy before paying.')}</p>
    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{itemsToShow.map(({id,payload:p})=>{
      const title=ar?p.title:p.title_en||p.title;
      const Icon=p.category==='clothing'?Shirt:CircleDot;
      const query=new URL(academyContact.whatsapp);
      query.searchParams.set('text',ar?'السلام عليكم، أود الاستفسار عن منتج: '+title:'Hello, I would like to ask about: '+title);
      return <article key={id} className="flex h-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-slate-50 text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100">
        <div className="flex aspect-[4/3] items-center justify-center bg-slate-200 dark:bg-slate-700">{p.image?<img src={p.image} alt={(ar?p.alt:p.alt_en)||title} className="h-full w-full object-contain" loading="lazy" decoding="async"/>:<Icon size={42} aria-hidden="true"/>}</div>
        <div className="flex flex-1 flex-col gap-2 p-4">
          <h3 className="break-words font-black">{title}</h3>
          {(ar?p.body:p.body_en||p.body)&&<p className="break-words text-sm">{ar?p.body:p.body_en||p.body}</p>}
          {p.sizes?.trim()&&<p className="text-sm">{ar?'المقاسات: ':'Sizes: '}{p.sizes}</p>}
          <strong className="text-lg tabular-nums">{money.format(parseShopPrice(p.price_bhd)!)}</strong>
          {demo||p.availability!=='available'?<span className="text-sm font-bold">{demo?(ar?'عرض تجريبي':'Sample only'):(ar?'غير متوفر حاليًا':'Currently unavailable')}</span>:<a className="mt-auto inline-flex min-h-11 items-center justify-center rounded-lg bg-red-800 px-3 text-sm font-bold text-white" target="_blank" rel="noopener noreferrer" href={query.href}>{ar?'استفسر أو اطلب عبر واتساب':'Ask or order via WhatsApp'}</a>}
        </div>
      </article>;
    })}</div>
  </section>;
}
export function AcademyShopDemo({lang}:{lang:Lang}) {return <AcademyShopCards items={demoShopProducts} lang={lang} demo/>;}
export function PublicAcademyShop({lang}:{lang:Lang}) {
  const [items,setItems]=useState<ShopRow[]>([]);
  useEffect(()=>{
    let mounted=true;
    void import('@/lib/site-content').then(({readPublishedShopProducts})=>readPublishedShopProducts()).then(items=>{if(mounted)setItems(items);}).catch(()=>{if(mounted)setItems([]);});
    return ()=>{mounted=false;};
  },[]);
  return <AcademyShopCards items={items} lang={lang}/>;
}