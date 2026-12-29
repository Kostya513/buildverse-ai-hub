import type { PurchaseOrder } from "./PurchaseOrder";

export interface CommercialContractLineTerms {
  rfqLineId: string; quoteLineId: string; requirementId: string; elementGlobalId: string;
  productId: string; offerId: string; offerRevisionRootId: string | null; offerRevisionNumber: number | null;
  quantity: number; unit: string; currency: string; unitPriceMinor: number;
  subtotalMinor: number; taxRatePercent: number; taxIncluded: boolean; taxMinor: number; totalMinor: number;
  leadTimeDays: number; deliveryRegion: string | null; deliveryTerms: string | null;
}
export interface CommercialContractTerms {
  calculation: "decimal_quantity_half_up_minor_units_v1"; currency: string;
  lines: CommercialContractLineTerms[]; subtotalMinor: number; taxMinor: number; totalMinor: number;
  requiredBeforeSignature: string[];
}
const fraction = (value: number, field: string, scale: number) => {
  if (!Number.isFinite(value) || value < 0) throw new Error(field + " must be a non-negative finite decimal");
  const raw=String(value); if (!/^\d+(?:\.\d+)?$/.test(raw)) throw new Error(field + " has unsupported decimal precision");
  const [whole,part=""]=raw.split("."); if(part.length>scale) throw new Error(field + " exceeds supported decimal precision");
  const denominator=10n**BigInt(part.length);
  return { numerator:BigInt(whole)*denominator+BigInt(part||"0"), denominator };
};
const roundHalfUp=(n:bigint,d:bigint)=>{if(d<=0n||n<0n)throw new Error("Commercial amount calculation is invalid");return(n*2n+d)/(2n*d);};
const safe=(n:bigint,label:string)=>{if(n>BigInt(Number.MAX_SAFE_INTEGER))throw new Error(label+" exceeds safe minor-unit range");return Number(n);};

