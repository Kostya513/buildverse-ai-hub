import { useEffect, useState, type FormEvent } from "react";
import { AlertCircle, CheckCircle2, Clock3, Package, Search, ShoppingCart, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { getCurrentCsrfToken, useAuth } from "@/hooks/useAuth";
import { useAppStore } from "@/store/useAppStore";
import { HttpConstructionMarketRepository, MarketApiError } from "@/infrastructure/http/HttpConstructionMarketRepository";
import type { BimMaterialRequirement, ConstructionProduct, MarketOffer, Supplier } from "@/domain/market/ConstructionMarket";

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
  const repository = new HttpConstructionMarketRepository({ csrfTokenProvider: getCurrentCsrfToken });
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
