import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MarketplaceContent from "./MarketplaceContent";
vi.mock("@/components/buildverse/SupplierWorkspace", () => ({ default: () => null }));
const mocks = vi.hoisted(() => ({
  searchProducts: vi.fn(), listOffers: vi.fn(), listSuppliers: vi.fn(),
  listRequirements: vi.fn(), reviewRequirement: vi.fn(),
  listAssignments: vi.fn().mockResolvedValue([]), proposeAssignment: vi.fn(), reviewAssignment: vi.fn(),
  listAuditEvents: vi.fn(), createRfqDraft: vi.fn(), listProcurementRequests: vi.fn().mockResolvedValue([]), listSupplierQuotes: vi.fn().mockResolvedValue([]), listPurchaseOrders: vi.fn().mockResolvedValue([]), approveSupplierQuote: vi.fn(),
  listPurchaseOrderDispatches: vi.fn().mockResolvedValue([]), listPurchaseOrderDeliveryRoutes: vi.fn().mockResolvedValue([]), dispatchPurchaseOrder: vi.fn(),
  listCommercialContracts: vi.fn().mockResolvedValue([]), createCommercialContractDraft: vi.fn(),
  user: { id: "user-1" }, activeProjectId: "project-1",
}));
vi.mock("@/hooks/useAuth", () => ({ getCurrentCsrfToken: () => "csrf-token", useAuth: () => ({ user: mocks.user }) }));
vi.mock("@/store/useAppStore", () => ({ useAppStore: (selector: (state: { activeProject: { id: string | null } }) => unknown) =>
  selector({ activeProject: { id: mocks.activeProjectId } }) }));
