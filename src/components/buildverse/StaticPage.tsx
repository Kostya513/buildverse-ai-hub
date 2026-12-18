import ReactMarkdown from "react-markdown";

interface StaticPageProps {
  slug: string;
}

const StaticPage = ({ slug }: StaticPageProps) => (
  <div className="glass-card rounded-2xl p-6 animate-fade-in">
    <h2 className="text-lg font-semibold text-foreground mb-2">Документ готовится к публикации</h2>
    <p className="text-sm text-muted-foreground">
      Раздел «{slug}» пока не содержит утверждённого публичного текста. Мы не загружаем документы из удалённой базы и не показываем неподтверждённые юридические условия.
    </p>
  </div>
);

export default StaticPage;
