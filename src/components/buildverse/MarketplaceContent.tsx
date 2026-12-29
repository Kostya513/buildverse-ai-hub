import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Clock3, Package, Search, ShoppingCart, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getCurrentCsrfToken, useAuth } from "@/hooks/useAuth";
import { useAppStore } from "@/store/useAppStore";
import { HttpConstructionMarketRepository, MarketApiError } from "@/infrastructure/http/HttpConstructionMarketRepository";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "@/domain/market/ConstructionMarket";
import { matchMarketOffer } from "@/domain/market/MarketMatching";
import type { BimProductAssignment } from "@/domain/bim/BimProductAssignment";
import type { BimProductAssignmentAuditEvent } from "@/application/ports/BimProductAssignmentReviewRepository";
import type { ProcurementRequest } from "@/domain/market/ProcurementRequest";
import { HttpBimMarketDecisionRepository, BimMarketDecisionApiError, type PurchaseOrderDeliveryRouteOption, type PurchaseOrderDispatchSummary } from "@/infrastructure/http/HttpBimMarketDecisionRepository";
import type { SupplierQuoteAssessmentRecord } from "@/application/ports/SupplierQuoteRepository";
import type { PurchaseOrder } from "@/domain/market/PurchaseOrder";
import type { CommercialContract } from "@/domain/market/CommercialContract";
import SupplierWorkspace from "@/components/buildverse/SupplierWorkspace";

