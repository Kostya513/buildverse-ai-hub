import { useState } from "react";
import {
  Search, MapPin, Sparkles, Cloud, Layers, Mountain, TreePine, Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import PageHeader from "@/components/patterns/PageHeader";
import EmptyState from "@/components/patterns/EmptyState";

const geoTabs = [
  { id: "climate", label: "Климат", icon: Cloud },
  { id: "soil", label: "Грунт", icon: Layers },
  { id: "relief", label: "Рельеф", icon: Mountain },
  { id: "eco", label: "Экосистема", icon: TreePine },
  { id: "sun", label: "Солнце", icon: Sun },
];

interface GeoContentProps {
  onNavigate: (id: string) => void;
}

export const GeoContent = ({ onNavigate }: GeoContentProps) => {
  const [activeTab, setActiveTab] = useState("climate");
  const [query, setQuery] = useState("");

  return (
    <div className="space-y-4 animate-fade-in">
      <PageHeader
        eyebrow="Геоинтеллект"
        title="Анализ участка"
        description="Климат, грунт, рельеф и инсоляция — в едином контуре проекта"
      />

      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-3" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск по участку, адресу, координатам..."
            className="input-premium pl-10"
          />
        </div>
        <Button className="btn-premium" onClick={() => onNavigate("chat")}>
          <Sparkles className="w-4 h-4 mr-2" /> AI-анализ
        </Button>
      </div>

      <div className="flex gap-1.5 overflow-x-auto scrollbar-none">
        {geoTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-all duration-300 ${
              activeTab === tab.id
                ? "bg-primary/20 text-primary border border-primary/30"
                : "glass-card text-2 hover:text-1"
            }`}
          >
            <tab.icon className="w-3.5 h-3.5" />
            {tab.label}
          </button>
        ))}
      </div>

      <div className="glass-card rounded-2xl overflow-hidden relative min-h-[320px] h-[400px]">
        <EmptyState
          icon={MapPin}
          title="Карта участка"
          description="Подключите гео-слой для отображения участка и слоёв анализа"
          className="absolute inset-0 border-0 bg-transparent"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="glass-card rounded-xl p-4 space-y-2">
          <h4 className="text-sm font-medium text-1">Климат</h4>
          <p className="text-xs text-2 leading-relaxed">
            Температура, осадки, ветровая нагрузка, снеговой район.
          </p>
        </div>
        <div className="glass-card rounded-xl p-4 space-y-2">
          <h4 className="text-sm font-medium text-1">Грунт</h4>
          <p className="text-xs text-2 leading-relaxed">
            Тип почвы, УГВ, несущая способность, пучинистость.
          </p>
        </div>
        <div className="glass-card rounded-xl p-4 space-y-2">
          <h4 className="text-sm font-medium text-1">Рельеф</h4>
          <p className="text-xs text-2 leading-relaxed">
            Уклоны, высотные отметки, ориентация по сторонам света.
          </p>
        </div>
      </div>
    </div>
  );
};
