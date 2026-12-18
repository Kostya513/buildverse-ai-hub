import { useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Loader2, Save } from "lucide-react";

const roleLabels: Record<string, string> = {
  private: "Частное лицо", "self-employed": "Самозанятый", ip: "ИП",
  ooo: "ООО / Девелопер", supplier: "Поставщик", architect: "Архитектор", demo: "Демо-профиль",
};

const ProfilePage = () => {
  const { user, profile, updateProfile } = useAuth();
  const [displayName, setDisplayName] = useState(profile.display_name || "");
  const [inn, setInn] = useState(profile.inn || "");
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await updateProfile({ display_name: displayName, inn: inn || null });
      toast.success("Профиль сохранён локально на этом устройстве");
    } catch { toast.error("Не удалось сохранить профиль"); }
    finally { setSaving(false); }
  };

  return (
    <div className="animate-fade-in space-y-4 max-w-md">
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-amber-200">
        Демо-профиль. Данные хранятся только в локальном браузере и не являются подтверждённой учётной записью.
      </div>
      <div className="glass-card rounded-2xl p-6 space-y-4">
        <h3 className="text-lg font-bold text-foreground">Профиль</h3>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Локальный идентификатор</Label>
          <p className="text-sm text-foreground">{user.email}</p>
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Режим</Label>
          <p className="text-sm text-primary">{roleLabels[profile.role] || "Демо-профиль"}</p>
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">Имя</Label>
          <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} className="bg-white/5 border-white/10 text-foreground" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs text-muted-foreground">ИНН (демо-данные)</Label>
          <Input value={inn} onChange={(e) => setInn(e.target.value)} className="bg-white/5 border-white/10 text-foreground" />
        </div>
        <Button onClick={handleSave} disabled={saving} className="w-full bg-primary/20 hover:bg-primary/30 text-primary border border-primary/30">
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <><Save className="w-4 h-4 mr-2" /> Сохранить</>}
        </Button>
      </div>
      <div className="glass-card rounded-2xl p-6 space-y-2">
        <h3 className="text-lg font-bold text-foreground">Безопасность учётной записи</h3>
        <p className="text-sm text-muted-foreground">Управление паролем недоступно: в локальном демо-режиме нет серверной авторизации.</p>
      </div>
    </div>
  );
};

export default ProfilePage;
