import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetFooter } from "@/components/ui/sheet";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { cn } from "@/lib/utils";
import {
  Calendar as CalendarIcon,
  Clock,
  Settings,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  CalendarDays,
  CalendarCheck,
  User,
  Phone,
  Plus,
  List,
  LayoutGrid,
} from "lucide-react";
import { PageHeader } from "@/components/layout/PageHeader";
import { SchedulingSettingsCard } from "@/components/scheduling/SchedulingSettingsCard";
import { StatCard } from "@/components/layout/StatCard";
import { EmptyState } from "@/components/layout/EmptyState";
import { LoadingState } from "@/components/layout/LoadingState";
import {
  format,
  startOfMonth,
  endOfMonth,
  eachDayOfInterval,
  isSameMonth,
  isSameDay,
  addMonths,
  subMonths,
  addWeeks,
  subWeeks,
  addDays,
  subDays,
  startOfWeek,
  endOfWeek,
} from "date-fns";

interface AppointmentMetadata {
  aiCollectedPhone?: string;
  verifiedPhone?: string;
  phoneDiscrepancy?: boolean;
  aiCollectedName?: string;
  verifiedName?: string;
}

interface Appointment {
  id: string;
  userId: string;
  callId: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string | null;
  scheduledFor: string;
  duration: number;
  serviceName: string | null;
  status: string;
  notes: string | null;
  metadata: AppointmentMetadata | null;
  createdAt: string;
}

interface AppointmentSettings {
  id: string;
  userId: string;
  allowOverlap: boolean;
  bufferTime: number;
  maxPerDay: number | null;
  workingHoursStart: string;
  workingHoursEnd: string;
  workingDays: string[];
  createdAt: string;
  updatedAt: string;
}

const defaultSettings: Partial<AppointmentSettings> = {
  allowOverlap: false,
  bufferTime: 15,
  maxPerDay: null,
  workingHoursStart: "09:00",
  workingHoursEnd: "17:00",
  workingDays: ["monday", "tuesday", "wednesday", "thursday", "friday"],
};

const defaultNewAppointment = {
  contactName: "",
  contactPhone: "",
  contactEmail: "",
  appointmentDate: format(new Date(), "yyyy-MM-dd"),
  appointmentTime: "09:00",
  duration: 30,
  serviceName: "",
  notes: "",
  status: "scheduled",
};

const statusStyles: Record<string, string> = {
  scheduled: "text-primary border-primary/30",
  confirmed: "text-success border-success/30",
  completed: "text-muted-foreground border-border",
  cancelled: "text-destructive border-destructive/30",
  no_show: "text-warning border-warning/30",
};

function getStatusStyle(status: string) {
  return statusStyles[status] || statusStyles.scheduled;
}

