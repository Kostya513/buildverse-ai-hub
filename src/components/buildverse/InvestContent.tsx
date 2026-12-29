import { useState } from "react";
import {
  TrendingUp, Filter, Star, Briefcase, ArrowRight, X, Heart, Share2, Eye, Clock, MapPin,
} from "lucide-react";
import { Button } from "@/components/ui/button";

/* ═══════════════════════════════════════════
   INVESTMENTS
   ═══════════════════════════════════════════ */
const investProjects = [
  { id: 1, title: "ЖК «Северная долина»", type: "ЖК", status: "Ищут инвестора", region: "Москва", budget: "2.4 млрд ₽", roi: "18%", area: "45 000 м²", deadline: "Q3 2027", image: "https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?w=400" },
  { id: 2, title: "ТЦ «Галактика»", type: "ТЦ", status: "Ищут подрядчика", region: "МО", budget: "890 млн ₽", roi: "14%", area: "12 000 м²", deadline: "Q1 2027", image: "https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?w=400" },
  { id: 3, title: "Мост через Москву-реку", type: "Инфраструктура", status: "Строится", region: "Москва", budget: "5.1 млрд ₽", roi: "—", area: "2.3 км", deadline: "Q4 2028", image: "https://images.unsplash.com/photo-1477959858617-67f85cf4f1df?w=400" },
];

const investTypes = ["Все", "ЖК", "ТЦ", "Инфраструктура"];
const investStatuses = ["Все", "Ищут инвестора", "Ищут подрядчика", "Строится", "Готов"];
const investRegions = ["Все", "Москва", "МО", "СПб", "Казань"];

export const InvestContent = () => {
  const [type, setType] = useState("Все");
  const [status, setStatus] = useState("Все");
  const [region, setRegion] = useState("Все");
  const [selected, setSelected] = useState(null);

  const filtered = investProjects.filter((p) =>
    (type === "Все" || p.type === type) &&
    (status === "Все" || p.status === status) &&
    (region === "Все" || p.region === region)
  );

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex flex-wrap gap-2">
        {investTypes.map((t) => (
          <button key={t} onClick={() => setType(t)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${type === t ? "bg-primary/20 text-primary border border-primary/30" : "glass-card text-muted-foreground hover:text-foreground"}`}
          >{t}</button>
        ))}
        {investStatuses.map((s) => (
          <button key={s} onClick={() => setStatus(s)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${status === s ? "bg-primary/20 text-primary border border-primary/30" : "glass-card text-muted-foreground hover:text-foreground"}`}
          >{s}</button>
        ))}
        {investRegions.map((r) => (
          <button key={r} onClick={() => setRegion(r)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${region === r ? "bg-primary/20 text-primary border border-primary/30" : "glass-card text-muted-foreground hover:text-foreground"}`}
          >{r}</button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((p) => (
          <div key={p.id} className="glass-card-hover rounded-2xl overflow-hidden cursor-pointer" onClick={() => setSelected(p)}>
            <div className="h-32 bg-secondary/50 flex items-center justify-center">
              <Briefcase className="w-8 h-8 text-primary/40" />
            </div>
            <div className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-wider text-primary">{p.type}</span>
                <span className="text-[10px] text-muted-foreground">{p.region}</span>
              </div>
              <h4 className="text-sm font-bold text-foreground">{p.title}</h4>
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">{p.budget}</span>
                <span className="text-primary font-medium">{p.roi}</span>
              </div>
              <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                <Clock className="w-3 h-3" /> {p.deadline}
              </div>
            </div>
          </div>
        ))}
      </div>

      {filtered.length === 0 && (
        <div className="glass-card rounded-2xl p-8 text-center">
          <TrendingUp className="w-8 h-8 text-muted-foreground/40 mx-auto mb-2" />
          <p className="text-sm text-muted-foreground">Нет проектов по выбранным фильтрам</p>
        </div>
      )}
    </div>
  );
};