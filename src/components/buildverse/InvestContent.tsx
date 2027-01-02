import { useState } from "react";
import { TrendingUp, Briefcase, Clock } from "lucide-react";
import PageHeader from "@/components/patterns/PageHeader";
import EmptyState from "@/components/patterns/EmptyState";

const investProjects = [
  { id: 1, title: "ЖК «Северная долина»", type: "ЖК", status: "Ищут инвестора", region: "Москва", budget: "2.4 млрд ₽", roi: "18%", area: "45 000 м²", deadline: "Q3 2027" },
  { id: 2, title: "ТЦ «Галактика»", type: "ТЦ", status: "Ищут подрядчика", region: "МО", budget: "890 млн ₽", roi: "14%", area: "12 000 м²", deadline: "Q1 2027" },
  { id: 3, title: "Мост через Москву-реку", type: "Инфраструктура", status: "Строится", region: "Москва", budget: "5.1 млрд ₽", roi: "—", area: "2.3 км", deadline: "Q4 2028" },
];

const investTypes = ["Все", "ЖК", "ТЦ", "Инфраструктура"];
const investStatuses = ["Все", "Ищут инвестора", "Ищут подрядчика", "Строится", "Готов"];
const investRegions = ["Все", "Москва", "МО", "СПб", "Казань"];

export const InvestContent = () => {
  const [type, setType] = useState("Все");
  const [status, setStatus] = useState("Все");
  const [region, setRegion] = useState("Все");

  const filtered = investProjects.filter((p) =>
    (type === "Все" || p.type === type) &&
    (status === "Все" || p.status === status) &&
    (region === "Все" || p.region === region)
  );

  return (
    <div className="space-y-4 animate-fade-in">
      <PageHeader
        eyebrow="Инвестиции"
        title="Публичные инвестпроекты"
        description="Отбор по типу, статусу и региону"
      />

      <div className="flex flex-wrap gap-2">
        {investTypes.map((t) => (
          <button key={t} type="button" onClick={() => setType(t)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${type === t ? "bg-primary/20 text-primary border border-primary/30" : "glass-card text-2 hover:text-1"}`}
          >{t}</button>
        ))}
        {investStatuses.map((s) => (
          <button key={s} type="button" onClick={() => setStatus(s)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${status === s ? "bg-primary/20 text-primary border border-primary/30" : "glass-card text-2 hover:text-1"}`}
          >{s}</button>
        ))}
        {investRegions.map((r) => (
          <button key={r} type="button" onClick={() => setRegion(r)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${region === r ? "bg-primary/20 text-primary border border-primary/30" : "glass-card text-2 hover:text-1"}`}
          >{r}</button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((p) => (
          <div key={p.id} className="glass-card-hover rounded-2xl overflow-hidden">
            <div className="h-28 surface-2 flex items-center justify-center border-0 border-b border-white/5">
              <Briefcase className="w-8 h-8 text-primary/40" />
            </div>
            <div className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="label-caps text-primary">{p.type}</span>
                <span className="text-[10px] text-3">{p.region}</span>
              </div>
              <h4 className="text-sm font-medium text-1">{p.title}</h4>
              <div className="flex items-center justify-between text-xs">
                <span className="text-2">{p.budget}</span>
                <span className="text-primary font-medium">{p.roi}</span>
              </div>
              <div className="flex items-center gap-1 text-[11px] text-3">
                <Clock className="w-3 h-3" /> {p.deadline}
              </div>
            </div>
          </div>
        ))}
      </div>

      {filtered.length === 0 && (
        <EmptyState
          icon={TrendingUp}
          title="Нет проектов по фильтрам"
          description="Сбросьте тип, статус или регион"
        />
      )}
    </div>
  );
};