/** Derives terms exclusively from the immutable approved PO, RFQ and supplier quote snapshots. */
export const deriveCommercialContractTerms=(order:PurchaseOrder):CommercialContractTerms=>{
  if(order.status!=="approved_pending_dispatch")throw new Error("Commercial terms require an approved purchase order");
  if(!/^[A-Z]{3}$/.test(order.currency))throw new Error("Purchase order currency must be an ISO 4217 code");
  if (order.rfqSnapshot.id !== order.rfqId || order.quoteSnapshot.id !== order.quoteId ||
      order.quoteSnapshot.rfqId !== order.rfqId || order.rfqSnapshot.supplierId !== order.supplierId ||
      order.quoteSnapshot.supplierId !== order.supplierId || order.rfqSnapshot.currency !== order.currency ||
      order.quoteSnapshot.currency !== order.currency) {
    throw new Error("Purchase order, RFQ and supplier quote identities or currencies do not agree");
  }
  const rfq=order.rfqSnapshot.lines, quotes=order.quoteSnapshot.lines;
  if(!Array.isArray(rfq)||!rfq.length||!Array.isArray(quotes)||!quotes.length)throw new Error("Approved purchase order must retain RFQ and supplier quote lines");
  const quoteByLine=new Map(quotes.map(q=>[q.rfqLineId,q]));
  const lines=rfq.map(line=>{
    if(!line.id)throw new Error("RFQ line identity is required for contract terms");
    const q=quoteByLine.get(line.id);
    if(!q)throw new Error("Supplier quote is missing an approved RFQ line");
    if (typeof q.id !== "string" || !q.id.trim() || typeof q.unit !== "string" || !q.unit.trim()) {
      throw new Error("Supplier quote line identity and unit are required");
    }
    if (!Number.isFinite(q.quantity) || q.quantity <= 0) throw new Error("Contract quantity must be positive and finite");
    if (!Number.isSafeInteger(q.unitPriceMinor) || q.unitPriceMinor < 0) {
      throw new Error("Contract unit price must be a non-negative safe integer");
    }
    if (typeof q.taxIncluded !== "boolean") throw new Error("Tax inclusion flag must be explicitly true or false");
    if (!Number.isSafeInteger(q.leadTimeDays) || q.leadTimeDays < 0) {
      throw new Error("Contract lead time must be a non-negative integer");
    }
    const qty=fraction(q.quantity,"Contract quantity",6), rate=fraction(q.taxRatePercent,"Tax rate",2);
    if(q.productId!==line.productId||q.quantity!==line.quantity||q.unit.trim().toLowerCase()!==line.unit.trim().toLowerCase()||order.quoteSnapshot.currency!==order.currency)
      throw new Error("Approved quote line no longer matches the RFQ commercial scope");
    if(rate.numerator>100n*rate.denominator)throw new Error("Contract tax rate exceeds 100 percent");
    const gross=roundHalfUp(BigInt(q.unitPriceMinor)*qty.numerator,qty.denominator);
    const rateBps=rate.numerator*100n;
    const tax=q.taxIncluded
      ? roundHalfUp(gross*rateBps,10000n*rate.denominator+rateBps)
      : roundHalfUp(gross*rateBps,10000n*rate.denominator);
    const subtotal=q.taxIncluded?gross-tax:gross;
    const offer=line.offerSnapshot;
    if (offer && (offer.offerId !== line.offerId || offer.supplierId !== order.supplierId ||
        offer.productId !== line.productId || offer.currency !== order.currency ||
        !Number.isSafeInteger(offer.revisionNumber) || offer.revisionNumber < 1 ||
        !Number.isSafeInteger(offer.priceMinor) || offer.priceMinor < 0 ||
        (offer.taxRatePercent !== null && (!Number.isFinite(offer.taxRatePercent) || offer.taxRatePercent < 0 || offer.taxRatePercent > 100)) ||
        (offer.leadTimeDays !== null && (!Number.isSafeInteger(offer.leadTimeDays) || offer.leadTimeDays < 0)))) {
      throw new Error("Pinned offer revision contains invalid or inconsistent commercial terms");
    }
    return {
      rfqLineId:line.id,quoteLineId:q.id,requirementId:line.requirementId,elementGlobalId:line.elementGlobalId,
      productId:line.productId,offerId:line.offerId,offerRevisionRootId:offer?.revisionRootOfferId??null,
      offerRevisionNumber:offer?.revisionNumber??null,quantity:q.quantity,unit:q.unit,currency:order.currency,
      unitPriceMinor:q.unitPriceMinor,subtotalMinor:safe(subtotal,"Line subtotal"),taxRatePercent:q.taxRatePercent,
      taxIncluded:q.taxIncluded,taxMinor:safe(tax,"Line tax"),totalMinor:safe(q.taxIncluded?gross:subtotal+tax,"Line total"),
      leadTimeDays:q.leadTimeDays,deliveryRegion:offer?.deliveryRegion??null,deliveryTerms:offer?.deliveryTerms??null,
    };
  });
  if(quotes.length!==rfq.length)throw new Error("Supplier quote contains lines outside the approved RFQ scope");
  const sum=(key:"subtotalMinor"|"taxMinor"|"totalMinor")=>safe(lines.reduce((n,l)=>n+BigInt(l[key]),0n),"Contract "+key);
  return {
    calculation:"decimal_quantity_half_up_minor_units_v1",currency:order.currency,lines,
    subtotalMinor:sum("subtotalMinor"),taxMinor:sum("taxMinor"),totalMinor:sum("totalMinor"),
    requiredBeforeSignature:["buyer_legal_identity_and_authority","supplier_legal_identity_and_current_verification",
      "delivery_address_and_acceptance_criteria","reviewed_payment_schedule",
      "governing_law_and_dispute_terms_or_explicitly_reviewed_exclusion","tax_treatment_review_against_contract_and_invoice"],
  };
};
