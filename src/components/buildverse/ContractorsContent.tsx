import { useState } from "react";
import { Wrench, Star, ArrowRight, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import PageHeader from "@/components/patterns/PageHeader";
import EmptyState from "@/components/patterns/EmptyState";
import StatusBadge from "@/components/patterns/StatusBadge";

const contractorsMock = [
  { id: 1, name: "ФундаментПро", workType: "Фундаментные работы", region: "Москва", rating: 4.9, reviews: 127, experience: "12 лет", team: "25 чел", verified: true },
  { id: 2, name: "ОтделкаЛюкс", workType: "Отделка", region: "МО", rating: 4.7, reviews: 89, experience: "8 лет", team: "18 чел", verified: true },
  { id: 3, name: "ИнжСети", workType: "Инженерия", region: "СПб", rating: 4.8, reviews: 64, experience: "15 лет", team: "30 чел", verified: false },
  { id: 4, name: "КаркасСтрой", workType: "Каркас", region: "Москва", rating: 4.6, reviews: 45, experience: "6 лет", team: "40 чел", verified: true },
];

const contractorWorkTypes = ["Все", "Фундаментные работы", "Отделка", "Инженерия", "Каркас"];
const contractorRegions = ["Все", "Москва", "МО", "СПб"];

export const ContractorsContent = () => {
  const [workType, setWorkType] = useState("Все");
  const [region, setRegion] = useState("Все");
  const [query, setQuery] = useState("");

  const filtered = contractorsMock.filter((c) =>
    (workType === "Все" || c.workType === workType) &&
    (region === "Все" || c.region === region) &&
    (query === "" || c.name.toLowerCase().includes(query.toLowerCase()))
  );

  return (
    <div className="space-y-4 animate-fade-in">
      <PageHeader
        eyebrow="Подрядчики"
        title="Поиск и найм"
        description="Проверенные бригады и компании по типу работ и региону"
      />

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-3" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Поиск подрядчика..." className="input-premium pl-10" />
        </div>
        {contractorWorkTypes.map((t) => (
          <button key={t} type="button" onClick={() => setWorkType(t)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${workType === t ? "bg-primary/20 text-primary border border-primary/30" : "glass-card text-2 hover:text-1"}`}
          >{t}</button>
        ))}
        {contractorRegions.map((r) => (
          <button key={r} type="button" onClick={() => setRegion(r)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${region === r ? "bg-primary/20 text-primary border border-primary/30" : "glass-card text-2 hover:text-1"}`}
          >{r}</button>
        ))}
      </div>

      <div className="space-y-3">
        {filtered.map((c) => (
          <div key={c.id} className="glass-card-hover rounded-2xl p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-sm font-medium text-1">{c.name}</h4>
                  {c.verified && <StatusBadge tone="success">Проверен</StatusBadge>}
                </div>
                <p className="text-xs text-2">{c.workType} · {c.region}</p>
                <div className="flex items-center gap-3 text-[11px] text-3 flex-wrap">
                  <span className="flex items-center gap-1 text-primary"><Star className="w-3 h-3" /> {c.rating}</span>
                  <span>{c.reviews} отзывов</span>
                  <span>{c.experience}</span>
                  <span>{c.team}</span>
                </div>
              </div>
              <Button className="btn-premium text-xs shrink-0">Смотреть профиль <ArrowRight className="w-3 h-3 ml-1" /></Button>
            </div>
          </div>
        ))}
      </div>

      {filtered.length === 0 && (
        <EmptyState
          icon={Wrench}
          title="Подрядчики не найдены"
          description="Измените фильтры или поисковый запрос"
        />
      )}
    </div>
  );
};
