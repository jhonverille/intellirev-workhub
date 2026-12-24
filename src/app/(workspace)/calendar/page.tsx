"use client";

import { SectionHeader } from "@/components/ui/section-header";
import { Calendar } from "@/components/ui/calendar";
import { useWorkHub } from "@/lib/work-hub-store";

export default function CalendarPage() {
  const { data } = useWorkHub();

  return (
    <div className="space-y-8">
      <SectionHeader
        eyebrow="Timeline"
        title="Calendar"
        description="Task due dates and project deadlines, month by month."
      />

      <Calendar 
        tasks={data.tasks} 
        projects={data.projects} 
        startWeekOnMonday={data.settings.preferences.startWeekOnMonday}
      />
    </div>
  );
}
