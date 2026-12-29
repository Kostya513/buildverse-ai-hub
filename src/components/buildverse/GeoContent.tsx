import { useState } from "react";
import {
  Search, MapPin, Sparkles, Cloud, Layers, Mountain, TreePine, Sun,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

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
      <div className="flex items-center gap-2">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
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
            onClick={() => setActiveTab(tab.id)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-all duration-300 ${
              activeTab === tab.id
                ? "bg-primary/20 text-primary border border-primary/30"
                : "glass-card text-muted-foreground hover:text-foreground"
            }`}
          >
            <tab.icon className="w-3.5 h-3.5" />
            {tab.label}
          </button>
        ))}
      </div>

      <div className="glass-card rounded-2xl overflow-hidden relative h-[400px]">
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-center space-y-2">
            <MapPin className="w-8 h-8 text-primary/50 mx-auto" />
            <p className="text-sm text-muted-foreground">Карта участка</p>
            <p className="text-xs text-muted-foreground/70">Подключите гео-слой для отображения</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="glass-card rounded-xl p-4 space-y-2">
          <h4 className="text-sm font-medium text-foreground">Климат</h4>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Температура, осадки, ветровая нагрузка, снеговой район.
          </p>
        </div>
        <div className="glass-card rounded-xl p-4 space-y-2">
          <h4 className="text-sm font-medium text-foreground">Грунт</h4>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Тип почвы, УГВ, несущая способность, пучинистость.
          </p>
        </div>
        <div className="glass-card rounded-xl p-4 space-y-2">
          <h4 className="text-sm font-medium text-foreground">Рельеф</h4>
          <p className="text-xs text-muted-foreground leading-relaxed">
            Уклоны, высотные отметки, ориентация по сторонам света.
          </p>
        </div>
      </div>
    </div>
  );
};
