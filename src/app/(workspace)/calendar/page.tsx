"use client";

import { useRouter } from "next/navigation";
import { SectionHeader } from "@/components/ui/section-header";
import { Calendar } from "@/components/ui/calendar";
import { useWorkHub } from "@/lib/work-hub-store";

export default function CalendarPage() {
  const router = useRouter();
  const { data, setOpenItem } = useWorkHub();

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Timeline"
        title="Calendar"
        description="Task due dates and project deadlines, month by month. Choose one to open it."
      />

      <Calendar 
        tasks={data.tasks} 
        projects={data.projects} 
        startWeekOnMonday={data.settings.preferences.startWeekOnMonday}
        onOpenItem={(type, id) => {
          setOpenItem({ type, id });
          router.push(`/${type}`);
        }}
      />
    </div>
  );
}
