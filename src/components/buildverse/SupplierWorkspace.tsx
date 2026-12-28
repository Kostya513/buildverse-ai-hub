import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { getCurrentCsrfToken } from "@/hooks/useAuth";

type Supplier = { id:string; legalName:string; displayName:string };
type Entry = { entryId:string; supplierId:string; productId:string; supplierSku:string|null; catalogueStatus:"draft"|"published"|"withdrawn" };
type Offer = { id:string; supplierId:string; productId:string; revisionRootOfferId?:string; revisionOfOfferId?:string|null; revisionNumber?:number; revisionReason?:string|null; sourceType:string; sourceReference:string; observedAt:string; validUntil:string; priceMinor:number; currency:string; unit:string; taxRatePercent:number|null; taxIncluded:boolean; availability:string; leadTimeDays:number|null; deliveryRegion:string; deliveryTerms:string|null; verificationStatus:"unverified"|"supplier_confirmed"|"transaction_verified"; publicationStatus:"draft"|"published"|"withdrawn" };
const inputClass="w-full rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm text-foreground";
const buttonClass="rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-xs font-semibold text-foreground disabled:opacity-50";
const dateTimeLocal=(date:Date)=>{const local=new Date(date.getTime()-date.getTimezoneOffset()*60000);return local.toISOString().slice(0,16)};
const SupplierWorkspace=()=>{
 const [suppliers,setSuppliers]=useState<Supplier[]>([]);
 const [supplierId,setSupplierId]=useState("");
 const [entries,setEntries]=useState<Entry[]>([]);
 const [offers,setOffers]=useState<Offer[]>([]);
 const [loading,setLoading]=useState(true);
 const [busy,setBusy]=useState<string|null>(null);
 const [error,setError]=useState<string|null>(null);
 const [notice,setNotice]=useState<string|null>(null);
 const [productId,setProductId]=useState("");
 const [sourceReference,setSourceReference]=useState("");
 const [validUntil,setValidUntil]=useState(()=>dateTimeLocal(new Date(Date.now()+7*86400000)));
 const [priceMinor,setPriceMinor]=useState("");
 const [currency,setCurrency]=useState("EUR");
 const [unit,setUnit]=useState("piece");
 const [taxRate,setTaxRate]=useState("19");
 const [taxIncluded,setTaxIncluded]=useState(true);
 const [availability,setAvailability]=useState("in_stock");
 const [leadTimeDays,setLeadTimeDays]=useState("3");
 const [deliveryRegion,setDeliveryRegion]=useState("");
 const [revisionFor,setRevisionFor]=useState<string|null>(null);
 const [revisionReason,setRevisionReason]=useState("");
 const [revisionPriceMinor,setRevisionPriceMinor]=useState("");
 const [revisionSourceReference,setRevisionSourceReference]=useState("");
 const [revisionValidUntil,setRevisionValidUntil]=useState("");
 const idempotencyKeys=useRef(new Map<string,{fingerprint:string;key:string}>());
 const getIdempotencyKey=(operation:string,fingerprint:string)=>{const existing=idempotencyKeys.current.get(operation);if(existing?.fingerprint===fingerprint)return existing.key;const key=crypto.randomUUID();idempotencyKeys.current.set(operation,{fingerprint,key});return key;};
 const clearIdempotencyKey=(operation:string)=>{idempotencyKeys.current.delete(operation);};
 const publicationLabel=(status:Offer["publicationStatus"])=>status==="draft"?"Черновик":status==="published"?"Опубликовано":"Снято с публикации";
 const verificationLabel=(status:Offer["verificationStatus"])=>status==="unverified"?"Не подтверждено":status==="supplier_confirmed"?"Подтверждено поставщиком":"Независимо проверено";
 const request=useCallback(async<T,>(url:string,init:RequestInit={}):Promise<T>=>{
  const headers=new Headers(init.headers);headers.set("Accept","application/json");
  if(init.body)headers.set("Content-Type","application/json");
  if((init.method??"GET").toUpperCase()!=="GET"){
   const csrf=getCurrentCsrfToken();if(!csrf)throw Object.assign(new Error("CSRF token missing"),{status:403,code:"FORBIDDEN"});
   headers.set("x-csrf-token",csrf);
  }
  const response=await fetch(url,{...init,headers,credentials:"include",cache:"no-store"});
  if(!response.ok){let payload:{code?:string;message?:string}={};try{payload=await response.json()}catch{/* ignore non-JSON */}
   throw Object.assign(new Error(payload.message??"Supplier API request failed"),{status:response.status,code:payload.code});
  }
  return response.status===204?undefined as T:await response.json() as T;
 },[]);
 const showError=useCallback((cause:unknown)=>{const e=cause as {code?:string;status?:number};setError(e.code==="FORBIDDEN"?"Нет действующих полномочий для этой операции.":e.code==="SUPPLIER_CATALOGUE_PRODUCT_NOT_FOUND"?"Позиция не найдена или не опубликована в общем каталоге.":e.status===401?"Сессия завершена. Войдите снова.":"Операцию не удалось выполнить. Обновите данные и повторите попытку.");},[]);
 const refresh=useCallback(async(id:string)=>{const values=await Promise.all([request<Entry[]>("/api/v1/market/suppliers/"+encodeURIComponent(id)+"/catalogue-entries"),request<Offer[]>("/api/v1/market/suppliers/"+encodeURIComponent(id)+"/offers")]);setEntries(values[0]);setOffers(values[1]);setProductId(values[0].find(x=>x.catalogueStatus==="published")?.productId??"");},[request]);
 useEffect(()=>{let active=true;setLoading(true);void request<Supplier[]>("/api/v1/market/my-suppliers").then(items=>{if(active){setSuppliers(items);setSupplierId(items[0]?.id??"")}}).catch(cause=>{if(active)showError(cause)}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[request,showError]);
 useEffect(()=>{let active=true;if(!supplierId){setEntries([]);setOffers([]);return()=>{active=false}};setLoading(true);setError(null);void refresh(supplierId).catch(cause=>{if(active)showError(cause)}).finally(()=>{if(active)setLoading(false)});return()=>{active=false}},[supplierId,refresh,showError]);
 const createOffer=async(event:FormEvent<HTMLFormElement>)=>{
  event.preventDefault();if(!supplierId||!productId||busy)return;
  const price=Number(priceMinor);if(!Number.isSafeInteger(price)||price<0){setError("Цена должна быть целым числом в минимальных единицах валюты.");return}
  if(!sourceReference.trim()||!deliveryRegion.trim()||!validUntil){setError("Заполните источник, регион доставки и срок действия.");return}
  setBusy("create");setError(null);setNotice(null);
  const payload={productId:productId,sourceType:"manual_quote",sourceReference:sourceReference.trim(),validUntil:new Date(validUntil).toISOString(),priceMinor:price,currency:currency.toUpperCase(),unit:unit.trim(),taxRatePercent:taxRate===""?null:Number(taxRate),taxIncluded:taxIncluded,availability:availability,leadTimeDays:leadTimeDays===""?null:Number(leadTimeDays),deliveryRegion:deliveryRegion.trim(),deliveryTerms:null};const body=JSON.stringify(payload);
  try{await request("/api/v1/market/suppliers/"+encodeURIComponent(supplierId)+"/offers",{method:"POST",headers:{"Idempotency-Key":getIdempotencyKey("create:"+supplierId,body)},body});await refresh(supplierId);clearIdempotencyKey("create:"+supplierId);setSourceReference("");setPriceMinor("");setNotice("Черновик сохранён на сервере. Он ещё не подтверждён и не опубликован.")}
  catch(cause){showError(cause)}finally{setBusy(null)}
 };
 const createRevision=async(event:FormEvent<HTMLFormElement>,offer:Offer)=>{
  event.preventDefault();if(busy||!supplierId)return;
  const price=Number(revisionPriceMinor);if(!Number.isSafeInteger(price)||price<0){setError("Цена новой редакции должна быть целым числом в минимальных единицах валюты.");return}
  if(!revisionReason.trim()||!revisionSourceReference.trim()||!revisionValidUntil){setError("Укажите причину изменения, источник и срок действия новой редакции.");return}
  const payload={reason:revisionReason.trim(),sourceType:offer.sourceType,sourceReference:revisionSourceReference.trim(),validUntil:new Date(revisionValidUntil).toISOString(),priceMinor:price,currency:offer.currency,unit:offer.unit,taxRatePercent:offer.taxRatePercent,taxIncluded:offer.taxIncluded,availability:offer.availability,leadTimeDays:offer.leadTimeDays,deliveryRegion:offer.deliveryRegion,deliveryTerms:offer.deliveryTerms};
  const body=JSON.stringify(payload),operation="revision:"+supplierId+":"+offer.id;
  setBusy(offer.id+":revision");setError(null);setNotice(null);
  try{await request("/api/v1/market/suppliers/"+encodeURIComponent(supplierId)+"/offers/"+encodeURIComponent(offer.id)+"/revisions",{method:"POST",headers:{"Idempotency-Key":getIdempotencyKey(operation,body)},body});await refresh(supplierId);clearIdempotencyKey(operation);setRevisionFor(null);setRevisionReason("");setNotice("Новая редакция сохранена отдельной записью. Предыдущая редакция и её условия не перезаписаны.")}catch(cause){showError(cause)}finally{setBusy(null)}
 };
 const act=async(offer:Offer,action:"confirm"|"publish"|"withdraw")=>{
  if(busy)return;setBusy(offer.id+":"+action);setError(null);setNotice(null);
  try{await request("/api/v1/market/suppliers/"+encodeURIComponent(supplierId)+"/offers/"+encodeURIComponent(offer.id)+"/"+action,{method:"POST",headers:{"Idempotency-Key":getIdempotencyKey(supplierId+":"+offer.id+":"+action,"{}")},body:"{}"});await refresh(supplierId);clearIdempotencyKey(supplierId+":"+offer.id+":"+action);setNotice(action==="confirm"?"Подтверждение поставщика сохранено. Публикация ещё не выполнена.":action==="publish"?"Предложение опубликовано после серверной проверки.":"Предложение снято с публикации.")}
  catch(cause){showError(cause)}finally{setBusy(null)}
 };
 return <section className="glass-card rounded-2xl p-4 space-y-3" aria-labelledby="supplier-workspace-title">
  <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 id="supplier-workspace-title" className="text-sm font-bold text-foreground">Рабочее пространство поставщика</h3><p className="text-xs text-muted-foreground">Управление собственными предложениями в едином маркетплейсе.</p></div><span className="text-xs text-muted-foreground">{offers.filter(x=>x.publicationStatus==="draft").length} черновиков · {offers.filter(x=>x.publicationStatus==="published").length} опубликовано · {offers.filter(x=>x.publicationStatus==="withdrawn").length} снято</span></div>
  {loading&&<p role="status" className="text-xs text-muted-foreground">Загружаем компании и предложения…</p>}
  {!loading&&suppliers.length===0&&!error&&<p className="text-xs text-muted-foreground">Для учётной записи нет компаний с действующими коммерческими полномочиями.</p>}
  {suppliers.length>0&&<div className="space-y-3">
   <label className="block space-y-1 text-xs text-muted-foreground">Компания-поставщик<select className={inputClass} value={supplierId} onChange={e=>setSupplierId(e.target.value)}>{suppliers.map(s=><option key={s.id} value={s.id}>{s.displayName} · {s.legalName}</option>)}</select></label>
   <form onSubmit={createOffer} className="rounded-xl border border-white/10 p-3 space-y-2">
    <h4 className="text-xs font-semibold text-foreground">Создать черновик коммерческого предложения</h4>
    <label className="block space-y-1 text-xs text-muted-foreground">Опубликованная позиция каталога<select className={inputClass} value={productId} onChange={e=>setProductId(e.target.value)} required><option value="">Выберите позицию</option>{entries.filter(x=>x.catalogueStatus==="published").map(x=><option key={x.entryId} value={x.productId}>{x.productId}{x.supplierSku?" · SKU "+x.supplierSku:""}</option>)}</select></label>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
     <label className="block space-y-1 text-xs text-muted-foreground">Цена в минимальных единицах<input className={inputClass} type="number" min="0" step="1" value={priceMinor} onChange={e=>setPriceMinor(e.target.value)} required/></label>
     <label className="block space-y-1 text-xs text-muted-foreground">Валюта ISO 4217<input className={inputClass} value={currency} maxLength={3} onChange={e=>setCurrency(e.target.value.toUpperCase())} required/></label>
     <label className="block space-y-1 text-xs text-muted-foreground">Единица измерения<input className={inputClass} value={unit} onChange={e=>setUnit(e.target.value)} required/></label>
     <label className="block space-y-1 text-xs text-muted-foreground">НДС, %<input className={inputClass} type="number" min="0" max="100" step="0.01" value={taxRate} onChange={e=>setTaxRate(e.target.value)}/></label>
     <label className="block space-y-1 text-xs text-muted-foreground">Регион доставки<input className={inputClass} value={deliveryRegion} onChange={e=>setDeliveryRegion(e.target.value)} required/></label>
     <label className="block space-y-1 text-xs text-muted-foreground">Срок поставки, дней<input className={inputClass} type="number" min="0" step="1" value={leadTimeDays} onChange={e=>setLeadTimeDays(e.target.value)}/></label>
     <label className="block space-y-1 text-xs text-muted-foreground">Действует до<input className={inputClass} type="datetime-local" value={validUntil} onChange={e=>setValidUntil(e.target.value)} required/></label>
     <label className="block space-y-1 text-xs text-muted-foreground">Наличие<select className={inputClass} value={availability} onChange={e=>setAvailability(e.target.value)}><option value="in_stock">В наличии</option><option value="limited">Остаток ограничен</option><option value="on_order">Под заказ</option><option value="out_of_stock">Нет в наличии</option><option value="unknown">Не подтверждено</option></select></label>
    </div>
    <label className="block space-y-1 text-xs text-muted-foreground">Источник / номер документа<input className={inputClass} value={sourceReference} onChange={e=>setSourceReference(e.target.value)} required maxLength={1000}/></label>
    <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={taxIncluded} onChange={e=>setTaxIncluded(e.target.checked)}/>НДС включён в цену</label>
    <p className="text-[11px] text-muted-foreground">Цена задаётся в минимальных единицах валюты. Создание черновика не подтверждает подлинность источника и не публикует предложение.</p>
    <button className={buttonClass} type="submit" disabled={busy!==null||!entries.some(x=>x.productId===productId&&x.catalogueStatus==="published")}>{busy==="create"?"Сохраняем…":"Сохранить черновик"}</button>
   </form>
   <div className="space-y-2"><h4 className="text-xs font-semibold text-foreground">Предложения поставщика</h4>{offers.length===0&&<p className="text-xs text-muted-foreground">Предложений пока нет.</p>}
    {offers.map(offer=><article key={offer.id} className="rounded-xl border border-white/10 p-3 space-y-2">
     <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-semibold text-foreground">Товар {offer.productId} · {offer.priceMinor} {offer.currency}/{offer.unit}</p><span className="text-[11px] text-muted-foreground">{publicationLabel(offer.publicationStatus)} · {verificationLabel(offer.verificationStatus)}</span></div>
     <p className="text-[11px] text-muted-foreground">Наличие: {offer.availability} · регион: {offer.deliveryRegion} · действует до {new Date(offer.validUntil).toLocaleString()}</p>
     {offer.revisionNumber&&<p className="text-[11px] text-muted-foreground">Редакция {offer.revisionNumber}{offer.revisionOfOfferId?" · предыдущая: "+offer.revisionOfOfferId:" · корневая редакция"}{offer.revisionReason?" · причина: "+offer.revisionReason:""}</p>}
     {offer.verificationStatus==="unverified"&&<button type="button" className={buttonClass} disabled={busy!==null} onClick={()=>void act(offer,"confirm")}>{busy===offer.id+":confirm"?"Подтверждаем…":"Подтвердить условия поставщиком"}</button>}
     {offer.verificationStatus==="supplier_confirmed"&&offer.publicationStatus==="draft"&&<button type="button" className={buttonClass} disabled={busy!==null} onClick={()=>void act(offer,"publish")}>{busy===offer.id+":publish"?"Публикуем…":"Опубликовать предложение"}</button>}
     {offer.publicationStatus==="published"&&<><p className="text-xs text-emerald-300">Опубликовано в общем маркетплейсе.</p><button type="button" className={buttonClass} disabled={busy!==null} onClick={()=>void act(offer,"withdraw")}>{busy===offer.id+":withdraw"?"Снимаем…":"Снять с публикации"}</button></>}
     {offer.publicationStatus==="published"&&<button type="button" className={buttonClass} disabled={busy!==null} onClick={()=>{setRevisionFor(revisionFor===offer.id?null:offer.id);setRevisionReason("");setRevisionPriceMinor(String(offer.priceMinor));setRevisionSourceReference(offer.sourceReference);setRevisionValidUntil(dateTimeLocal(new Date(offer.validUntil)))}}>{revisionFor===offer.id?"Закрыть форму редакции":"Создать новую редакцию"}</button>}
     {revisionFor===offer.id&&<form className="rounded-lg border border-white/10 p-3 space-y-2" onSubmit={event=>void createRevision(event,offer)}>
      <p className="text-xs font-semibold text-foreground">Новая редакция предложения · предыдущая останется в истории</p>
      <label className="block space-y-1 text-xs text-muted-foreground">Причина изменения<textarea className={inputClass} value={revisionReason} onChange={event=>setRevisionReason(event.target.value)} minLength={1} maxLength={1000} required /></label>
      <label className="block space-y-1 text-xs text-muted-foreground">Новая цена в минимальных единицах<input className={inputClass} type="number" min="0" step="1" value={revisionPriceMinor} onChange={event=>setRevisionPriceMinor(event.target.value)} required /></label>
      <label className="block space-y-1 text-xs text-muted-foreground">Источник / номер документа<input className={inputClass} value={revisionSourceReference} onChange={event=>setRevisionSourceReference(event.target.value)} maxLength={1000} required /></label>
      <label className="block space-y-1 text-xs text-muted-foreground">Новый срок действия<input className={inputClass} type="datetime-local" value={revisionValidUntil} onChange={event=>setRevisionValidUntil(event.target.value)} required /></label>
      <p className="text-[11px] text-muted-foreground">В новой редакции сохраняются валюта, единица, налоговые условия, наличие и регион доставки исходного предложения. Новая редакция должна пройти подтверждение и публикацию заново.</p>
      <button className={buttonClass} type="submit" disabled={busy!==null}>{busy===offer.id+":revision"?"Сохраняем редакцию…":"Сохранить новую редакцию"}</button>
     </form>}{offer.publicationStatus==="withdrawn"&&<p className="text-xs text-muted-foreground">Снято с публикации. Запись сохранена в истории.</p>}
    </article>)}
   </div>
  </div>}
  {error&&<p role="alert" className="text-xs text-red-300">{error}</p>}
  {notice&&<p role="status" className="text-xs text-emerald-300">{notice}</p>}
 </section>;
};
export default SupplierWorkspace;