const availabilityLabel: Record<MarketOffer["availability"], string> = {
  in_stock: "В наличии", limited: "Остаток ограничен", on_order: "Под заказ",
  out_of_stock: "Нет в наличии", unknown: "Наличие не подтверждено",
};
const money = (minor: number, currency: string): string => {
  const digits = new Intl.NumberFormat(undefined, { style: "currency", currency }).resolvedOptions().maximumFractionDigits;
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(minor / (10 ** digits));
};
const MarketOfferCard = ({ offer, supplier }: { offer: MarketOffer; supplier?: Supplier }) => (
  <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-1">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm font-semibold text-foreground">{supplier?.displayName ?? "Поставщик не найден в справочнике"}</span>
      <span className="text-sm font-bold text-primary">{money(offer.priceMinor, offer.currency)} / {offer.unit}</span>
    </div>
    <p className="text-xs text-muted-foreground">{availabilityLabel[offer.availability]} · {offer.deliveryRegion} · {offer.leadTimeDays === null ? "Срок поставки не указан" : `Срок: ${offer.leadTimeDays} дн.`}</p>
    <p className="text-[11px] text-muted-foreground">НДС: {offer.taxRatePercent === null ? "не указан" : `${offer.taxRatePercent}%`} · {offer.taxIncluded ? "включён в цену" : "не включён в цену"}</p>
    <p className="text-[11px] text-muted-foreground">Источник: {offer.sourceType} · наблюдалось: {new Date(offer.observedAt).toLocaleString()}{offer.validUntil ? ` · действительно до: ${new Date(offer.validUntil).toLocaleString()}` : " · срок действия не установлен"}</p>
    <p className="text-[11px] text-muted-foreground">Подтверждение предложения: {offer.verificationStatus} · источник: {offer.sourceReference}</p>
    <p className="text-[11px] text-muted-foreground">Доказательство: {offer.evidenceDocumentId ? `документ ${offer.evidenceDocumentId}` : offer.evidenceSha256 ? `SHA-256 ${offer.evidenceSha256.slice(0, 16)}…` : offer.evidenceUri ? "ссылка на подтверждение зарегистрирована" : "не указано"}</p>
  </div>
);
const requirementStatus: Record<BimMaterialRequirement["status"], string> = {
  draft: "Ожидает согласования", review: "На рассмотрении", approved: "Согласовано",
  rejected: "Отклонено", procurement: "В закупке", fulfilled: "Обеспечено", cancelled: "Отменено",
};
const MarketplaceContent = () => {
  const { user } = useAuth();
  const activeProjectId = useAppStore((state) => state.activeProject.id);
  const [query, setQuery] = useState("");
  const [products, setProducts] = useState<ConstructionProduct[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [region, setRegion] = useState("");
  const [offersByProduct, setOffersByProduct] = useState<Record<string, MarketOffer[]>>({});
  const [loadingProduct, setLoadingProduct] = useState<string | null>(null);
  const [offerErrors, setOfferErrors] = useState<Record<string, string>>({});
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [requirements, setRequirements] = useState<BimMaterialRequirement[]>([]);
  const [requirementsLoading, setRequirementsLoading] = useState(false);
  const [requirementsError, setRequirementsError] = useState<string | null>(null);
  const [reviewingRequirement, setReviewingRequirement] = useState<string | null>(null);
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [reviewErrors, setReviewErrors] = useState<Record<string, string>>({});
  const [assignments, setAssignments] = useState<BimProductAssignment[]>([]);
  const [assignmentsLoading, setAssignmentsLoading] = useState(false);
  const [assignmentBusy, setAssignmentBusy] = useState<string | null>(null);
  const [assignmentErrors, setAssignmentErrors] = useState<Record<string, string>>({});
  const [auditByAssignment, setAuditByAssignment] = useState<Record<string, BimProductAssignmentAuditEvent[]>>({});
  const [rfqDrafts, setRfqDrafts] = useState<ProcurementRequest[]>([]);
  const [rfqLoading, setRfqLoading] = useState(false);
  const [supplierQuotesByRfq, setSupplierQuotesByRfq] = useState<Record<string, SupplierQuoteAssessmentRecord[]>>({});
  const [quoteListErrors, setQuoteListErrors] = useState<Record<string, string>>({});
  const [rfqBusy, setRfqBusy] = useState<string | null>(null);
  const [rfqError, setRfqError] = useState<string | null>(null);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [commercialContracts, setCommercialContracts] = useState<CommercialContract[]>([]);
  const [contractBusy, setContractBusy] = useState<string | null>(null);
  const [contractError, setContractError] = useState<string | null>(null);
  const [purchaseOrderError, setPurchaseOrderError] = useState<string | null>(null);
  const [approvalRationales, setApprovalRationales] = useState<Record<string, string>>({});
  const [approvalErrors, setApprovalErrors] = useState<Record<string, string>>({});
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const [purchaseOrderDispatches, setPurchaseOrderDispatches] = useState<PurchaseOrderDispatchSummary[]>([]);
  const [deliveryRoutesByOrder, setDeliveryRoutesByOrder] = useState<Record<string, PurchaseOrderDeliveryRouteOption[]>>({});
  const [selectedDeliveryRouteByOrder, setSelectedDeliveryRouteByOrder] = useState<Record<string, string>>({});
  const [deliveryRouteLoading, setDeliveryRouteLoading] = useState<string | null>(null);
  const [deliveryRouteErrors, setDeliveryRouteErrors] = useState<Record<string, string>>({});
  const [dispatchBusy, setDispatchBusy] = useState<string | null>(null);
  const [dispatchErrors, setDispatchErrors] = useState<Record<string, string>>({});
  const repository = new HttpConstructionMarketRepository({ csrfTokenProvider: getCurrentCsrfToken });
  const decisions = new HttpBimMarketDecisionRepository({ csrfTokenProvider: getCurrentCsrfToken });
  useEffect(() => {
    let current = true;
    if (!activeProjectId || !user?.id) {
      setRequirements([]);
      setRequirementsError(null);
      setRequirementsLoading(false);
      return () => { current = false; };
    }
    setRequirementsLoading(true);
    setRequirementsError(null);
    void repository.listRequirements(user.id, activeProjectId)
      .then((items) => { if (current) setRequirements(items); })
      .catch(() => { if (current) setRequirementsError("Не удалось загрузить BIM-потребности активного проекта."); })
      .finally(() => { if (current) setRequirementsLoading(false); });
    return () => { current = false; };
  }, [activeProjectId, user?.id]);
  useEffect(() => {
    let current = true;
    if (!activeProjectId || !user?.id) {
      setAssignments([]);
      return () => { current = false; };
    }
    setAssignmentsLoading(true);
    void decisions.listAssignments(activeProjectId)
      .then((items) => { if (current) setAssignments(items); })
      .catch(() => { if (current) setAssignmentErrors((state) => ({ ...state, list: "Не удалось загрузить назначения BIM-проекта." })); })
      .finally(() => { if (current) setAssignmentsLoading(false); });
    return () => { current = false; };
  }, [activeProjectId, user?.id]);
  useEffect(() => {
    let current = true;
    if (!activeProjectId || !user?.id) {
      setRfqDrafts([]);
      setSupplierQuotesByRfq({});
      setPurchaseOrders([]);
      setPurchaseOrderDispatches([]);
      setDeliveryRoutesByOrder({});
      setSelectedDeliveryRouteByOrder({});
      setPurchaseOrderError(null);
      setRfqError(null);
      setRfqLoading(false);
      return () => { current = false; };
    }
    setRfqLoading(true);
    setRfqError(null);
    setPurchaseOrderError(null);
    void decisions.listPurchaseOrders(activeProjectId)
      .then((orders) => { if (current) setPurchaseOrders(orders); })
      .catch(() => { if (current) setPurchaseOrderError("Не удалось восстановить согласованные заказы проекта."); });
    void decisions.listPurchaseOrderDispatches(activeProjectId)
      .then((dispatches) => { if (current) setPurchaseOrderDispatches(dispatches); })
      .catch(() => { if (current) setPurchaseOrderError("Не удалось восстановить статусы отправки заказов проекта."); });
    void decisions.listProcurementRequests(activeProjectId)
      .then(async (drafts) => {
        if (!current) return;
        setRfqDrafts(drafts);
        const quoteResults = await Promise.all(drafts.map(async (draft) => {
          try { return [draft.id, await decisions.listSupplierQuotes(activeProjectId, draft.id)] as const; }
          catch { return [draft.id, null] as const; }
        }));
        if (!current) return;
        setSupplierQuotesByRfq(Object.fromEntries(quoteResults.filter((entry): entry is readonly [string, SupplierQuoteAssessmentRecord[]] => entry[1] !== null)));
        setQuoteListErrors(Object.fromEntries(quoteResults.filter((entry) => entry[1] === null).map(([id]) => [id, "Не удалось восстановить предложения поставщиков."])));
      })
      .catch(() => { if (current) setRfqError("Не удалось восстановить закупочные запросы активного проекта с сервера."); })
      .finally(() => { if (current) setRfqLoading(false); });
    return () => { current = false; };
  }, [activeProjectId, user?.id]);
  const createAssignmentProposal = async (requirement: BimMaterialRequirement, product: ConstructionProduct, offer: MarketOffer, supplier?: Supplier) => {
    if (!activeProjectId || !region.trim() || !user?.id || assignmentBusy) return;
    const match = matchMarketOffer(requirement, product, offer, supplier ?? null, {
      region: region.trim(), currency: offer.currency, now: new Date().toISOString(),
    });
    if (match.status !== "compatible") return;
    const key = `${requirement.id}:${offer.id}`;
    setAssignmentBusy(key);
    setAssignmentErrors((state) => ({ ...state, [key]: "" }));
    try {
      const created = await decisions.proposeAssignment({
        projectId: activeProjectId, requirementId: requirement.id, productId: product.id,
        offerId: offer.id, region: region.trim(), currency: offer.currency,
      });
      setAssignments((items) => [created, ...items.filter((item) => item.id !== created.id)]);
    } catch (cause) {
      setAssignmentErrors((state) => ({ ...state, [key]: cause instanceof BimMarketDecisionApiError && cause.status === 409
        ? "Сервер не подтвердил полную совместимость или предложение уже изменилось. Обновите данные."
        : cause instanceof BimMarketDecisionApiError && cause.status === 403
          ? "Недостаточно прав для создания назначения."
          : "Не удалось создать назначение. Проверьте технические документы и актуальность предложения." }));
    } finally { setAssignmentBusy(null); }
  };
  const reviewAssignment = async (assignmentId: string, decision: "approved" | "rejected", reason?: string) => {
    if (!activeProjectId || assignmentBusy) return;
    const key = `review:${assignmentId}`;
    setAssignmentBusy(key);
    try {
      const updated = await decisions.reviewAssignment({ projectId: activeProjectId, assignmentId, decision, reason });
      setAssignments((items) => items.map((item) => item.id === assignmentId ? updated : item));
      const events = await decisions.listAuditEvents(activeProjectId, assignmentId);
      setAuditByAssignment((state) => ({ ...state, [assignmentId]: events }));
    } catch (cause) {
      setAssignmentErrors((state) => ({ ...state, [assignmentId]: cause instanceof BimMarketDecisionApiError && cause.status === 403
        ? "Недостаточно прав для согласования назначения."
        : cause instanceof BimMarketDecisionApiError && cause.status === 409
          ? "Назначение уже изменено другим участником. Обновите список."
          : "Не удалось сохранить решение и получить аудит." }));
    } finally { setAssignmentBusy(null); }
  };
  const loadAssignmentAudit = async (assignmentId: string) => {
    if (!activeProjectId) return;
    try {
      const events = await decisions.listAuditEvents(activeProjectId, assignmentId);
      setAuditByAssignment((state) => ({ ...state, [assignmentId]: events }));
    } catch {
      setAssignmentErrors((state) => ({ ...state, [assignmentId]: "Не удалось загрузить журнал решений." }));
    }
  };
  const loadSupplierQuotes = async (rfqId: string) => {
    if (!activeProjectId) return;
    setQuoteListErrors((state) => ({ ...state, [rfqId]: "" }));
    try {
      const quotes = await decisions.listSupplierQuotes(activeProjectId, rfqId);
      setSupplierQuotesByRfq((state) => ({ ...state, [rfqId]: quotes }));
    } catch (cause) {
      setQuoteListErrors((state) => ({ ...state, [rfqId]: cause instanceof BimMarketDecisionApiError && cause.status === 403
        ? "Нет доступа к предложениям этого проекта."
        : "Не удалось загрузить сохранённые предложения поставщиков." }));
    }
  };

  const approveSupplierQuote = async (rfqId: string, entry: SupplierQuoteAssessmentRecord) => {
    if (!activeProjectId || approvalBusy) return;
    const rationale = approvalRationales[entry.quote.id]?.trim() ?? "";
    if (rationale.length < 20) {
      setApprovalErrors((state) => ({ ...state, [entry.quote.id]: "Укажите обоснование не короче 20 символов." }));
      return;
    }
    if (entry.assessment.status === "rejected" || entry.assessment.blockers.length > 0 ||
        Date.parse(entry.quote.validUntil) < Date.now()) {
      setApprovalErrors((state) => ({ ...state, [entry.quote.id]: "Предложение отклонено, заблокировано или просрочено. Согласование невозможно." }));
      return;
    }
    setApprovalBusy(entry.quote.id);
    setApprovalErrors((state) => ({ ...state, [entry.quote.id]: "" }));
    try {
      const order = await decisions.approveSupplierQuote({
        projectId: activeProjectId, rfqId, quoteId: entry.quote.id, rationale,
        idempotencyKey: entry.quote.id,
      });
      setPurchaseOrders((items) => [order, ...items.filter((item) => item.id !== order.id)]);
    } catch (cause) {
      setApprovalErrors((state) => ({ ...state, [entry.quote.id]:
        cause instanceof BimMarketDecisionApiError && cause.status === 403
          ? "Недостаточно прав: согласование доступно владельцу или администратору проекта."
          : cause instanceof BimMarketDecisionApiError && cause.status === 409
            ? "Предложение уже согласовано или условия изменились. Обновите данные проекта."
            : "Не удалось сохранить внутреннее согласование заказа." }));
    } finally { setApprovalBusy(null); }
  };

  const createCommercialContract = async (order: PurchaseOrder) => {
    if (!activeProjectId || contractBusy) return;
    setContractBusy(order.id);
    setContractError(null);
    try {
      const contract = await decisions.createCommercialContractDraft({
        projectId: activeProjectId, purchaseOrderId: order.id,
        idempotencyKey: `commercial-contract:${order.id}:draft:v1`,
      });
      setCommercialContracts((items) => [contract, ...items.filter((item) => item.id !== contract.id)]);
    } catch (error) {
      setContractError(error instanceof Error ? error.message : "Не удалось создать договорный черновик.");
    } finally { setContractBusy(null); }
  };

  const loadPurchaseOrderDeliveryRoutes = async (order: PurchaseOrder) => {
    if (!activeProjectId || deliveryRouteLoading) return;
    setDeliveryRouteLoading(order.id);
    setDeliveryRouteErrors((state) => ({ ...state, [order.id]: "" }));
    try {
      const routes = await decisions.listPurchaseOrderDeliveryRoutes(activeProjectId, order.id);
      setDeliveryRoutesByOrder((state) => ({ ...state, [order.id]: routes }));
      setSelectedDeliveryRouteByOrder((state) => ({ ...state, [order.id]: "" }));
      if (routes.length === 0) setDeliveryRouteErrors((state) => ({
        ...state, [order.id]: "Для поставщика нет действующих проверенных маршрутов. Отправка недоступна.",
      }));
    } catch (cause) {
      setDeliveryRouteErrors((state) => ({ ...state, [order.id]:
        cause instanceof BimMarketDecisionApiError && cause.status === 403
          ? "У вас нет доступа к маршрутам этого проекта."
          : "Не удалось получить проверенные маршруты поставщика." }));
    } finally { setDeliveryRouteLoading(null); }
  };

  const dispatchPurchaseOrder = async (order: PurchaseOrder) => {
    if (!activeProjectId || dispatchBusy) return;
    const routeId = selectedDeliveryRouteByOrder[order.id];
    if (!routeId) {
      setDispatchErrors((state) => ({ ...state, [order.id]: "Выберите проверенный маршрут поставщика." }));
      return;
    }
    setDispatchBusy(order.id);
    setDispatchErrors((state) => ({ ...state, [order.id]: "" }));
    try {
      await decisions.dispatchPurchaseOrder({
        projectId: activeProjectId, purchaseOrderId: order.id, routeId,
        idempotencyKey: order.id,
      });
      const dispatches = await decisions.listPurchaseOrderDispatches(activeProjectId);
      setPurchaseOrderDispatches(dispatches);
    } catch (cause) {
      setDispatchErrors((state) => ({ ...state, [order.id]:
        cause instanceof BimMarketDecisionApiError && cause.status === 403
          ? "Недостаточно прав для постановки заказа в очередь."
          : cause instanceof BimMarketDecisionApiError && cause.status === 409
            ? "Заказ или маршрут изменился. Обновите состояние проекта перед повторной попыткой."
            : "Не удалось поставить заказ в очередь. Проверьте маршрут и доступность API." }));
    } finally { setDispatchBusy(null); }
  };

  const createRfqDraft = async (assignment: BimProductAssignment) => {
    if (!activeProjectId || !region.trim() || rfqBusy) return;
    const key = assignment.id;
    setRfqBusy(key); setRfqError(null);
    try {
      const draft = await decisions.createRfqDraft({
        projectId: activeProjectId, assignmentIds: [assignment.id],
        region: region.trim(), currency: assignment.currency,
        notes: "Черновик RFQ сформирован из согласованного BIM-назначения. Отправка не выполнялась.",
      });
      setRfqDrafts((items) => [draft, ...items]);
    } catch (cause) {
      setRfqError(cause instanceof BimMarketDecisionApiError && cause.status === 409
        ? "Коммерческие условия изменились или предложение больше не действует. Требуется повторная проверка и согласование."
        : "Не удалось создать черновик RFQ. Проверьте права и актуальность назначения.");
    } finally { setRfqBusy(null); }
  };
  const reviewRequirement = async (requirementId: string, decision: "approved" | "rejected") => {
    const reason = rejectionReasons[requirementId]?.trim();
    if (decision === "rejected" && !reason) {
      setReviewErrors((state) => ({ ...state, [requirementId]: "Укажите причину отклонения." }));
      return;
    }
    if (!user?.id || reviewingRequirement) return;
    setReviewingRequirement(requirementId);
    setReviewErrors((state) => ({ ...state, [requirementId]: "" }));
    try {
      const updated = await repository.reviewRequirement(requirementId, user.id, decision, reason);
      setRequirements((items) => items.map((item) => item.id === updated.id ? updated : item));
    } catch (cause) {
      setReviewErrors((state) => ({
        ...state,
        [requirementId]: cause instanceof MarketApiError && cause.status === 403
          ? "Недостаточно прав для согласования этой потребности."
          : cause instanceof MarketApiError && cause.status === 409
            ? "Потребность уже была рассмотрена. Обновите список."
            : "Не удалось сохранить решение. Проверьте соединение и права доступа.",
      }));
    } finally { setReviewingRequirement(null); }
  };
  const search = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (query.trim().length < 2 || loading) return;
    setLoading(true); setError(null); setProducts([]); setOffersByProduct({}); setOfferErrors({}); setSearched(true);
    try { setProducts(await repository.searchProducts(query.trim())); }
    catch (cause) {
      setError(cause instanceof MarketApiError && cause.status === 401
        ? "Для доступа к строительному рынку необходимо войти в BUILDVERSE."
        : "Не удалось получить каталог с сервера. Повторите запрос позже.");
    } finally { setLoading(false); }
  };
  const loadOffers = async (productId: string) => {
    if (!region.trim() || loadingProduct) return;
    setLoadingProduct(productId); setOfferErrors((current) => ({ ...current, [productId]: "" }));
    try {
      const [offers, supplierList] = await Promise.all([
        repository.listOffers(productId, region.trim()),
        suppliers.length ? Promise.resolve(suppliers) : repository.listSuppliers(region.trim()),
      ]);
      setOffersByProduct((current) => ({ ...current, [productId]: offers }));
      if (!suppliers.length) setSuppliers(supplierList);
    } catch { setOfferErrors((current) => ({ ...current, [productId]: "Не удалось загрузить предложения для указанного региона." })); }
    finally { setLoadingProduct(null); }
  };
  const supplierById = new Map(suppliers.map((supplier) => [supplier.id, supplier]));
  return (
    <div className="space-y-4 animate-fade-in">
      <SupplierWorkspace />
      <section className="glass-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-bold text-foreground">Согласованные заказы проекта</h3><span className="text-xs text-muted-foreground">{purchaseOrders.length}</span></div>
        <p className="text-xs text-muted-foreground">Это внутренние утверждения заказов. Они ещё не отправлены поставщикам и не означают принятие заказа, оплату или поставку.</p>
        {purchaseOrderError && <p role="alert" className="text-xs text-red-300">{purchaseOrderError}</p>}
        {contractError && <p role="alert" className="text-xs text-red-300">{contractError}</p>}
        {purchaseOrders.map((order) => {
          const dispatch = purchaseOrderDispatches.find((item) => item.purchaseOrderId === order.id);
          const routes = deliveryRoutesByOrder[order.id];
          const dispatchLabel: Record<PurchaseOrderDispatchSummary["state"], string> = {
            queued: "В очереди на отправку",
            processing: "Выполняется передача через канал поставщика",
            delivery_unknown: "Результат передачи не подтверждён — повторная отправка заблокирована",
            delivered: "Передача сообщения подтверждена транспортным каналом; принятие заказа поставщиком не подтверждено",
            permanent_failed: "Постоянная ошибка отправки — требуется разбор",
          };
          return <article key={order.id} className="rounded-lg border border-white/10 p-3 text-xs space-y-2">
            <p className="font-semibold text-foreground">Заказ {order.id} · RFQ {order.rfqId}</p>
            <p className="text-muted-foreground">Поставщик: {order.supplierId} · {order.currency} · статус: {order.status}</p>
            <p className="text-muted-foreground">Согласован: {new Date(order.approvedAt).toLocaleString()} · пользователь: {order.approvedBy}</p>
            <p className="text-muted-foreground">Обоснование: {order.approvalRationale}</p>
            {(() => {
              const contract = commercialContracts.find((item) => item.purchaseOrderId === order.id);
              return contract ? (
                <div className="rounded-md border border-white/10 bg-white/[0.03] p-2 space-y-1">
                  <p className="font-semibold text-foreground">Договор {contract.id} · версия {contract.currentVersion} · {contract.status}</p>
                  <p className="text-muted-foreground">SHA-256 снимка: {contract.version.snapshotSha256}</p>
                  <p className="text-amber-300">Черновик договора не подписан и не означает исполнения заказа.</p>
                </div>
              ) : (
                <Button type="button" size="sm" variant="outline" disabled={contractBusy !== null || order.status !== "approved_pending_dispatch"}
                  onClick={() => void createCommercialContract(order)}>
                  {contractBusy === order.id ? "Создаём договор…" : "Создать черновик договора"}
                </Button>
              );
            })()}
            {dispatch ? (
              <div className="space-y-1">
                <p className={dispatch.state === "delivery_unknown" || dispatch.state === "permanent_failed" ? "text-amber-300" : "text-emerald-300"}>
                  {dispatchLabel[dispatch.state]}
                </p>
                <p className="text-muted-foreground">Канал: {dispatch.channel} · маршрут: {dispatch.routeId} · создано: {new Date(dispatch.requestedAt).toLocaleString()}</p>
              </div>
            ) : (
              <div className="space-y-2 border-t border-white/10 pt-2">
                <p className="text-amber-300">Внутренне согласован. Поставщику ещё не отправлен.</p>
                <Button type="button" size="sm" variant="outline" disabled={deliveryRouteLoading !== null}
                  onClick={() => void loadPurchaseOrderDeliveryRoutes(order)}>
                  {deliveryRouteLoading === order.id ? "Загружаем маршруты…" : "Показать проверенные маршруты"}
                </Button>
                {routes && routes.length > 0 && (
                  <div className="space-y-1">
                    <label className="block text-muted-foreground" htmlFor={`purchase-order-route-${order.id}`}>Маршрут поставщика</label>
                    <select id={`purchase-order-route-${order.id}`} aria-label={`Маршрут поставщика для заказа ${order.id}`}
                      className="w-full rounded-md border border-white/10 bg-background px-3 py-2 text-foreground"
                      value={selectedDeliveryRouteByOrder[order.id] ?? ""}
                      onChange={(event) => setSelectedDeliveryRouteByOrder((state) => ({ ...state, [order.id]: event.target.value }))}>
                      <option value="">Выберите проверенный маршрут</option>
                      {routes.map((route) => <option key={route.routeId} value={route.routeId}>
                        {route.channel} · проверен {new Date(route.verifiedAt).toLocaleString()}
                        {route.validUntil ? ` · действует до ${new Date(route.validUntil).toLocaleString()}` : ""}
                      </option>)}
                    </select>
                    <Button type="button" size="sm" disabled={!selectedDeliveryRouteByOrder[order.id] || dispatchBusy !== null}
                      onClick={() => void dispatchPurchaseOrder(order)}>
                      {dispatchBusy === order.id ? "Ставим в очередь…" : "Поставить заказ в очередь"}
                    </Button>
                  </div>
                )}
                {deliveryRouteErrors[order.id] && <p role="alert" className="text-amber-300">{deliveryRouteErrors[order.id]}</p>}
                {dispatchErrors[order.id] && <p role="alert" className="text-red-300">{dispatchErrors[order.id]}</p>}
              </div>
            )}
          </article>;
        })}
        {purchaseOrders.length === 0 && !purchaseOrderError && <p className="text-xs text-muted-foreground">Сохранённых согласованных заказов пока нет.</p>}
      </section>
      
      <div className="glass-card rounded-2xl p-5 space-y-3">
        <div className="flex items-center gap-2"><ShoppingCart className="w-5 h-5 text-primary" /><h3 className="text-base font-bold text-foreground">Единый строительный рынок BUILDVERSE</h3></div>
        <p className="text-sm text-muted-foreground leading-relaxed">Каталог товаров и предложений загружается из общего серверного рынка BUILDVERSE. Данные о цене, наличии и поставке показываются вместе с источником и временем наблюдения.</p>
        <form onSubmit={(event) => void search(event)} className="flex flex-col sm:flex-row gap-2">
          <Input aria-label="Поиск товаров" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Например, бетон C30/37" className="bg-white/5 border-white/10 text-foreground" />
          <Button type="submit" disabled={loading || query.trim().length < 2} className="shrink-0"><Search className="w-4 h-4 mr-2" />{loading ? "Ищем…" : "Найти товары"}</Button>
        </form>
        <div className="space-y-1"><label htmlFor="market-region" className="text-xs text-muted-foreground">Регион доставки для просмотра предложений</label><Input id="market-region" value={region} onChange={(event) => setRegion(event.target.value)} placeholder="Укажите регион доставки (например, DE-HE)" className="bg-white/5 border-white/10 text-foreground" /></div>
      </div>
      {error && <div role="alert" className="glass-card rounded-xl border border-red-500/30 p-4 text-sm text-red-300">{error}</div>}
      {loading && <div role="status" className="glass-card rounded-xl p-4 text-sm text-muted-foreground">Получаем товары из серверного каталога…</div>}
      {searched && !loading && !error && products.length === 0 && <div className="glass-card rounded-xl p-5 text-sm text-muted-foreground">По этому запросу опубликованные товары не найдены.</div>}
      <section className="glass-card rounded-2xl p-4 space-y-3" aria-labelledby="bim-market-requirements">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 id="bim-market-requirements" className="text-sm font-bold text-foreground">Потребности BIM-проекта</h3>
            <p className="text-xs text-muted-foreground">Согласование выполняет уполномоченный участник проекта. СтройМакс не утверждает потребности вместо пользователя.</p>
          </div>
          <span className="text-xs text-muted-foreground">{requirements.length}</span>
        </div>
        {!activeProjectId && <p className="text-xs text-muted-foreground">Выберите проект, чтобы увидеть его BIM-потребности.</p>}
        {activeProjectId && !user?.id && <p className="text-xs text-muted-foreground">Войдите в BUILDVERSE для просмотра проектных потребностей.</p>}
        {requirementsLoading && <p role="status" className="text-xs text-muted-foreground">Загружаем потребности проекта…</p>}
        {requirementsError && <p role="alert" className="text-xs text-red-300">{requirementsError}</p>}
        {!requirementsLoading && activeProjectId && user?.id && !requirementsError && requirements.length === 0 &&
          <p className="text-xs text-muted-foreground">В активном проекте пока нет сохранённых BIM-потребностей.</p>}
        {requirements.map((requirement) => (
          <article key={requirement.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-foreground">{requirement.productCategory}</p>
              <span className="text-xs text-muted-foreground">{requirementStatus[requirement.status]}</span>
            </div>
            <p className="text-xs text-muted-foreground">IFC: {requirement.elementGlobalId} · Объём: {requirement.quantity} {requirement.unit}</p>
            <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
              {Object.entries(requirement.specification).map(([key, value]) => <span key={key}>{key}: {String(value)}</span>)}
            </div>
            {requirement.status === "approved" && region.trim() && products.map((product) =>
              product.category.trim().toLowerCase() === requirement.productCategory.trim().toLowerCase() &&
              (offersByProduct[product.id] ?? []).map((offer) => {
                const supplier = supplierById.get(offer.supplierId);
                const match = matchMarketOffer(requirement, product, offer, supplier ?? null, {
                  region: region.trim(), currency: offer.currency, now: new Date().toISOString(),
                });
                const key = `${requirement.id}:${offer.id}`;
                const alreadyProposed = assignments.some((item) => item.requirementId === requirement.id && item.marketOfferId === offer.id);
                return <div key={key} className="rounded-lg border border-white/10 p-2 space-y-1">
                  <p className="text-xs text-foreground">{product.name} · {supplier?.displayName ?? "Поставщик не найден"} · {money(offer.priceMinor, offer.currency)}/{offer.unit}</p>
                  <p className="text-[11px] text-muted-foreground">Совместимость: {match.status} · оценка {match.score}/100</p>
                  {match.blockers.length > 0 && <p className="text-[11px] text-red-300">{match.blockers.join("; ")}</p>}
                  {match.missingAttributes.length > 0 && <p className="text-[11px] text-amber-300">Нет атрибутов: {match.missingAttributes.join(", ")}</p>}
                  <Button size="sm" type="button" disabled={match.status !== "compatible" || alreadyProposed || assignmentBusy !== null}
                    onClick={() => void createAssignmentProposal(requirement, product, offer, supplier)}>
                    {assignmentBusy === key ? "Создаём…" : alreadyProposed ? "Назначение уже создано" : "Предложить назначение"}
                  </Button>
                  {assignmentErrors[key] && <p role="alert" className="text-xs text-red-300">{assignmentErrors[key]}</p>}
                </div>;
              })
            )}
            {requirement.status === "draft" && (
              <div className="space-y-2 border-t border-white/10 pt-2">
                <label className="block text-xs text-muted-foreground" htmlFor={`reject-reason-${requirement.id}`}>Причина отклонения (обязательна при отказе)</label>
                <Input id={`reject-reason-${requirement.id}`} value={rejectionReasons[requirement.id] ?? ""}
                  onChange={(event) => setRejectionReasons((state) => ({ ...state, [requirement.id]: event.target.value }))}
                  placeholder="Укажите причину, если отклоняете" className="bg-white/5 border-white/10 text-foreground" />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={reviewingRequirement !== null} onClick={() => void reviewRequirement(requirement.id, "approved")}>
                    <CheckCircle2 className="w-3.5 h-3.5 mr-1" />Согласовать
                  </Button>
                  <Button size="sm" variant="outline" disabled={reviewingRequirement !== null} onClick={() => void reviewRequirement(requirement.id, "rejected")}>
                    <XCircle className="w-3.5 h-3.5 mr-1" />Отклонить
                  </Button>
                </div>
                {reviewErrors[requirement.id] && <p role="alert" className="text-xs text-red-300">{reviewErrors[requirement.id]}</p>}
              </div>
            )}
          </article>
        ))}
      </section>
      <section className="glass-card rounded-2xl p-4 space-y-3" aria-labelledby="bim-market-assignments">
        <div className="flex items-center justify-between gap-2"><h3 id="bim-market-assignments" className="text-sm font-bold text-foreground">Назначения товаров BIM</h3><span className="text-xs text-muted-foreground">{assignments.length}</span></div>
        {assignmentsLoading && <p role="status" className="text-xs text-muted-foreground">Загружаем назначения…</p>}
        {assignmentErrors.list && <p role="alert" className="text-xs text-red-300">{assignmentErrors.list}</p>}
        {!assignmentsLoading && assignments.length === 0 && <p className="text-xs text-muted-foreground">Назначений пока нет. Согласуйте BIM-потребность, найдите товар и загрузите предложения поставщиков.</p>}
        {assignments.map((assignment) => <article key={assignment.id} className="rounded-xl border border-white/10 p-3 space-y-2">
          <div className="flex flex-wrap justify-between gap-2"><p className="text-sm font-semibold text-foreground">Товар {assignment.productId}</p><span className="text-xs text-muted-foreground">{assignment.status}</span></div>
          <p className="text-xs text-muted-foreground">IFC {assignment.elementGlobalId} · {assignment.quantity} {assignment.unit} · {money(assignment.unitPriceMinor, assignment.currency)}/{assignment.unit}</p>
          <p className="text-[11px] text-muted-foreground">Поставщик: {supplierById.get(assignment.supplierId)?.displayName ?? assignment.supplierId} · предложение действительно до {assignment.offerValidUntil ? new Date(assignment.offerValidUntil).toLocaleString() : "не указано"}</p>
          {assignment.status === "proposed" && <div className="flex gap-2">
            <Button size="sm" disabled={assignmentBusy !== null} onClick={() => void reviewAssignment(assignment.id, "approved")}>Утвердить назначение</Button>
            <Button size="sm" variant="outline" disabled={assignmentBusy !== null} onClick={() => void reviewAssignment(assignment.id, "rejected", "Отклонено уполномоченным участником проекта")}>Отклонить</Button>
          </div>}
          {assignment.status === "approved" && <Button size="sm" variant="outline" disabled={rfqBusy !== null || !region.trim()} onClick={() => void createRfqDraft(assignment)}>{rfqBusy === assignment.id ? "Создаём RFQ…" : "Создать черновик RFQ"}</Button>}
          <Button size="sm" variant="ghost" onClick={() => void loadAssignmentAudit(assignment.id)}>Показать аудит</Button>
          {auditByAssignment[assignment.id]?.map((event) => <p key={event.id} className="text-[11px] text-muted-foreground">Аудит: {event.decision} · {event.actorId} · {new Date(event.occurredAt).toLocaleString()}{event.reason ? ` · ${event.reason}` : ""}</p>)}
          {assignmentErrors[assignment.id] && <p role="alert" className="text-xs text-red-300">{assignmentErrors[assignment.id]}</p>}
        </article>)}
        {rfqLoading && <p role="status" className="text-xs text-muted-foreground">Восстанавливаем закупочные запросы и предложения из сервера…</p>}
        {rfqError && <p role="alert" className="text-xs text-red-300">{rfqError}</p>}
        {rfqDrafts.map((draft) => (
          <article key={draft.id} className="rounded-xl border border-white/10 p-3 space-y-2">
            <p className="text-xs text-emerald-300">Черновик RFQ {draft.id} создан. Статус: {draft.status}. Не отправлен.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void loadSupplierQuotes(draft.id)}>Загрузить предложения поставщиков</Button>
            {quoteListErrors[draft.id] && <p role="alert" className="text-xs text-red-300">{quoteListErrors[draft.id]}</p>}
            {supplierQuotesByRfq[draft.id]?.map((entry) => (
              <div key={entry.quote.id} className="rounded-lg bg-white/[0.03] p-3 text-xs space-y-1">
                <p className="font-semibold text-foreground">Предложение {entry.quote.id} · поставщик {entry.quote.supplierId}</p>
                <p className="text-muted-foreground">Валюта: {entry.quote.currency} · получено: {new Date(entry.quote.receivedAt).toLocaleString()}</p>
                {entry.quote.lines.map((line) => <p key={line.id} className="text-muted-foreground">Позиция {line.productId}: {line.quantity} {line.unit} · {money(line.unitPriceMinor, entry.quote.currency)} / {line.unit}</p>)}
                <p className="text-muted-foreground">Действует до: {new Date(entry.quote.validUntil).toLocaleString()}</p>
                <p className="text-muted-foreground">Оценка: {entry.assessment.status} · блокирующих замечаний: {entry.assessment.blockers.length}</p>
                {entry.assessment.blockers.map((blocker, index) => <p key={index} className="text-amber-300">{blocker}</p>)}
                {purchaseOrders.some((order) => order.quoteId === entry.quote.id) ? (
                  <p className="text-emerald-300">Внутренний заказ согласован. Отправка поставщику не выполнялась.</p>
                ) : (
                  <div className="space-y-2 border-t border-white/10 pt-2">
                    <label className="block text-muted-foreground" htmlFor={`approval-rationale-${entry.quote.id}`}>Обоснование согласования (не менее 20 символов)</label>
                    <Input id={`approval-rationale-${entry.quote.id}`} aria-label={`Обоснование согласования ${entry.quote.id}`}
                      value={approvalRationales[entry.quote.id] ?? ""}
                      onChange={(event) => setApprovalRationales((state) => ({ ...state, [entry.quote.id]: event.target.value }))}
                      placeholder="Проверьте цену, налоги, сроки и соответствие спецификации" className="bg-white/5 border-white/10 text-foreground" />
                    <Button type="button" size="sm" disabled={approvalBusy !== null || entry.assessment.status === "rejected" || entry.assessment.blockers.length > 0 || Date.parse(entry.quote.validUntil) < Date.now()}
                      onClick={() => void approveSupplierQuote(draft.id, entry)}>
                      {approvalBusy === entry.quote.id ? "Сохраняем согласование…" : "Согласовать внутренний заказ"}
                    </Button>
                    {approvalErrors[entry.quote.id] && <p role="alert" className="text-red-300">{approvalErrors[entry.quote.id]}</p>}
                    <p className="text-[11px] text-muted-foreground">Согласование создаёт неизменяемый внутренний заказ. Поставщику он не отправляется.</p>
                  </div>
                )}
              </div>
            ))}
            {supplierQuotesByRfq[draft.id]?.length === 0 && <p className="text-xs text-muted-foreground">Сохранённых предложений по этому RFQ пока нет.</p>}
          </article>
        ))}
      </section>
      <div className="space-y-3">
        {products.map((product) => (
          <article key={product.id} className="glass-card rounded-2xl p-4 space-y-3">
            <div className="space-y-1">
              <p className="text-[11px] text-primary">{product.manufacturer} · {product.category}</p><h4 className="text-sm font-semibold text-foreground">{product.name}</h4>
              {product.sku && <p className="text-xs text-muted-foreground">Артикул: {product.sku}</p>}
              {product.description && <p className="text-xs text-muted-foreground">{product.description}</p>}
              <p className="text-xs text-muted-foreground">Единица товара: {product.declaredUnit}</p>
              {Object.keys(product.technicalAttributes).length > 0 && <dl className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-xs">{Object.entries(product.technicalAttributes).map(([key, value]) => <div key={key} className="flex gap-1"><dt className="text-muted-foreground">{key}:</dt><dd className="text-foreground">{String(value)}</dd></div>)}</dl>}
              {product.certificates.length > 0 && <div className="border-t border-white/10 pt-2 space-y-1"><p className="text-xs font-semibold text-foreground">Документы и сертификаты</p>{product.certificates.map((certificate, index) => <p key={certificate.documentId ?? `${certificate.name}-${index}`} className="text-[11px] text-muted-foreground">{certificate.name}{certificate.issuer ? ` · ${certificate.issuer}` : ""}{certificate.documentId ? ` · № ${certificate.documentId}` : ""}{certificate.validUntil ? ` · действует до ${new Date(certificate.validUntil).toLocaleDateString()}` : ""}{certificate.evidenceSha256 ? ` · SHA-256 ${certificate.evidenceSha256.slice(0, 12)}…` : ""}</p>)}</div>}
            </div>
            <Button type="button" size="sm" variant="outline" disabled={!region.trim() || loadingProduct !== null} onClick={() => void loadOffers(product.id)}><Package className="w-3.5 h-3.5 mr-2" />{loadingProduct === product.id ? "Загружаем предложения…" : "Предложения поставщиков"}</Button>
            {!region.trim() && <p className="text-[11px] text-muted-foreground">Чтобы сравнить предложения, сначала укажите регион доставки.</p>}
            {offerErrors[product.id] && <p role="alert" className="text-xs text-red-300">{offerErrors[product.id]}</p>}
            {offersByProduct[product.id]?.length === 0 && <p className="text-xs text-muted-foreground">Для этого товара в указанном регионе нет действующих опубликованных предложений.</p>}
            {offersByProduct[product.id]?.map((offer) => <MarketOfferCard key={offer.id} offer={offer} supplier={supplierById.get(offer.supplierId)} />)}
          </article>
        ))}
      </div>
      {!searched && !error && <div className="glass-card rounded-xl p-4 flex gap-3 text-xs text-muted-foreground"><Clock3 className="w-4 h-4 shrink-0 text-primary" />Введите запрос, чтобы получить опубликованные товары из единого серверного каталога. Неподтверждённые или тестовые позиции здесь не подмешиваются.</div>}
      <div className="text-[11px] text-muted-foreground flex items-center gap-2"><AlertCircle className="w-3.5 h-3.5 shrink-0" />Просмотр предложений не оформляет заказ и не подтверждает наличие у поставщика.</div>
    </div>
  );
};
export default MarketplaceContent;
