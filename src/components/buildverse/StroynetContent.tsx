import { useState } from "react";
import { User, Building2, PenTool, Plus, ThumbsUp, MessageSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import PageHeader from "@/components/patterns/PageHeader";

const postsMock = [
  { id: 1, author: "Иван Петров", role: "Частный застройщик", icon: User, title: "Какой фундамент выбрать для суглинка?", text: "Участок 12 соток, суглинок, УГВ 1.8 м. Планирую одноэтажный дом 120 м². Свайный или плита?", tags: ["#Фундамент"], likes: 12, replies: 8 },
  { id: 2, author: "ООО «СтройГрад»", role: "Подрядчик", icon: Building2, title: "Ищем заказы на фундаментные работы — МО", text: "Бригада 8 человек, опыт 12 лет. Делаем УШП, свайно-ростверковые, монолитные плиты.", tags: ["#Фундамент", "#Инвестиции"], likes: 5, replies: 3 },
  { id: 3, author: "Анна Сидорова", role: "Архитектор", icon: PenTool, title: "3D-концепт эко-дома с зелёной кровлей", text: "Разработала проект пассивного дома 180 м² с зелёной кровлей и солнечными панелями.", tags: ["#Эко", "#УмныйДом"], likes: 24, replies: 15 },
  { id: 4, author: "Дмитрий Козлов", role: "Самозанятый", icon: User, title: "Опыт установки умного дома на базе Zigbee", text: "Поставил 40 датчиков, автоматизировал отопление и освещение. Экономия 30% на электричестве.", tags: ["#УмныйДом"], likes: 18, replies: 11 },
];

const channels = ["Все", "#Фундамент", "#УмныйДом", "#Эко", "#Инвестиции"];

export const StroynetContent = ({ onRequestAuth }: { onRequestAuth?: () => void }) => {
  const [channel, setChannel] = useState("Все");
  const filtered = channel === "Все" ? postsMock : postsMock.filter((p) => p.tags.includes(channel));

  return (
    <div className="space-y-4 animate-fade-in">
      <PageHeader
        eyebrow="Стройнет"
        title="Профессиональное сообщество"
        description="Вопросы, опыт и предложения от участников рынка"
      />

      <div className="flex gap-1.5 overflow-x-auto scrollbar-none">
        {channels.map((c) => (
          <button key={c} type="button" onClick={() => setChannel(c)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-all ${channel === c ? "bg-primary/20 text-primary border border-primary/30" : "glass-card text-2 hover:text-1"}`}
          >{c}</button>
        ))}
      </div>

      <Button className="w-full btn-premium justify-between" onClick={onRequestAuth}>
        <span className="inline-flex items-center"><Plus className="w-4 h-4 mr-2" /> Создать пост</span>
        <span className="text-[10px] text-3 font-normal">Только для зарегистрированных</span>
      </Button>

      {filtered.map((post) => (
        <div key={post.id} className="glass-card rounded-xl p-4 space-y-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-primary/20 flex items-center justify-center">
              <post.icon className="w-4 h-4 text-primary" />
            </div>
            <div>
              <p className="text-sm font-medium text-1">{post.author}</p>
              <p className="text-[11px] text-3">{post.role}</p>
            </div>
          </div>
          <h4 className="text-sm font-medium text-1">{post.title}</h4>
          <p className="text-xs text-2 leading-relaxed">{post.text}</p>
          <div className="flex items-center gap-2 flex-wrap">
            {post.tags.map((tag) => (
              <span key={tag} className="text-[11px] text-primary bg-primary/10 px-2 py-0.5 rounded-full">{tag}</span>
            ))}
          </div>
          <div className="flex gap-3 pt-1">
            <button type="button" className="flex items-center gap-1 text-xs text-3 hover:text-primary transition-colors">
              <ThumbsUp className="w-3.5 h-3.5" /> {post.likes}
            </button>
            <button type="button" className="flex items-center gap-1 text-xs text-3 hover:text-primary transition-colors">
              <MessageSquare className="w-3.5 h-3.5" /> {post.replies}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
};
