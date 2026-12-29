import { Bot } from "lucide-react";
import StaticPage from "./StaticPage";
import ProfilePage from "./ProfilePage";
import SettingsPage from "./SettingsPage";
import PartnersPage from "./PartnersPage";
import PrivacyPage from "./PrivacyPage";
import HelpPage from "./HelpPage";
import PricingPage from "./PricingPage";
import EstimatePage from "./EstimatePage";
import DigitalPassportPage from "./DigitalPassportPage";
import ProjectsPage from "./ProjectsPage";
import DocumentsPage from "./DocumentsPage";
import NotificationsPage from "./NotificationsPage";
import { AIChatContent } from "./AIChatContent";
import { GeoContent } from "./GeoContent";
import { StroynetContent } from "./StroynetContent";
import { MarketplaceContent } from "./MarketplaceContent";
import { InvestContent } from "./InvestContent";
import { ContractorsContent } from "./ContractorsContent";
import type { useChats } from "@/hooks/useChats";

interface CenterZoneProps {
  activeSection: string;
  onRequestAuth: () => void;
  onNavigate: (id: string) => void;
  userRole?: string | null;
  chatHook?: ReturnType<typeof useChats>;
}

const sectionTitles: Record<string, string> = {
  geo: "Геоинтеллект",
  projects: "Мои проекты",
  documents: "Документы проекта",
  stroynet: "Стройнет",
  invest: "Инвестиции",
  market: "Маркетплейс",
  contractors: "Подрядчики",
  estimate: "Смета",
  passport: "Цифровой паспорт",
  notifications: "Уведомления",
  profile: "Профиль",
  settings: "Настройки",
  about: "О нас",
  tariffs: "Тарифы",
  partners: "Партнёры",
  privacy: "Конфиденциальность",
  help: "Помощь",
};

const CenterZone = ({ activeSection, onRequestAuth, onNavigate, userRole, chatHook }: CenterZoneProps) => {
  const staticPages = ["about"];

  const renderContent = () => {
    if (staticPages.includes(activeSection)) return <StaticPage slug={activeSection} />;
    if (activeSection === "tariffs") return <PricingPage />;
    if (activeSection === "estimate") return <EstimatePage onNavigate={onNavigate} />;
    if (activeSection === "passport") return <DigitalPassportPage onNavigate={onNavigate} />;
    if (activeSection === "notifications") return <NotificationsPage onNavigate={onNavigate} />;
    if (activeSection === "partners") return <PartnersPage />;
    if (activeSection === "privacy") return <PrivacyPage />;
    if (activeSection === "help") return <HelpPage />;
    if (activeSection === "profile") return <ProfilePage />;
    if (activeSection === "settings") return <SettingsPage />;

    switch (activeSection) {
      case "chat":
        return <AIChatContent onNavigate={onNavigate} userRole={userRole} chatHook={chatHook} />;
      case "geo":
        return <GeoContent onNavigate={onNavigate} />;
      case "projects":
        return <ProjectsPage onNavigate={onNavigate} />;
      case "documents":
        return <DocumentsPage onNavigate={onNavigate} />;
      case "stroynet":
        return <StroynetContent onRequestAuth={onRequestAuth} />;
      case "market":
        return <MarketplaceContent />;
      case "invest":
        return <InvestContent />;
      case "contractors":
        return <ContractorsContent />;
      default:
        return null;
    }
  };

  return (
    <div className="flex-1 min-w-0 flex flex-col gap-2">
      {activeSection !== "chat" && (
        <div className="flex items-center justify-between px-1">
          <h2 className="text-lg font-light text-foreground tracking-wide">
            {sectionTitles[activeSection] || activeSection}
          </h2>
          <button
            onClick={() => onNavigate("chat")}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-primary transition-colors duration-300"
          >
            <Bot className="w-3.5 h-3.5" />
            ← Вернуться в чат
          </button>
        </div>
      )}

      <div className={`flex-1 ${activeSection === "chat" ? "" : "overflow-y-auto scrollbar-none"}`}>
        {renderContent()}
      </div>
    </div>
  );
};

export default CenterZone;
