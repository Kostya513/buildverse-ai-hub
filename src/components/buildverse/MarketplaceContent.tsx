import { ShoppingCart, Package } from "lucide-react";
import PageHeader from "@/components/patterns/PageHeader";
import StatusBadge from "@/components/patterns/StatusBadge";

/* Marketplace mini-app: no sample products / simulated orders */
export const MarketplaceContent = () => (
  <div className="space-y-4 animate-fade-in">
    <PageHeader
      eyebrow="Маркетплейс"
      title="Единый строительный рынок"
      description="Каталог материалов и услуг должен быть общим для BIM, сметы, проектов и СтройМакса"
    />

    <div className="glass-card rounded-2xl p-5 space-y-3">
      <div className="flex items-center gap-2">
        <ShoppingCart className="w-5 h-5 text-primary" />
        <h3 className="text-base font-medium text-1">Требования к предложениям</h3>
      </div>
      <p className="text-sm text-2 leading-relaxed">
        В карточке предложения подтверждаются поставщик, спецификация, цена, валюта,
        единица измерения, наличие, регион доставки и время актуальности.
      </p>
    </div>

    <div
      className="glass-card rounded-2xl p-5 space-y-3"
      style={{ borderColor: "hsla(var(--warning) / 0.28)" }}
    >
      <div className="flex items-center gap-2 flex-wrap">
        <Package className="w-5 h-5 text-primary" />
        <h4 className="text-sm font-medium text-1">Источник каталога не подключён</h4>
        <StatusBadge tone="warning">ожидает production feed</StatusBadge>
      </div>
      <p className="text-xs text-2 leading-relaxed">
        Есть доменные модели рынка и интерфейсы репозитория, но нет подключённого
        production-источника каталога. Реальные товары и цены пока не отображаются.
      </p>
      <p className="text-xs text-3 leading-relaxed">
        Демо-позиции и имитация заказа отключены — они не должны выглядеть как коммерческие предложения.
      </p>
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="glass-card rounded-xl p-4 space-y-2">
        <h4 className="text-sm font-medium text-1">Покупателю</h4>
        <p className="text-xs text-2 leading-relaxed">
          После подключения каталога — поиск, фильтры, сравнение и подбор под BIM-спецификацию.
        </p>
      </div>
      <div className="glass-card rounded-xl p-4 space-y-2">
        <h4 className="text-sm font-medium text-1">Поставщику</h4>
        <p className="text-xs text-2 leading-relaxed">
          Публикация через регистрацию, проверку реквизитов и спецификацию.
        </p>
      </div>
    </div>
  </div>
);