vi.mock("@/infrastructure/http/HttpBimMarketDecisionRepository", () => ({
  HttpBimMarketDecisionRepository: class {
    listAssignments = mocks.listAssignments;
    proposeAssignment = mocks.proposeAssignment;
    reviewAssignment = mocks.reviewAssignment;
    listAuditEvents = mocks.listAuditEvents;
    createRfqDraft = mocks.createRfqDraft;
    listProcurementRequests = mocks.listProcurementRequests;
    listSupplierQuotes = mocks.listSupplierQuotes;
    listPurchaseOrders = mocks.listPurchaseOrders;
    approveSupplierQuote = mocks.approveSupplierQuote;
    listPurchaseOrderDispatches = mocks.listPurchaseOrderDispatches;
    listPurchaseOrderDeliveryRoutes = mocks.listPurchaseOrderDeliveryRoutes;
    dispatchPurchaseOrder = mocks.dispatchPurchaseOrder;
    listCommercialContracts = mocks.listCommercialContracts;
    createCommercialContractDraft = mocks.createCommercialContractDraft;
  },
  BimMarketDecisionApiError: class extends Error { status = 409; },
}));
vi.mock("@/infrastructure/http/HttpConstructionMarketRepository", () => ({
  HttpConstructionMarketRepository: class {
    searchProducts = mocks.searchProducts;
    listOffers = mocks.listOffers;
    listSuppliers = mocks.listSuppliers;
    listRequirements = mocks.listRequirements;
    reviewRequirement = mocks.reviewRequirement;
  },
  MarketApiError: class extends Error { status = 401; },
}));
describe("MarketplaceContent", () => {
  afterEach(() => { mocks.searchProducts.mockReset(); mocks.listOffers.mockReset(); mocks.listSuppliers.mockReset(); mocks.listRequirements.mockReset(); mocks.reviewRequirement.mockReset(); mocks.listAssignments.mockReset(); mocks.proposeAssignment.mockReset(); mocks.reviewAssignment.mockReset(); mocks.listAuditEvents.mockReset(); mocks.createRfqDraft.mockReset(); mocks.listProcurementRequests.mockReset(); mocks.listSupplierQuotes.mockReset(); mocks.listPurchaseOrders.mockReset(); mocks.approveSupplierQuote.mockReset(); mocks.listCommercialContracts.mockReset(); mocks.createCommercialContractDraft.mockReset(); mocks.listPurchaseOrderDispatches.mockReset(); mocks.listPurchaseOrderDeliveryRoutes.mockReset(); mocks.dispatchPurchaseOrder.mockReset(); mocks.listRequirements.mockResolvedValue([]); mocks.listAssignments.mockResolvedValue([]); mocks.listProcurementRequests.mockResolvedValue([]); mocks.listSupplierQuotes.mockResolvedValue([]); mocks.listPurchaseOrders.mockResolvedValue([]); mocks.listCommercialContracts.mockResolvedValue([]); mocks.listPurchaseOrderDispatches.mockResolvedValue([]); mocks.listPurchaseOrderDeliveryRoutes.mockResolvedValue([]); mocks.user = { id: "user-1" }; mocks.activeProjectId = "project-1"; });
  it("loads project BIM requirements and allows an authorized user to approve a draft", async () => {
    const draft = { id: "r-1", ownerId: "user-1", projectId: "project-1", modelRevisionId: "rev-1",
      elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "concrete", specification: { strength: "C30" },
      quantity: 12, unit: "m3", requiredBy: null, status: "draft" };
    mocks.listRequirements.mockResolvedValue([draft]);
    mocks.reviewRequirement.mockResolvedValue({ ...draft, status: "approved" });
    render(<MarketplaceContent />);
    expect(await screen.findByText("concrete")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Согласовать" }));
    await waitFor(() => expect(mocks.reviewRequirement).toHaveBeenCalledWith("r-1", "user-1", "approved", undefined));
    expect(await screen.findByText("Согласовано")).toBeInTheDocument();
    expect(mocks.listRequirements).toHaveBeenCalledWith("user-1", "project-1");
  });
  it("requires a reason before rejecting a BIM requirement", async () => {
    mocks.listRequirements.mockResolvedValue([{ id: "r-2", ownerId: "user-1", projectId: "project-1", modelRevisionId: "rev-1",
      elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "steel", specification: {}, quantity: 2,
      unit: "t", requiredBy: null, status: "draft" }]);
    render(<MarketplaceContent />);
    await screen.findByText("steel");
    fireEvent.click(screen.getByRole("button", { name: "Отклонить" }));
    expect(await screen.findByText("Укажите причину отклонения.")).toBeInTheDocument();
    expect(mocks.reviewRequirement).not.toHaveBeenCalled();
  });
  it("searches the server catalogue and renders only returned products", async () => {
    mocks.searchProducts.mockResolvedValue([{ id: "p-1", manufacturer: "Producer", name: "Concrete C30/37", category: "concrete", technicalAttributes: { strengthClass: "C30/37" }, declaredUnit: "m3", certificates: [] }]);
    render(<MarketplaceContent />);
    fireEvent.change(screen.getByLabelText("Поиск товаров"), { target: { value: "concrete" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти товары" }));
    expect(await screen.findByText("Concrete C30/37")).toBeInTheDocument();
    expect(mocks.searchProducts).toHaveBeenCalledWith("concrete");
  });
  it("does not display fabricated results when the server returns an empty catalogue", async () => {
    mocks.searchProducts.mockResolvedValue([]);
    render(<MarketplaceContent />);
    fireEvent.change(screen.getByLabelText("Поиск товаров"), { target: { value: "brick" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти товары" }));
    expect(await screen.findByText("По этому запросу опубликованные товары не найдены.")).toBeInTheDocument();
  });
  it("loads region-specific offers and supplier identities from the shared API", async () => {
    mocks.searchProducts.mockResolvedValue([{ id: "p-1", manufacturer: "Producer", name: "Concrete C30/37", category: "concrete", technicalAttributes: {}, declaredUnit: "m3", certificates: [] }]);
    mocks.listOffers.mockResolvedValue([{ id: "o-1", supplierId: "s-1", productId: "p-1", sourceType: "manual_quote", sourceReference: "quote-1", observedAt: "2026-12-20T10:00:00.000Z", validUntil: "2026-12-31T23:59:59.000Z", priceMinor: 12500, currency: "EUR", unit: "m3", taxRatePercent: 19, taxIncluded: true, availability: "in_stock", leadTimeDays: 2, deliveryRegion: "DE-HE", verificationStatus: "supplier_confirmed" }]);
    mocks.listSuppliers.mockResolvedValue([{ id: "s-1", legalName: "Bau GmbH", displayName: "Bau GmbH", countryCode: "DE", verificationStatus: "verified" }]);
    render(<MarketplaceContent />);
    fireEvent.change(screen.getByLabelText("Поиск товаров"), { target: { value: "concrete" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти товары" }));
    await screen.findByText("Concrete C30/37");
    fireEvent.change(screen.getByLabelText("Регион доставки для просмотра предложений"), { target: { value: "DE-HE" } });
    fireEvent.click(screen.getByRole("button", { name: "Предложения поставщиков" }));
    expect(await screen.findByText("Bau GmbH")).toBeInTheDocument();
    expect(mocks.listOffers).toHaveBeenCalledWith("p-1", "DE-HE");
  });

  it("proposes a compatible BIM product assignment through the authenticated decision API", async () => {
    const requirement = { id: "r-3", ownerId: "user-1", projectId: "project-1", modelRevisionId: "rev-1",
      elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", productCategory: "concrete",
      specification: { strengthClass: "C30/37" }, quantity: 12, unit: "m3", requiredBy: null, status: "approved" };
    const product = { id: "p-3", manufacturer: "Producer", name: "Concrete C30/37", category: "concrete",
      technicalAttributes: { strengthClass: "C30/37" }, declaredUnit: "m3", certificates: [] };
    const offer = { id: "o-3", supplierId: "s-3", productId: "p-3", sourceType: "supplier_feed",
      sourceReference: "feed-3", observedAt: "2026-12-20T10:00:00.000Z", validUntil: "2027-01-10T00:00:00.000Z",
      priceMinor: 12500, currency: "EUR", unit: "m3", taxRatePercent: 19, taxIncluded: true,
      availability: "in_stock", leadTimeDays: 2, deliveryRegion: "DE-HE", verificationStatus: "transaction_verified" };
    const supplier = { id: "s-3", legalName: "Bau GmbH", displayName: "Bau GmbH", countryCode: "DE", verificationStatus: "verified" };
    const assignment = { id: "a-3", ownerId: "user-1", projectId: "project-1", modelRevisionId: "rev-1",
      elementGlobalId: requirement.elementGlobalId, requirementId: "r-3", productId: "p-3", catalogueVersion: "v1",
      specificationSnapshotId: "snap-1", marketOfferId: "o-3", supplierId: "s-3", offerObservedAt: offer.observedAt,
      offerValidUntil: offer.validUntil, unitPriceMinor: 12500, currency: "EUR", taxRatePercent: 19, taxIncluded: true,
      quantity: 12, unit: "m3", status: "proposed", proposedBy: "user-1", createdAt: "2026-12-21T10:00:00.000Z" };
    mocks.listRequirements.mockResolvedValue([requirement]);
    mocks.searchProducts.mockResolvedValue([product]);
    mocks.listOffers.mockResolvedValue([offer]);
    mocks.listSuppliers.mockResolvedValue([supplier]);
    mocks.proposeAssignment.mockResolvedValue(assignment);
    render(<MarketplaceContent />);
    await screen.findByText("concrete");
    fireEvent.change(screen.getByLabelText("Поиск товаров"), { target: { value: "concrete" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти товары" }));
    await screen.findByText("Concrete C30/37");
    fireEvent.change(screen.getByLabelText("Регион доставки для просмотра предложений"), { target: { value: "DE-HE" } });
    fireEvent.click(screen.getByRole("button", { name: "Предложения поставщиков" }));
    await screen.findByText("Bau GmbH");
    fireEvent.click(await screen.findByRole("button", { name: "Предложить назначение" }));
    await waitFor(() => expect(mocks.proposeAssignment).toHaveBeenCalledWith({
      projectId: "project-1", requirementId: "r-3", productId: "p-3", offerId: "o-3", region: "DE-HE", currency: "EUR",
    }));
  });
  it("reviews an assignment, loads its audit and creates only an unsent RFQ draft", async () => {
    const assignment = { id: "a-4", ownerId: "user-1", projectId: "project-1", modelRevisionId: "rev-1",
      elementGlobalId: "0A1_b2C3d4E5f6G7h8I9jK", requirementId: "r-4", productId: "p-4", catalogueVersion: "v1",
      specificationSnapshotId: "snap-4", marketOfferId: "o-4", supplierId: "s-4",
      offerObservedAt: "2026-12-20T10:00:00.000Z", offerValidUntil: "2027-01-01T00:00:00.000Z",
      unitPriceMinor: 12000, currency: "EUR", taxRatePercent: 19, taxIncluded: true, quantity: 4, unit: "m3",
      status: "proposed", proposedBy: "user-1", createdAt: "2026-12-20T10:00:00.000Z" };
    const approved = { ...assignment, status: "approved", approvedBy: "user-1", approvedAt: "2026-12-21T10:00:00.000Z" };
    mocks.listAssignments.mockResolvedValue([assignment]);
    mocks.reviewAssignment.mockResolvedValue(approved);
    mocks.listAuditEvents.mockResolvedValue([{ id: "audit-1", ownerId: "user-1", projectId: "project-1", assignmentId: "a-4",
      actorId: "user-1", decision: "approved", reason: null, occurredAt: "2026-12-21T10:00:00.000Z",
      previousStatus: "proposed", resultingStatus: "approved" }]);
    mocks.createRfqDraft.mockResolvedValue({ id: "rfq-1", ownerId: "user-1", projectId: "project-1",
      supplierId: "s-4", currency: "EUR", status: "draft", lines: [], createdAt: "2026-12-21T10:00:00.000Z",
      createdBy: "user-1", sentAt: null, notes: "draft only" });
    render(<MarketplaceContent />);
    await screen.findByText("Товар p-4");
    fireEvent.click(screen.getByRole("button", { name: "Утвердить назначение" }));
    await waitFor(() => expect(mocks.reviewAssignment).toHaveBeenCalledWith({
      projectId: "project-1", assignmentId: "a-4", decision: "approved", reason: undefined,
    }));
    fireEvent.click(await screen.findByRole("button", { name: "Показать аудит" }));
    expect(await screen.findByText(/Аудит: approved/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Регион доставки для просмотра предложений"), { target: { value: "DE-HE" } });
    fireEvent.click(await screen.findByRole("button", { name: "Создать черновик RFQ" }));
    await waitFor(() => expect(mocks.createRfqDraft).toHaveBeenCalledWith({
      projectId: "project-1", assignmentIds: ["a-4"], region: "DE-HE", currency: "EUR",
      notes: expect.stringContaining("Отправка не выполнялась"),
    }));
    expect(await screen.findByText(/Черновик RFQ rfq-1 создан/)).toBeInTheDocument();
  });
  it("restores persisted RFQ drafts and supplier quotes when reopening a project", async () => {
    const draft = { id: "rfq-persisted", ownerId: "user-1", projectId: "project-1", supplierId: "supplier-1",
      currency: "EUR", status: "draft", lines: [], createdAt: "2026-12-24T10:00:00.000Z",
      createdBy: "user-1", sentAt: null, notes: "Persisted RFQ" };
    const quoteRecord = { quote: { id: "quote-persisted", rfqId: draft.id, supplierId: "supplier-1",
      currency: "EUR", sourceReference: "buyer-recorded", issuedAt: "2026-12-24T10:00:00.000Z",
      receivedAt: "2026-12-24T10:05:00.000Z", validUntil: "2026-12-31T10:00:00.000Z",
      notes: "", lines: [] }, assessment: { status: "review_required", blockers: [], warnings: [] },
      idempotencyKey: "key-1", recordedAt: "2026-12-24T10:06:00.000Z", recordedBy: "user-1" };
    mocks.listProcurementRequests.mockResolvedValue([draft]);
    mocks.listSupplierQuotes.mockResolvedValue([quoteRecord]);
    render(<MarketplaceContent />);

    expect(await screen.findByText(/Черновик RFQ rfq-persisted создан/)).toBeInTheDocument();
    expect(await screen.findByText("Предложение quote-persisted · поставщик supplier-1")).toBeInTheDocument();
    expect(mocks.listProcurementRequests).toHaveBeenCalledWith("project-1");
    expect(mocks.listSupplierQuotes).toHaveBeenCalledWith("project-1", "rfq-persisted");
  });

  it("restores approved orders and permits an explicit human approval of a reviewed supplier quote", async () => {
    const draft = { id: "rfq-order", ownerId: "user-1", projectId: "project-1", supplierId: "supplier-1",
      currency: "EUR", status: "draft", lines: [], createdAt: "2026-12-24T10:00:00.000Z",
      createdBy: "user-1", sentAt: null, notes: "RFQ" };
    const quoteRecord = { quote: { id: "quote-order", rfqId: draft.id, supplierId: "supplier-1",
      currency: "EUR", sourceReference: "buyer-recorded", issuedAt: "2026-12-24T10:00:00.000Z",
      receivedAt: "2026-12-24T10:05:00.000Z", validUntil: "2099-12-31T10:00:00.000Z",
      notes: "", lines: [{ id: "line-1", rfqLineId: "rfq-line-1", productId: "product-1", quantity: 3,
        unit: "m3", unitPriceMinor: 12500, taxRatePercent: 19, taxIncluded: true, leadTimeDays: 4 }] },
      assessment: { status: "review_required", blockers: [], warnings: ["Налоговые условия требуют проверки."] },
      idempotencyKey: "key-1", recordedAt: "2026-12-24T10:06:00.000Z", recordedBy: "user-1" };
    const savedOrder = { id: "po-saved", ownerId: "user-1", projectId: "project-1", rfqId: draft.id,
      quoteId: quoteRecord.quote.id, supplierId: "supplier-1", currency: "EUR", status: "approved_pending_dispatch",
      approvedAt: "2026-12-24T11:00:00.000Z", approvedBy: "user-1",
      approvalRationale: "Проверены коммерческие условия и налоговые риски.",
      rfqSnapshot: {}, quoteSnapshot: {}, assessmentSnapshot: {} };
    mocks.listProcurementRequests.mockResolvedValue([draft]);
    mocks.listSupplierQuotes.mockResolvedValue([quoteRecord]);
    mocks.listPurchaseOrders.mockResolvedValue([]);
    mocks.approveSupplierQuote.mockResolvedValue(savedOrder);
    render(<MarketplaceContent />);
    expect(await screen.findByText("Предложение quote-order · поставщик supplier-1")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Обоснование согласования quote-order"), {
      target: { value: "Проверены коммерческие условия и налоговые риски." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Согласовать внутренний заказ" }));
    await waitFor(() => expect(mocks.approveSupplierQuote).toHaveBeenCalledWith(expect.objectContaining({
      projectId: "project-1", rfqId: draft.id, quoteId: quoteRecord.quote.id,
      rationale: "Проверены коммерческие условия и налоговые риски.",
      idempotencyKey: quoteRecord.quote.id,
    })));
    expect(await screen.findByText("Внутренний заказ согласован. Отправка поставщику не выполнялась.")).toBeInTheDocument();
    expect(await screen.findByText("Заказ po-saved · RFQ rfq-order")).toBeInTheDocument();
  });

  it("loads verified supplier routes and queues an approved order without claiming supplier acceptance", async () => {
    const order = { id: "po-dispatch-ui", ownerId: "user-1", projectId: "project-1", rfqId: "rfq-ui",
      quoteId: "quote-ui", supplierId: "supplier-ui", currency: "EUR", status: "approved_pending_dispatch",
      approvedAt: "2026-12-26T09:00:00.000Z", approvedBy: "user-1",
      approvalRationale: "Проверены коммерческие условия и налоговые риски.",
      rfqSnapshot: {}, quoteSnapshot: {}, assessmentSnapshot: {} };
    const route = { routeId: "route-verified", channel: "supplier_portal",
      verifiedAt: "2026-12-26T08:00:00.000Z", validUntil: null };
    const queued = { dispatchId: "dispatch-ui", purchaseOrderId: order.id, supplierId: order.supplierId,
      routeId: route.routeId, channel: route.channel, state: "queued", requestedAt: "2026-12-26T10:00:00.000Z" };
    mocks.listPurchaseOrders.mockResolvedValue([order]);
    mocks.listPurchaseOrderDeliveryRoutes.mockResolvedValue([route]);
    mocks.dispatchPurchaseOrder.mockResolvedValue({ dispatchId: queued.dispatchId, state: "queued" });
    mocks.listPurchaseOrderDispatches.mockResolvedValueOnce([]).mockResolvedValueOnce([queued]);
    render(<MarketplaceContent />);
    expect(await screen.findByText(`Заказ ${order.id} · RFQ ${order.rfqId}`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Показать проверенные маршруты" }));
    expect(await screen.findByRole("option", { name: /supplier_portal/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(`Маршрут поставщика для заказа ${order.id}`), {
      target: { value: route.routeId },
    });
    fireEvent.click(screen.getByRole("button", { name: "Поставить заказ в очередь" }));
    await waitFor(() => expect(mocks.dispatchPurchaseOrder).toHaveBeenCalledWith({
      projectId: "project-1", purchaseOrderId: order.id, routeId: route.routeId, idempotencyKey: order.id,
    }));
    expect(await screen.findByText("В очереди на отправку")).toBeInTheDocument();
  });

  it("creates and restores a commercial contract draft from an approved purchase order", async () => {
    const order = { id: "po-contract-ui", ownerId: "user-1", projectId: "project-1", rfqId: "rfq-contract",
      quoteId: "quote-contract", supplierId: "supplier-contract", currency: "EUR", status: "approved_pending_dispatch",
      approvedAt: "2026-12-26T09:00:00.000Z", approvedBy: "user-1",
      approvalRationale: "Коммерческие условия проверены.",
      rfqSnapshot: {}, quoteSnapshot: {}, assessmentSnapshot: {} };
    const contract = { id: "contract-ui", ownerId: "user-1", projectId: "project-1", purchaseOrderId: order.id,
      supplierId: order.supplierId, status: "draft", currentVersion: 1, createdBy: "user-1",
      createdAt: "2026-12-26T10:00:00.000Z",
      version: { contractId: "contract-ui", versionNumber: 1, sourcePurchaseOrderId: order.id,
        snapshot: order, snapshotSha256: "a".repeat(64), createdBy: "user-1", createdAt: "2026-12-26T10:00:00.000Z" } };
    mocks.listPurchaseOrders.mockResolvedValue([order]);
    mocks.listCommercialContracts.mockResolvedValue([]);
    mocks.createCommercialContractDraft.mockResolvedValue(contract);
    render(<MarketplaceContent />);
    fireEvent.click(await screen.findByRole("button", { name: "Создать черновик договора" }));
    await waitFor(() => expect(mocks.createCommercialContractDraft).toHaveBeenCalledWith({
      projectId: "project-1", purchaseOrderId: order.id,
      idempotencyKey: `commercial-contract:${order.id}:draft:v1`,
    }));
    expect(await screen.findByText(/Договор contract-ui · версия 1 · draft/)).toBeInTheDocument();
    expect(screen.getByText(/Черновик договора не подписан/)).toBeInTheDocument();
  });

  it("restores queued purchase order dispatch status when reopening a project", async () => {
    const order = { id: "po-restore", ownerId: "user-1", projectId: "project-1", rfqId: "rfq-restore",
      quoteId: "quote-restore", supplierId: "supplier-restore", currency: "EUR", status: "approved_pending_dispatch",
      approvedAt: "2026-12-26T09:00:00.000Z", approvedBy: "user-1",
      approvalRationale: "Проверены коммерческие условия и налоговые риски.",
      rfqSnapshot: {}, quoteSnapshot: {}, assessmentSnapshot: {} };
    mocks.listPurchaseOrders.mockResolvedValue([order]);
    mocks.listPurchaseOrderDispatches.mockResolvedValue([{
      dispatchId: "dispatch-restore", purchaseOrderId: order.id, supplierId: order.supplierId,
      routeId: "route-restore", channel: "edi", state: "queued", requestedAt: "2026-12-26T10:00:00.000Z",
    }]);
    render(<MarketplaceContent />);
    expect(await screen.findByText("В очереди на отправку")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Показать проверенные маршруты" })).not.toBeInTheDocument();
  });

  it("shows a server error without replacing it with sample products", async () => {
    mocks.searchProducts.mockRejectedValue(new Error("network unavailable"));
    render(<MarketplaceContent />);
    fireEvent.change(screen.getByLabelText("Поиск товаров"), { target: { value: "brick" } });
    fireEvent.click(screen.getByRole("button", { name: "Найти товары" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Не удалось получить каталог с сервера.");
    await waitFor(() => expect(screen.queryByText("Concrete C30/37")).not.toBeInTheDocument());
  });
});
