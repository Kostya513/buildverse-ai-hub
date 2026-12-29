// @vitest-environment node
import {describe,expect,it} from "vitest";
import {deriveCommercialContractTerms} from "./CommercialContractTerms";
import type {PurchaseOrder} from "./PurchaseOrder";
const order:PurchaseOrder={
 id:"po-1",ownerId:"owner-1",projectId:"project-1",rfqId:"rfq-1",quoteId:"q1",supplierId:"supplier-1",currency:"EUR",
 status:"approved_pending_dispatch",approvedAt:"2026-12-29T10:00:00Z",approvedBy:"buyer-1",approvalRationale:"Human review",
 rfqSnapshot:{id:"rfq-1",ownerId:"owner-1",projectId:"project-1",supplierId:"supplier-1",currency:"EUR",status:"sent",
 createdAt:"2026-12-29T08:00:00Z",createdBy:"buyer-1",sentAt:"2026-12-29T09:00:00Z",notes:"",
 lines:[{id:"l1",requirementId:"r1",elementGlobalId:"0abcdefghijklmnopqrstu",productId:"p1",offerId:"o1",quantity:2.5,unit:"m2",
 unitPriceMinor:1000,currency:"EUR",supplierId:"supplier-1",offerSnapshot:{offerId:"o1",revisionRootOfferId:"root",revisionNumber:3,
 supplierId:"supplier-1",productId:"p1",sourceType:"manual_quote",sourceReference:"source",observedAt:"2026-12-29T07:00:00Z",
 validUntil:"2026-12-30T07:00:00Z",priceMinor:1000,currency:"EUR",unit:"m2",taxRatePercent:20,taxIncluded:false,
 availability:"in_stock",leadTimeDays:5,deliveryRegion:"DE-HE",deliveryTerms:"DAP",verificationStatus:"supplier_confirmed",
 evidenceUri:null,evidenceDocumentId:"e1",evidenceSha256:"a".repeat(64)}}]} as PurchaseOrder["rfqSnapshot"],
 quoteSnapshot:{id:"q1",rfqId:"rfq-1",supplierId:"supplier-1",currency:"EUR",sourceReference:"q-ref",
 issuedAt:"2026-12-29T09:10:00Z",receivedAt:"2026-12-29T09:20:00Z",validUntil:"2026-12-30T09:20:00Z",notes:"",
 lines:[{id:"ql1",rfqLineId:"l1",productId:"p1",quantity:2.5,unit:"m2",unitPriceMinor:1000,taxRatePercent:20,taxIncluded:false,leadTimeDays:5}]},
 assessmentSnapshot:{} as PurchaseOrder["assessmentSnapshot"],
};
describe("deriveCommercialContractTerms",()=>{
 it("uses decimal quantities, pinned offer revision and integer minor-unit tax",()=>{
  expect(deriveCommercialContractTerms(order)).toMatchObject({calculation:"decimal_quantity_half_up_minor_units_v1",currency:"EUR",
   subtotalMinor:2500,taxMinor:500,totalMinor:3000,lines:[{quantity:2.5,subtotalMinor:2500,taxMinor:500,totalMinor:3000,
   offerRevisionRootId:"root",offerRevisionNumber:3,deliveryRegion:"DE-HE",deliveryTerms:"DAP"}],
   requiredBeforeSignature:expect.arrayContaining(["buyer_legal_identity_and_authority","reviewed_payment_schedule"])});
 });
 it("extracts included tax without adding it twice",()=>{
  const x=structuredClone(order);x.quoteSnapshot.lines[0].taxIncluded=true;
  expect(deriveCommercialContractTerms(x)).toMatchObject({subtotalMinor:2083,taxMinor:417,totalMinor:2500});
  expect(deriveCommercialContractTerms(x).subtotalMinor+deriveCommercialContractTerms(x).taxMinor)
   .toBe(deriveCommercialContractTerms(x).totalMinor);
 });
 it("handles zero tax, 100 percent tax and half-up minor-unit rounding",()=>{
  const zeroTax=structuredClone(order);zeroTax.quoteSnapshot.lines[0].taxRatePercent=0;
  expect(deriveCommercialContractTerms(zeroTax)).toMatchObject({subtotalMinor:2500,taxMinor:0,totalMinor:2500});
  const maxTax=structuredClone(order);maxTax.quoteSnapshot.lines[0].taxRatePercent=100;
  expect(deriveCommercialContractTerms(maxTax)).toMatchObject({subtotalMinor:2500,taxMinor:2500,totalMinor:5000});
  const included=structuredClone(order);included.quoteSnapshot.lines[0].taxIncluded=true;
  included.quoteSnapshot.lines[0].unitPriceMinor=1;included.quoteSnapshot.lines[0].quantity=1.5;
  included.rfqSnapshot.lines[0].quantity=1.5;included.rfqSnapshot.lines[0].unitPriceMinor=1;
  included.quoteSnapshot.lines[0].taxRatePercent=100;
  expect(deriveCommercialContractTerms(included)).toMatchObject({subtotalMinor:1,taxMinor:1,totalMinor:2});
 });
 it("rejects quote scope mismatch and unsupported quantity precision",()=>{
  const x=structuredClone(order);x.quoteSnapshot.lines[0].productId="other";
  expect(()=>deriveCommercialContractTerms(x)).toThrow("matches the RFQ commercial scope");
  const y=structuredClone(order);y.rfqSnapshot.lines[0].quantity=0.0000001;y.quoteSnapshot.lines[0].quantity=0.0000001;
  expect(()=>deriveCommercialContractTerms(y)).toThrow("precision");
 });
 it("rejects negative or malformed commercial inputs before arithmetic",()=>{
  const negativePrice=structuredClone(order);negativePrice.quoteSnapshot.lines[0].unitPriceMinor=-1;
  expect(()=>deriveCommercialContractTerms(negativePrice)).toThrow("non-negative safe integer");
  const zeroQuantity=structuredClone(order);zeroQuantity.quoteSnapshot.lines[0].quantity=0;
  expect(()=>deriveCommercialContractTerms(zeroQuantity)).toThrow("positive and finite");
  const excessiveTax=structuredClone(order);excessiveTax.quoteSnapshot.lines[0].taxRatePercent=100.01;
  expect(()=>deriveCommercialContractTerms(excessiveTax)).toThrow("exceeds 100 percent");
  const negativeLead=structuredClone(order);negativeLead.quoteSnapshot.lines[0].leadTimeDays=-1;
  expect(()=>deriveCommercialContractTerms(negativeLead)).toThrow("non-negative integer");
  const malformedTaxFlag=structuredClone(order) as unknown as PurchaseOrder;
  (malformedTaxFlag.quoteSnapshot.lines[0] as unknown as {taxIncluded:unknown}).taxIncluded="false";
  expect(()=>deriveCommercialContractTerms(malformedTaxFlag)).toThrow("explicitly true or false");
 });
 it("rejects a purchase order whose RFQ and quote snapshots have inconsistent supplier identity",()=>{
  const x=structuredClone(order);x.quoteSnapshot.supplierId="another-supplier";
  expect(()=>deriveCommercialContractTerms(x)).toThrow("identities or currencies do not agree");
 });
 it("rejects unsafe totals and extra quote lines",()=>{
  const x=structuredClone(order);x.quoteSnapshot.lines[0].unitPriceMinor=Number.MAX_SAFE_INTEGER;
  expect(()=>deriveCommercialContractTerms(x)).toThrow("safe minor-unit range");
  const y=structuredClone(order);y.quoteSnapshot.lines.push({...y.quoteSnapshot.lines[0],id:"extra",rfqLineId:"unknown"});
  expect(()=>deriveCommercialContractTerms(y)).toThrow("outside the approved RFQ scope");
 });
});