export default function AppointmentsPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [view, setView] = useState<"day" | "week" | "month">("month");
  const [currentDate, setCurrentDate] = useState(new Date());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsData, setSettingsData] = useState<Partial<AppointmentSettings>>(defaultSettings);
  const [mobileTab, setMobileTab] = useState<"calendar" | "list">("calendar");
  const [createOpen, setCreateOpen] = useState(false);
  const [newAppointment, setNewAppointment] = useState(defaultNewAppointment);

  const { data: appointments = [], isLoading } = useQuery<Appointment[]>({
    queryKey: ["/api/flow-automation/appointments"],
  });

  const { data: settings } = useQuery<AppointmentSettings>({
    queryKey: ["/api/flow-automation/appointment-settings"],
  });

  useEffect(() => {
    // Don't resync while the settings sheet is open -- a background refetch (window focus,
    // reconnect, another mutation invalidating this query) would otherwise silently overwrite
    // the user's in-progress, unsaved edits with the server's last-saved values.
    if (settings && !settingsOpen) {
      setSettingsData(settings);
    }
  }, [settings, settingsOpen]);

  const saveSettingsMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        allowOverlap: settingsData.allowOverlap ?? false,
        bufferTime: settingsData.bufferTime ?? 15,
        maxPerDay: settingsData.maxPerDay ?? null,
        workingHoursStart: settingsData.workingHoursStart || "09:00",
        workingHoursEnd: settingsData.workingHoursEnd || "17:00",
        workingDays: settingsData.workingDays || ["monday", "tuesday", "wednesday", "thursday", "friday"],
      };

      const res = await apiRequest("PUT", "/api/flow-automation/appointment-settings", payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/appointment-settings"] });
      toast({ title: t("appointments.toast.settingsSaved") });
      setSettingsOpen(false);
    },
    onError: (error: any) => {
      toast({
        title: t("appointments.toast.settingsFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const createAppointmentMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        contactName: newAppointment.contactName,
        contactPhone: newAppointment.contactPhone,
        contactEmail: newAppointment.contactEmail || null,
        appointmentDate: newAppointment.appointmentDate,
        appointmentTime: newAppointment.appointmentTime,
        duration: newAppointment.duration,
        serviceName: newAppointment.serviceName || null,
        notes: newAppointment.notes || null,
        status: newAppointment.status,
      };
      const res = await apiRequest("POST", "/api/flow-automation/appointments", payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/flow-automation/appointments"] });
      toast({ title: t("appointments.toast.appointmentCreated") });
      setCreateOpen(false);
      setNewAppointment(defaultNewAppointment);
    },
    onError: (error: any) => {
      toast({
        title: t("appointments.toast.appointmentCreateFailed"),
        description: error.message,
        variant: "destructive",
      });
    },
  });

  const getAppointmentsForDate = (date: Date) => {
    return appointments
      .filter((apt) => isSameDay(new Date(apt.scheduledFor), date))
      .sort((a, b) => new Date(a.scheduledFor).getTime() - new Date(b.scheduledFor).getTime());
  };

  const getMonthDays = () => {
    const start = startOfWeek(startOfMonth(currentDate));
    const end = endOfWeek(endOfMonth(currentDate));
    return eachDayOfInterval({ start, end });
  };

  const getWeekDays = () => {
    const start = startOfWeek(currentDate);
    const end = endOfWeek(currentDate);
    return eachDayOfInterval({ start, end });
  };

  const handlePrevious = () => {
    if (view === "day") setCurrentDate(subDays(currentDate, 1));
    else if (view === "week") setCurrentDate(subWeeks(currentDate, 1));
    else setCurrentDate(subMonths(currentDate, 1));
  };

  const handleNext = () => {
    if (view === "day") setCurrentDate(addDays(currentDate, 1));
    else if (view === "week") setCurrentDate(addWeeks(currentDate, 1));
    else setCurrentDate(addMonths(currentDate, 1));
  };

  const handleToday = () => {
    setCurrentDate(new Date());
  };

  const toggleWorkingDay = (day: string) => {
    const workingDays = settingsData.workingDays || [];
    if (workingDays.includes(day)) {
      setSettingsData({ ...settingsData, workingDays: workingDays.filter((d) => d !== day) });
    } else {
      setSettingsData({ ...settingsData, workingDays: [...workingDays, day] });
    }
  };

  const calendarDays = [
    { key: "sun", label: t("appointments.calendar.days.sun") },
    { key: "mon", label: t("appointments.calendar.days.mon") },
    { key: "tue", label: t("appointments.calendar.days.tue") },
    { key: "wed", label: t("appointments.calendar.days.wed") },
    { key: "thu", label: t("appointments.calendar.days.thu") },
    { key: "fri", label: t("appointments.calendar.days.fri") },
    { key: "sat", label: t("appointments.calendar.days.sat") },
  ];

  const workingDayOptions = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

  if (isLoading) {
    return (
      <LoadingState label={t("appointments.loading")} />
    );
  }

  const totalAppointments = appointments.length;
  const upcomingAppointments = appointments.filter(apt => new Date(apt.scheduledFor) > new Date()).length;
  const completedAppointments = appointments.filter(apt => apt.status === "completed").length;
  const cancelledAppointments = appointments.filter(apt => apt.status === "cancelled").length;

  const upcomingList = appointments
    .filter((apt) => new Date(apt.scheduledFor) >= new Date())
    .sort((a, b) => new Date(a.scheduledFor).getTime() - new Date(b.scheduledFor).getTime());

  const headerLabel =
    view === "day"
      ? format(currentDate, "MMMM d, yyyy")
      : view === "week"
      ? `${format(startOfWeek(currentDate), "MMM d")} – ${format(endOfWeek(currentDate), "MMM d, yyyy")}`
      : format(currentDate, "MMMM yyyy");

  const renderEventChip = (apt: Appointment, compact = true) => (
    <div
      key={apt.id}
      className={cn(
        "text-xs p-1.5 rounded border truncate bg-soft-blue border-primary/20 text-primary",
        apt.status !== "scheduled" && apt.status !== "confirmed" && getStatusStyle(apt.status)
      )}
      title={`${apt.contactName} - ${format(new Date(apt.scheduledFor), "h:mm a")}`}
      data-testid={`appointment-${apt.id}`}
    >
      <Clock className="h-3 w-3 inline mr-1" />
      {format(new Date(apt.scheduledFor), "h:mm a")}
      {!compact && <span className="ml-1 font-medium">{apt.contactName}</span>}
    </div>
  );

  const renderAgendaCard = (apt: Appointment) => (
    <Card key={apt.id} className="hover-elevate" data-testid={`agenda-appointment-${apt.id}`}>
      <CardContent className="p-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <User className="h-4 w-4 text-muted-foreground" />
              <span className="font-semibold">{apt.contactName}</span>
              <Badge variant="outline" className={getStatusStyle(apt.status)}>
                {apt.status}
              </Badge>
              {apt.metadata?.phoneDiscrepancy && (
                <Badge variant="outline" className="text-warning border-warning/30">
                  <AlertCircle className="h-3 w-3 mr-1" />
                  {t("appointments.phoneMismatch")}
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Phone className="h-3.5 w-3.5" />
              <span>{apt.contactPhone}</span>
              {apt.serviceName && <span>• {apt.serviceName}</span>}
            </div>
          </div>
          <div className="text-right">
            <div className="font-medium flex items-center gap-1 justify-end">
              <Clock className="h-3.5 w-3.5 text-muted-foreground" />
              {format(new Date(apt.scheduledFor), "h:mm a")}
            </div>
            <div className="text-xs text-muted-foreground">
              {t("appointments.durationMinutes", { count: apt.duration })}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("appointments.title")}
        description={t("appointments.subtitle")}
        icon={CalendarDays}
        testId="text-page-title"
        actions={
          <div className="flex items-center gap-2">
            <Button
              onClick={() => setSettingsOpen(true)}
              variant="outline"
              data-testid="button-settings"
            >
              <Settings className="h-4 w-4 mr-2" />
              {t("common.settings")}
            </Button>
            <Button
              onClick={() => {
                // Refresh the default date each time — defaultNewAppointment was computed once
                // at module load, so a tab left open across midnight would otherwise prefill
                // yesterday's date.
                setNewAppointment({ ...defaultNewAppointment, appointmentDate: format(new Date(), "yyyy-MM-dd") });
                setCreateOpen(true);
              }}
              data-testid="button-create-appointment"
            >
              <Plus className="h-4 w-4 mr-2" />
              {t("appointments.addAppointment")}
            </Button>
          </div>
        }
      />

      <SchedulingSettingsCard />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label={t("appointments.stats.total")} value={totalAppointments} icon={CalendarDays} accent="rose" />
        <StatCard label={t("appointments.stats.upcoming")} value={upcomingAppointments} icon={Clock} accent="amber" />
        <StatCard label={t("appointments.stats.completed")} value={completedAppointments} icon={CalendarCheck} accent="emerald" />
        <StatCard label={t("appointments.stats.cancelled")} value={cancelledAppointments} icon={AlertCircle} accent="slate" />
      </div>

      {/* Mobile calendar/list toggle */}
      <div className="md:hidden">
        <Tabs value={mobileTab} onValueChange={(v: any) => setMobileTab(v)}>
          <TabsList className="grid grid-cols-2 w-full">
            <TabsTrigger value="calendar" data-testid="tab-mobile-calendar">
              <LayoutGrid className="h-4 w-4 mr-2" />
              {t("appointments.calendar.month")}
            </TabsTrigger>
            <TabsTrigger value="list" data-testid="tab-mobile-list">
              <List className="h-4 w-4 mr-2" />
              {t("appointments.upcomingAppointments")}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className={cn("lg:col-span-2", mobileTab === "list" ? "hidden md:block" : "block")}>
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between flex-wrap gap-3">
                <div className="flex items-center gap-3">
                  <Button variant="outline" size="sm" onClick={handlePrevious} data-testid="button-prev">
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleToday} data-testid="button-today">
                    {t("appointments.calendar.today")}
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleNext} data-testid="button-next">
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
                <h2 className="text-lg font-semibold" data-testid="text-current-period">
                  {headerLabel}
                </h2>
                <Tabs value={view} onValueChange={(v: any) => setView(v)}>
                  <TabsList>
                    <TabsTrigger value="day" data-testid="tab-day">{t("appointments.calendar.day")}</TabsTrigger>
                    <TabsTrigger value="week" data-testid="tab-week">{t("appointments.calendar.week")}</TabsTrigger>
                    <TabsTrigger value="month" data-testid="tab-month">{t("appointments.calendar.month")}</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
            </CardHeader>
            <CardContent>
              {view === "month" && (
                <div>
                  <div className="grid grid-cols-7 gap-2 mb-2">
                    {calendarDays.map((day) => (
                      <div key={day.key} className="text-center text-sm font-semibold text-muted-foreground py-2">
                        {day.label}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-2">
                    {getMonthDays().map((day, index) => {
                      const dayAppointments = getAppointmentsForDate(day);
                      const isCurrentMonth = isSameMonth(day, currentDate);
                      const isToday = isSameDay(day, new Date());

                      return (
                        <div
                          key={index}
                          className={`min-h-24 p-2 border rounded-md ${
                            !isCurrentMonth ? "bg-muted/30 text-muted-foreground" : ""
                          } ${isToday ? "border-primary bg-primary/5" : ""} hover-elevate`}
                          data-testid={`calendar-day-${format(day, "yyyy-MM-dd")}`}
                        >
                          <div className="text-sm font-medium mb-1">{format(day, "d")}</div>
                          {dayAppointments.length > 0 && (
                            <div className="space-y-1">
                              {dayAppointments.slice(0, 2).map((apt) => renderEventChip(apt))}
                              {dayAppointments.length > 2 && (
                                <div className="text-xs text-muted-foreground">
                                  {t("appointments.calendar.more", { count: dayAppointments.length - 2 })}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {view === "week" && (
                <div>
                  <div className="grid grid-cols-7 gap-2 mb-2">
                    {getWeekDays().map((day) => (
                      <div key={day.toISOString()} className="text-center py-2">
                        <div className="text-xs font-semibold text-muted-foreground">{format(day, "EEE")}</div>
                        <div className={cn("text-sm font-medium", isSameDay(day, new Date()) && "text-primary")}>
                          {format(day, "d")}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7 gap-2">
                    {getWeekDays().map((day, index) => {
                      const dayAppointments = getAppointmentsForDate(day);
                      const isToday = isSameDay(day, new Date());
                      return (
                        <div
                          key={index}
                          className={`min-h-40 p-2 border rounded-md space-y-1 ${
                            isToday ? "border-primary bg-primary/5" : ""
                          }`}
                          data-testid={`calendar-week-day-${format(day, "yyyy-MM-dd")}`}
                        >
                          {dayAppointments.length === 0 ? (
                            <div className="text-xs text-muted-foreground text-center pt-4">—</div>
                          ) : (
                            dayAppointments.map((apt) => renderEventChip(apt))
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {view === "day" && (
                <div className="space-y-3">
                  {getAppointmentsForDate(currentDate).length === 0 ? (
                    <EmptyState
                      icon={CalendarIcon}
                      title={t("appointments.noAppointments")}
                      description={t("appointments.noAppointmentsDescription")}
                      className="border-0 py-8"
                    />
                  ) : (
                    getAppointmentsForDate(currentDate).map((apt) => renderAgendaCard(apt))
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className={cn("lg:col-span-1", mobileTab === "calendar" ? "hidden md:block" : "block")}>
          <Card>
            <CardHeader>
              <CardTitle>{t("appointments.upcomingAppointments")}</CardTitle>
              <CardDescription>{t("appointments.upcomingDescription")}</CardDescription>
            </CardHeader>
            <CardContent>
              {upcomingList.length === 0 ? (
                <EmptyState
                  icon={CalendarIcon}
                  title={t("appointments.noAppointments")}
                  description={t("appointments.noAppointmentsDescription")}
                  className="border-0"
                />
              ) : (
                <ScrollArea className="h-[32rem]">
                  <div className="space-y-3 pr-4">
                    {upcomingList.map((apt) => (
                      <Card key={apt.id} className="hover-elevate" data-testid={`upcoming-appointment-${apt.id}`}>
                        <CardContent className="p-3 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <User className="h-4 w-4 text-muted-foreground shrink-0" />
                              <span className="font-semibold truncate" data-testid={`text-contact-name-${apt.id}`}>
                                {apt.contactName}
                              </span>
                            </div>
                            <Badge variant="outline" className={cn("shrink-0", getStatusStyle(apt.status))}>
                              {apt.status}
                            </Badge>
                          </div>
                          {apt.metadata?.phoneDiscrepancy && (
                            <Badge variant="outline" className="text-warning border-warning/30">
                              <AlertCircle className="h-3 w-3 mr-1" />
                              {t("appointments.phoneMismatch")}
                            </Badge>
                          )}
                          <div className="text-sm text-muted-foreground flex items-center justify-between">
                            <span>{apt.serviceName || t("appointments.details.service")}</span>
                            <span className="font-medium text-foreground" data-testid={`text-scheduled-time-${apt.id}`}>
                              {format(new Date(apt.scheduledFor), "MMM d, h:mm a")}
                            </span>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Appointment Settings */}
      <Sheet open={settingsOpen} onOpenChange={setSettingsOpen}>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle data-testid="text-settings-title">{t("appointments.settings.title")}</SheetTitle>
            <SheetDescription>{t("appointments.settings.description")}</SheetDescription>
          </SheetHeader>

          <div className="space-y-6 py-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div className="space-y-0.5">
                  <Label>{t("appointments.settings.allowOverlap")}</Label>
                  <p className="text-sm text-muted-foreground">
                    {t("appointments.settings.allowOverlapDescription")}
                  </p>
                </div>
                <Switch
                  checked={settingsData.allowOverlap}
                  onCheckedChange={(checked) => setSettingsData({ ...settingsData, allowOverlap: checked })}
                  data-testid="switch-allow-overlap"
                />
              </div>

              <Separator />

              <div className="space-y-2">
                <Label htmlFor="buffer-time">{t("appointments.settings.bufferTime")}</Label>
                <Input
                  id="buffer-time"
                  type="number"
                  value={settingsData.bufferTime}
                  onChange={(e) => setSettingsData({ ...settingsData, bufferTime: parseInt(e.target.value) || 0 })}
                  data-testid="input-buffer-time"
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="max-per-day">{t("appointments.settings.maxPerDay")}</Label>
                <Input
                  id="max-per-day"
                  type="number"
                  placeholder={t("appointments.settings.maxPerDayPlaceholder")}
                  value={settingsData.maxPerDay || ""}
                  onChange={(e) =>
                    setSettingsData({ ...settingsData, maxPerDay: e.target.value ? parseInt(e.target.value) : null })
                  }
                  data-testid="input-max-per-day"
                />
              </div>

              <Separator />

              <div className="space-y-3">
                <Label>{t("appointments.settings.workingHours")}</Label>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-2">
                    <Label htmlFor="hours-start">{t("appointments.settings.startTime")}</Label>
                    <Input
                      id="hours-start"
                      type="time"
                      value={settingsData.workingHoursStart}
                      onChange={(e) => setSettingsData({ ...settingsData, workingHoursStart: e.target.value })}
                      data-testid="input-hours-start"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="hours-end">{t("appointments.settings.endTime")}</Label>
                    <Input
                      id="hours-end"
                      type="time"
                      value={settingsData.workingHoursEnd}
                      onChange={(e) => setSettingsData({ ...settingsData, workingHoursEnd: e.target.value })}
                      data-testid="input-hours-end"
                    />
                  </div>
                </div>
              </div>

              <Separator />

              <div className="space-y-3">
                <Label>{t("appointments.settings.workingDays")}</Label>
                <div className="grid grid-cols-2 gap-2">
                  {workingDayOptions.map((day) => (
                    <div
                      key={day}
                      className={`p-3 border rounded-md cursor-pointer hover-elevate ${
                        settingsData.workingDays?.includes(day) ? "border-primary bg-primary/5" : ""
                      }`}
                      onClick={() => toggleWorkingDay(day)}
                      data-testid={`day-option-${day}`}
                    >
                      <div className="flex items-center gap-2">
                        <div
                          className={`h-4 w-4 rounded border ${
                            settingsData.workingDays?.includes(day)
                              ? "bg-primary border-primary"
                              : "border-muted-foreground"
                          }`}
                        />
                        <span className="text-sm font-medium capitalize">{t(`appointments.settings.days.${day}`)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <SheetFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (settings) setSettingsData(settings);
                setSettingsOpen(false);
              }}
              data-testid="button-cancel-settings"
            >
              {t("common.cancel")}
            </Button>
            <Button onClick={() => saveSettingsMutation.mutate()} disabled={saveSettingsMutation.isPending} data-testid="button-save-settings">
              {t("appointments.settings.saveSettings")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* Create Appointment */}
      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="w-full sm:max-w-md overflow-y-auto">
          <SheetHeader>
            <SheetTitle data-testid="text-create-title">{t("appointments.create.title")}</SheetTitle>
            <SheetDescription>{t("appointments.create.description")}</SheetDescription>
          </SheetHeader>

          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="new-contact-name">{t("appointments.create.contactName")}</Label>
              <Input
                id="new-contact-name"
                value={newAppointment.contactName}
                onChange={(e) => setNewAppointment({ ...newAppointment, contactName: e.target.value })}
                data-testid="input-new-contact-name"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-contact-phone">{t("appointments.create.contactPhone")}</Label>
              <Input
                id="new-contact-phone"
                value={newAppointment.contactPhone}
                onChange={(e) => setNewAppointment({ ...newAppointment, contactPhone: e.target.value })}
                data-testid="input-new-contact-phone"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-contact-email">{t("appointments.create.contactEmail")}</Label>
              <Input
                id="new-contact-email"
                type="email"
                value={newAppointment.contactEmail}
                onChange={(e) => setNewAppointment({ ...newAppointment, contactEmail: e.target.value })}
                data-testid="input-new-contact-email"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="new-date">{t("appointments.create.date")}</Label>
                <Input
                  id="new-date"
                  type="date"
                  value={newAppointment.appointmentDate}
                  onChange={(e) => setNewAppointment({ ...newAppointment, appointmentDate: e.target.value })}
                  data-testid="input-new-date"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="new-time">{t("appointments.create.time")}</Label>
                <Input
                  id="new-time"
                  type="time"
                  value={newAppointment.appointmentTime}
                  onChange={(e) => setNewAppointment({ ...newAppointment, appointmentTime: e.target.value })}
                  data-testid="input-new-time"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-duration">{t("appointments.duration")}</Label>
              <Input
                id="new-duration"
                type="number"
                min={5}
                step={5}
                value={newAppointment.duration}
                onChange={(e) => setNewAppointment({ ...newAppointment, duration: parseInt(e.target.value) || 0 })}
                data-testid="input-new-duration"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-service">{t("appointments.details.service")}</Label>
              <Input
                id="new-service"
                value={newAppointment.serviceName}
                onChange={(e) => setNewAppointment({ ...newAppointment, serviceName: e.target.value })}
                data-testid="input-new-service"
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-status">{t("appointments.create.status")}</Label>
              <Select
                value={newAppointment.status}
                onValueChange={(v) => setNewAppointment({ ...newAppointment, status: v })}
              >
                <SelectTrigger id="new-status" data-testid="select-new-status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="scheduled">{t("appointments.create.statusScheduled")}</SelectItem>
                  <SelectItem value="confirmed">{t("appointments.create.statusConfirmed")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="new-notes">{t("appointments.details.notes")}</Label>
              <Textarea
                id="new-notes"
                rows={3}
                value={newAppointment.notes}
                onChange={(e) => setNewAppointment({ ...newAppointment, notes: e.target.value })}
                data-testid="input-new-notes"
              />
            </div>
          </div>

          <SheetFooter>
            <Button
              variant="outline"
              onClick={() => {
                setNewAppointment(defaultNewAppointment);
                setCreateOpen(false);
              }}
              data-testid="button-cancel-create"
            >
              {t("common.cancel")}
            </Button>
            <Button
              onClick={() => createAppointmentMutation.mutate()}
              disabled={
                createAppointmentMutation.isPending ||
                !newAppointment.contactName ||
                !newAppointment.contactPhone ||
                !newAppointment.appointmentDate ||
                !newAppointment.appointmentTime
              }
              data-testid="button-save-create"
            >
              {t("appointments.addAppointment")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}
