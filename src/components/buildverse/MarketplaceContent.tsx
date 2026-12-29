import { ShoppingCart, Package } from "lucide-react";

/* ═══════════════════════════════════════════
   MARKETPLACE — EXISTING LEFT-LAUNCHER MINI-APP
   Live catalogue data must come from the shared market application services.
   Never render sample products or simulate supplier/order operations here.
   ═══════════════════════════════════════════ */
export const MarketplaceContent = () => (
  <div className="space-y-4 animate-fade-in">
    <div className="glass-card rounded-2xl p-5 space-y-3">
      <div className="flex items-center gap-2">
        <ShoppingCart className="w-5 h-5 text-primary" />
        <h3 className="text-base font-bold text-foreground">Единый строительный рынок BUILDVERSE</h3>
      </div>
      <p className="text-sm text-muted-foreground leading-relaxed">
        Каталог материалов, изделий, оборудования и услуг должен быть общим для магазина,
        BIM, сметы, проектов и СтройМакса. В карточке предложения должны подтверждаться
        поставщик, техническая спецификация, цена, валюта, единица измерения, наличие,
        регион доставки и время актуальности.
      </p>
    </div>

    <div className="glass-card rounded-2xl p-5 space-y-3 border border-amber-500/20">
      <div className="flex items-center gap-2">
        <Package className="w-5 h-5 text-amber-400" />
        <h4 className="text-sm font-semibold text-foreground">Источник каталога не подключён</h4>
      </div>
      <p className="text-xs text-muted-foreground leading-relaxed">
        Сейчас в репозитории есть доменные модели рынка, проверки предложений и интерфейс
        репозитория, но нет подключённого production-источника каталога и подтверждённых
        предложений поставщиков. Поэтому реальные товары, цены и остатки пока не отображаются.
      </p>
      <p className="text-xs text-muted-foreground leading-relaxed">
        Демонстрационные позиции, фиктивные цены и имитация оформления заказа отключены:
        они не должны выглядеть как реальные коммерческие предложения.
      </p>
    </div>

    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <div className="glass-card rounded-xl p-4 space-y-2">
        <h4 className="text-sm font-semibold text-foreground">Покупателю</h4>
        <p className="text-xs text-muted-foreground leading-relaxed">
          После подключения проверенного каталога здесь появятся поиск и фильтры,
          сравнение предложений, подбор под BIM-спецификацию и проектную смету.
        </p>
      </div>
      <div className="glass-card rounded-xl p-4 space-y-2">
        <h4 className="text-sm font-semibold text-foreground">Поставщику</h4>
        <p className="text-xs text-muted-foreground leading-relaxed">
          Публикация товаров и услуг должна проходить через регистрацию поставщика,
          проверку реквизитов и спецификацию.
        </p>
      </div>
    </div>
  </div>
);