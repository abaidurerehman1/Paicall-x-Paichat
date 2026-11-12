import { useState, useRef, useEffect, useMemo } from "react";
import { useQuery, useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/PageHeader";
import { EmptyState } from "@/components/layout/EmptyState";
import { Input } from "@/components/ui/input";
import { Search, Play, Mic, Square, AlertCircle, Plus, Check, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useTranslation } from "react-i18next";
import { Skeleton } from "@/components/ui/skeleton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PronunciationEditor } from "@/components/voices/PronunciationEditor";
import { facetLabel, filterVoices, voiceFacets, VOICE_FILTER_KEYS, VOICE_FILTER_LABEL, type VoiceFilterKey } from "@shared/voice";
import OpenAIVoicePreviewButton from "@/components/OpenAIVoicePreviewButton";
import { registerPlayingAudio, clearPlayingAudio } from "@/lib/audio-preview-coordinator";
import { ApiError, apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

interface AccountVoice {
  voice_id: string;
  name: string;
  category?: string;
  labels?: Record<string, string>;
  preview_url?: string;
}

/** Mirrors SharedVoice in server/services/elevenlabs.ts — every field is optional except ids/name. */
interface SharedVoice {
  voice_id: string;
  public_owner_id: string;
  name: string;
  description?: string;
  descriptive?: string;
  category?: string;
  accent?: string;
  age?: string;
  gender?: string;
  language?: string;
  use_case?: string;
  preview_url?: string;
  cloned_by_count?: number;
}

interface SharedVoicesResponse {
  voices: SharedVoice[];
  hasMore: boolean;
}

const LIBRARY_PAGE_SIZE = 24;

/** Facet keys we build filter dropdowns from — options come only from live API responses. */
const LIBRARY_FACET_KEYS = ["gender", "accent", "age", "language", "use_case"] as const;
type LibraryFacetKey = (typeof LIBRARY_FACET_KEYS)[number];
type LibraryFacets = Record<LibraryFacetKey, string[]>;

const EMPTY_FACETS: LibraryFacets = { gender: [], accent: [], age: [], language: [], use_case: [] };

interface OpenAIVoiceInfo {
  id: string;
  name: string;
  description: string;
  gender: string;
  style: string;
}

const OPENAI_VOICES: OpenAIVoiceInfo[] = [
  { id: "alloy", name: "Alloy", description: "Neutral, versatile voice suitable for a wide range of applications", gender: "Neutral", style: "Balanced" },
  { id: "echo", name: "Echo", description: "Warm, engaging voice with a friendly tone", gender: "Male", style: "Warm" },
  { id: "shimmer", name: "Shimmer", description: "Expressive, dynamic voice with clear articulation", gender: "Female", style: "Expressive" },
  { id: "ash", name: "Ash", description: "Calm, professional voice ideal for business contexts", gender: "Male", style: "Professional" },
  { id: "ballad", name: "Ballad", description: "Smooth, melodic voice with a soothing quality", gender: "Female", style: "Melodic" },
  { id: "coral", name: "Coral", description: "Bright, energetic voice with an upbeat tone", gender: "Female", style: "Energetic" },
  { id: "sage", name: "Sage", description: "Wise, authoritative voice conveying expertise", gender: "Male", style: "Authoritative" },
  { id: "verse", name: "Verse", description: "Articulate, clear voice perfect for narration", gender: "Neutral", style: "Narrative" },
  { id: "cedar", name: "Cedar", description: "Deep, resonant voice with a grounded presence", gender: "Male", style: "Deep" },
  { id: "marin", name: "Marin", description: "Fresh, youthful voice with modern appeal", gender: "Female", style: "Youthful" },
];

export default function Voices() {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [playingVoice, setPlayingVoice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState("elevenlabs");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const { toast } = useToast();

  // Voice Library (ElevenLabs public shared library) filters — "all" means "do not send this filter"
  const [libGender, setLibGender] = useState("all");
  const [libAccent, setLibAccent] = useState("all");
  const [libAge, setLibAge] = useState("all");
  const [libLanguage, setLibLanguage] = useState("all");
  const [libUseCase, setLibUseCase] = useState("all");
  // AGT-07: the same filters over the account's own voices.
  const [accountFilters, setAccountFilters] = useState<Partial<Record<VoiceFilterKey, string>>>({});
  const [libraryFacets, setLibraryFacets] = useState<LibraryFacets>(EMPTY_FACETS);
  const [addingVoiceIds, setAddingVoiceIds] = useState<string[]>([]);
  const [locallyAddedIds, setLocallyAddedIds] = useState<string[]>([]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const { data: accountVoices, isLoading, isError, error } = useQuery<AccountVoice[]>({
    queryKey: ["/api/elevenlabs/voices"],
    staleTime: 60000,
  });

  const accountFacets = useMemo(() => voiceFacets(accountVoices ?? []), [accountVoices]);
  const filteredVoices = useMemo(() => filterVoices(accountVoices ?? [], accountFilters, debouncedSearch), [accountVoices, accountFilters, debouncedSearch]);

  const {
    data: libraryData,
    isLoading: libraryLoading,
    isError: libraryIsError,
    error: libraryError,
    fetchNextPage: fetchMoreLibraryVoices,
    hasNextPage: libraryHasMore,
    isFetchingNextPage: libraryFetchingMore,
  } = useInfiniteQuery({
    queryKey: [
      "/api/elevenlabs/shared-voices",
      debouncedSearch,
      libGender,
      libAccent,
      libAge,
      libLanguage,
      libUseCase,
    ],
    initialPageParam: 0,
    queryFn: async ({ pageParam, signal }) => {
      const params = new URLSearchParams();
      params.set("page", String(pageParam));
      params.set("pageSize", String(LIBRARY_PAGE_SIZE));
      // Only send filters the user actually set.
      if (debouncedSearch) params.set("search", debouncedSearch);
      if (libGender !== "all") params.set("gender", libGender);
      if (libAccent !== "all") params.set("accent", libAccent);
      if (libAge !== "all") params.set("age", libAge);
      if (libLanguage !== "all") params.set("language", libLanguage);
      if (libUseCase !== "all") params.set("useCases", libUseCase);

      // Pass the query's signal so a superseded search/filter request is aborted instead of
      // racing the current one.
      const res = await apiRequest(
        "GET",
        `/api/elevenlabs/shared-voices?${params.toString()}`,
        undefined,
        { signal },
      );
      const json = (await res.json()) as SharedVoicesResponse;
      return { voices: Array.isArray(json?.voices) ? json.voices : [], hasMore: !!json?.hasMore };
    },
    getNextPageParam: (lastPage, allPages) => (lastPage.hasMore ? allPages.length : undefined),
    enabled: activeTab === "library",
    staleTime: 60000,
  });

  const libraryVoices = useMemo(() => {
    const seen = new Set<string>();
    const voices: SharedVoice[] = [];
    for (const page of libraryData?.pages ?? []) {
      for (const voice of page.voices) {
        if (!voice?.voice_id || seen.has(voice.voice_id)) continue;
        seen.add(voice.voice_id);
        voices.push(voice);
      }
    }
    return voices;
  }, [libraryData]);

  // Filter options are derived only from values the API actually returned, and only ever grow,
  // so selecting a filter never removes the option that produced it.
  useEffect(() => {
    if (libraryVoices.length === 0) return;
    setLibraryFacets((prev) => {
      let changed = false;
      const next: LibraryFacets = { ...prev };
      for (const key of LIBRARY_FACET_KEYS) {
        const values = new Set(prev[key]);
        const before = values.size;
        for (const voice of libraryVoices) {
          const value = voice[key];
          if (typeof value === "string" && value.trim()) values.add(value);
        }
        if (values.size !== before) {
          next[key] = Array.from(values).sort();
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [libraryVoices]);

  const accountVoiceIds = useMemo(
    () => new Set((accountVoices ?? []).map((v) => v.voice_id)),
    [accountVoices]
  );

  // ElevenLabs mints a new voice_id for the account copy, so a library voice_id never matches
  // anything in accountVoiceIds. This is the server's record of which LIBRARY ids were added, which
  // is what makes the "Added" badge survive a reload instead of lasting only for the open tab.
  const { data: syncedVoices } = useQuery<{ libraryVoiceIds: string[]; tracked: boolean }>({
    queryKey: ["/api/elevenlabs/synced-voices"],
  });

  const addedLibraryVoiceIds = useMemo(
    () => new Set(syncedVoices?.libraryVoiceIds ?? []),
    [syncedVoices]
  );

  const addSharedVoiceMutation = useMutation({
    mutationFn: async (voice: SharedVoice) => {
      const res = await apiRequest("POST", "/api/elevenlabs/voices/add", {
        publicOwnerId: voice.public_owner_id,
        voiceId: voice.voice_id,
        name: voice.name,
      });
      return res.json();
    },
    onMutate: (voice: SharedVoice) => {
      setAddingVoiceIds((ids) => (ids.includes(voice.voice_id) ? ids : [...ids, voice.voice_id]));
    },
    onSuccess: (_data, voice) => {
      setLocallyAddedIds((ids) => (ids.includes(voice.voice_id) ? ids : [...ids, voice.voice_id]));
      queryClient.invalidateQueries({ queryKey: ["/api/elevenlabs/voices"] });
      queryClient.invalidateQueries({ queryKey: ["/api/elevenlabs/synced-voices"] });
      queryClient.invalidateQueries({ queryKey: ["/api/elevenlabs/voice-limit"] });
      toast({
        title: t("voices.voiceAdded", "Voice added"),
        description: t("voices.voiceAddedDescription", {
          name: voice.name,
          defaultValue: "{{name}} is now in your ElevenLabs account.",
        }),
      });
    },
    onError: (error: any, voice) => {
      // The server answers 409 when the voice is already in the connected account. That is not a
      // failure the user can act on — mark the card Added instead of offering a retry.
      if (error instanceof ApiError && error.status === 409) {
        setLocallyAddedIds((ids) => (ids.includes(voice.voice_id) ? ids : [...ids, voice.voice_id]));
        queryClient.invalidateQueries({ queryKey: ["/api/elevenlabs/voices"] });
      queryClient.invalidateQueries({ queryKey: ["/api/elevenlabs/synced-voices"] });
      queryClient.invalidateQueries({ queryKey: ["/api/elevenlabs/voice-limit"] });
        toast({
          title: t("voices.alreadyAdded", "Added"),
          description:
            error.message ||
            t("voices.voiceAlreadyInAccountDescription", {
              name: voice.name,
              defaultValue: "{{name}} is already in your ElevenLabs account.",
            }),
        });
        return;
      }

      toast({
        variant: "destructive",
        title: t("voices.voiceAddFailed", "Could not add voice"),
        description:
          error?.message ||
          t("voices.voiceAddFailedDescription", {
            name: voice.name,
            defaultValue: "Failed to add {{name}} to your account.",
          }),
      });
    },
    onSettled: (_data, _error, voice) => {
      setAddingVoiceIds((ids) => ids.filter((id) => id !== voice.voice_id));
    },
  });

  // The library query is disabled until its tab is opened, so "no data yet and no error"
  // must read as loading rather than as an empty result.
  const libraryPending = libraryLoading || (!libraryData && !libraryIsError);

  const activeLibraryFilterCount = [libGender, libAccent, libAge, libLanguage, libUseCase].filter(
    (v) => v !== "all"
  ).length;

  const clearLibraryFilters = () => {
    setLibGender("all");
    setLibAccent("all");
    setLibAge("all");
    setLibLanguage("all");
    setLibUseCase("all");
  };

  const filteredOpenAIVoices = useMemo(() => {
    if (!debouncedSearch) return OPENAI_VOICES;
    const searchLower = debouncedSearch.toLowerCase();
    return OPENAI_VOICES.filter(v => 
      v.name.toLowerCase().includes(searchLower) ||
      v.description.toLowerCase().includes(searchLower) ||
      v.gender.toLowerCase().includes(searchLower) ||
      v.style.toLowerCase().includes(searchLower)
    );
  }, [debouncedSearch]);

  /** Tears down whatever preview is currently playing. Safe to call when nothing is playing. */
  const stopPreview = () => {
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.currentTime = 0;
      clearPlayingAudio(audio);
      audioRef.current = null;
    }
    setPlayingVoice(null);
  };

  const handlePlayPreview = (voiceId: string, previewUrl?: string) => {
    if (!previewUrl) return;

    const wasPlayingThisVoice = playingVoice === voiceId;
    stopPreview();
    if (wasPlayingThisVoice) return;

    const audio = new Audio(previewUrl);
    audioRef.current = audio;
    registerPlayingAudio(audio);
    setPlayingVoice(voiceId);

    // Only clear state if THIS element is still the active one — a newer preview may have
    // replaced it between the click and the callback.
    const finish = () => {
      clearPlayingAudio(audio);
      if (audioRef.current === audio) {
        audioRef.current = null;
        setPlayingVoice(null);
      }
    };

    audio.onended = finish;
    // A dead/blocked preview URL must not leave the button stuck on "stop" forever.
    audio.onerror = finish;
    void audio.play().catch(() => finish());
  };

  // A preview is owned by the page, not by a tab's card. Radix unmounts the inactive
  // TabsContent, so without this a clip would keep playing with no visible stop button.
  useEffect(() => {
    stopPreview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  useEffect(() => {
    return () => {
      const audio = audioRef.current;
      if (audio) {
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        clearPlayingAudio(audio);
        audioRef.current = null;
      }
    };
  }, []);

  const formatLanguageName = (code: string) => {
    const languageNames: Record<string, string> = {
      en: "English",
      es: "Spanish",
      fr: "French",
      de: "German",
      it: "Italian",
      pt: "Portuguese",
      ja: "Japanese",
      ko: "Korean",
      zh: "Chinese",
      ru: "Russian",
      ar: "Arabic",
      hi: "Hindi",
      nl: "Dutch",
      pl: "Polish",
      sv: "Swedish",
      tr: "Turkish",
      id: "Indonesian",
      th: "Thai",
      vi: "Vietnamese",
      cs: "Czech",
      el: "Greek",
      hu: "Hungarian",
      ro: "Romanian",
      uk: "Ukrainian",
      he: "Hebrew",
      ms: "Malay",
      fil: "Filipino",
      da: "Danish",
      fi: "Finnish",
      no: "Norwegian",
      sk: "Slovak",
      bg: "Bulgarian",
      hr: "Croatian",
      lt: "Lithuanian",
      lv: "Latvian",
      sl: "Slovenian",
      et: "Estonian",
    };
    return languageNames[code?.toLowerCase()] || code?.toUpperCase() || "Unknown";
  };

  /** ElevenLabs returns raw label values like "middle_aged" — display them readably, never invent one. */
  const formatFacetValue = (value: string) => value.replace(/[_-]+/g, " ");

  const getTotalVoiceCount = () => {
    if (activeTab === "elevenlabs") {
      return accountVoices?.length || 0;
    }
    return OPENAI_VOICES.length;
  };

  const getFilteredCount = () => {
    if (activeTab === "elevenlabs") {
      return filteredVoices.length;
    }
    return filteredOpenAIVoices.length;
  };

  /** The count line under the search box. Never asserts a library total we cannot know. */
  const renderVoiceCount = () => {
    if (activeTab === "library") {
      if (libraryPending) return null;
      return (
        <span className="text-sm text-muted-foreground shrink-0" data-testid="text-library-count">
          {t("voices.libraryShown", { count: libraryVoices.length })}
          {libraryHasMore ? t("voices.libraryMoreAvailable", " · more available") : ""}
        </span>
      );
    }

    if (activeTab === "elevenlabs" && isLoading) return null;

    const label =
      activeTab === "elevenlabs"
        ? t("voices.accountVoicesCount", { count: getTotalVoiceCount() })
        : t("voices.openaiVoicesCount", { count: getTotalVoiceCount() });

    return (
      <span className="text-sm text-muted-foreground shrink-0" data-testid="text-voice-count">
        {debouncedSearch
          ? t("voices.showingOfLabel", { count: getFilteredCount(), label })
          : label}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("voices.title")}
        description={t("voices.subtitleBrowse", "Browse and preview available voices")}
        icon={Mic}
      />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-4">
        <TabsList data-testid="tabs-voice-provider">
          <TabsTrigger value="elevenlabs" data-testid="tab-elevenlabs">
            ElevenLabs ({accountVoices?.length || 0})
          </TabsTrigger>
          <TabsTrigger value="openai" data-testid="tab-openai">
            OpenAI ({OPENAI_VOICES.length})
          </TabsTrigger>
          <TabsTrigger value="pronunciation" data-testid="tab-pronunciation">Pronunciation</TabsTrigger>
          <TabsTrigger value="library" data-testid="tab-voice-library">
            {t("voices.libraryTab", "Voice Library")}
          </TabsTrigger>
        </TabsList>

        <Card className={`p-4 space-y-4 ${activeTab === "pronunciation" ? "hidden" : ""}`}>
          <div className="flex flex-col sm:flex-row sm:items-center gap-4">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={t("voices.searchPlaceholder")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
                data-testid="input-search-voices"
              />
            </div>

            {renderVoiceCount()}
          </div>

          {activeTab === "elevenlabs" && VOICE_FILTER_KEYS.some((k) => accountFacets[k].length > 0) && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-wrap border-t border-border pt-4" data-testid="account-voice-filters">
              {VOICE_FILTER_KEYS.filter((k) => accountFacets[k].length > 0).map((k) => (
                <Select key={k} value={accountFilters[k] ?? "all"} onValueChange={(v) => setAccountFilters({ ...accountFilters, [k]: v === "all" ? undefined : v })}>
                  <SelectTrigger className="w-full sm:w-[170px]" aria-label={VOICE_FILTER_LABEL[k]} data-testid={`select-account-${k}`}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{`All ${VOICE_FILTER_LABEL[k].toLowerCase()}s`}</SelectItem>
                    {accountFacets[k].map((v) => <SelectItem key={v} value={v}>{facetLabel(v)}</SelectItem>)}
                  </SelectContent>
                </Select>
              ))}
              {Object.values(accountFilters).some(Boolean) && (
                <Button variant="ghost" size="sm" onClick={() => setAccountFilters({})} data-testid="button-clear-account-filters">{t("voices.clearFilters", "Clear Filters")}</Button>
              )}
            </div>
          )}

          {activeTab === "library" && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-wrap border-t border-border pt-4">
              {LIBRARY_FACET_KEYS.map((key) => {
                const options = libraryFacets[key];
                const value =
                  key === "gender" ? libGender
                  : key === "accent" ? libAccent
                  : key === "age" ? libAge
                  : key === "use_case" ? libUseCase
                  : libLanguage;
                const setValue =
                  key === "gender" ? setLibGender
                  : key === "accent" ? setLibAccent
                  : key === "age" ? setLibAge
                  : key === "use_case" ? setLibUseCase
                  : setLibLanguage;
                const allLabel =
                  key === "gender" ? t("voices.allGenders", "All Genders")
                  : key === "accent" ? t("voices.allAccents", "All Accents")
                  : key === "age" ? t("voices.allAges", "All Ages")
                  : key === "use_case" ? t("voices.allUseCases", "All Use Cases")
                  : t("voices.allLanguages", "All Languages");

                return (
                  <Select key={key} value={value} onValueChange={setValue} disabled={options.length === 0}>
                    <SelectTrigger
                      className="w-full sm:w-[170px] capitalize"
                      data-testid={`select-library-${key}`}
                    >
                      <SelectValue placeholder={allLabel} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">{allLabel}</SelectItem>
                      {options.map((option) => (
                        <SelectItem key={option} value={option} className="capitalize">
                          {key === "language" ? formatLanguageName(option) : formatFacetValue(option)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                );
              })}

              {activeLibraryFilterCount > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearLibraryFilters}
                  data-testid="button-clear-library-filters"
                >
                  {t("voices.clearFilters", "Clear Filters")}
                </Button>
              )}
            </div>
          )}
        </Card>

        <TabsContent value="elevenlabs" className="space-y-4">
          {isError ? (
        <Alert variant="destructive" data-testid="alert-voices-error">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>{t("common.error")}</AlertTitle>
          <AlertDescription>
            {(error as Error)?.message || t("voices.errorLoading", "Failed to load voices. Please check your ElevenLabs API key configuration.")}
          </AlertDescription>
        </Alert>
      ) : isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Card key={i} className="p-4">
              <div className="flex items-start justify-between mb-3">
                <div className="flex-1">
                  <Skeleton className="h-5 w-3/4 mb-2" />
                  <div className="flex gap-2">
                    <Skeleton className="h-5 w-16" />
                    <Skeleton className="h-5 w-12" />
                  </div>
                </div>
                <Skeleton className="h-9 w-9 rounded-md" />
              </div>
            </Card>
          ))}
        </div>
      ) : filteredVoices.length === 0 ? (
        <EmptyState
          icon={Mic}
          title={debouncedSearch
            ? t("voices.noVoicesMatch", "No voices match your search")
            : t("voices.noVoicesAvailable", "No voices available")}
          description={debouncedSearch
            ? t("voices.tryDifferentSearch", "Try a different search term")
            : t("voices.voicesWillAppear", "Your ElevenLabs account voices will appear here")}
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredVoices.map((voice) => (
            <Card
              key={voice.voice_id}
              className="p-4 hover-elevate relative overflow-visible border-card-border"
              data-testid={`card-voice-${voice.voice_id}`}
            >
              <div className="absolute top-0 left-0 right-0 h-1 bg-primary rounded-t-xl" />
              
              <div className="flex items-start justify-between mb-3">
                <div className="flex-1 min-w-0">
                  <h3 className="font-semibold truncate mb-1.5" data-testid="text-voice-name">
                    {voice.name}
                  </h3>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {voice.labels?.language && (
                      <Badge variant="secondary" className="text-xs">
                        {formatLanguageName(voice.labels.language)}
                      </Badge>
                    )}
                    {voice.labels?.gender && (
                      <Badge variant="outline" className="text-xs capitalize">
                        {voice.labels.gender}
                      </Badge>
                    )}
                    {voice.labels?.accent && (
                      <Badge variant="outline" className="text-xs capitalize">
                        {voice.labels.accent}
                      </Badge>
                    )}
                  </div>
                </div>
                {voice.preview_url && (
                  <Button
                    variant={playingVoice === voice.voice_id ? "default" : "ghost"}
                    size="icon"
                    onClick={() => handlePlayPreview(voice.voice_id, voice.preview_url)}
                    data-testid="button-play-voice"
                    aria-label={playingVoice === voice.voice_id ? `Stop ${voice.name} preview` : `Play ${voice.name} preview`}
                  >
                    {playingVoice === voice.voice_id ? (
                      <Square className="h-4 w-4" />
                    ) : (
                      <Play className="h-4 w-4" />
                    )}
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {voice.category && (
                  <Badge className="text-xs capitalize bg-primary text-primary-foreground border-0">
                    {voice.category}
                  </Badge>
                )}
                {voice.labels?.age && (
                  <Badge variant="outline" className="text-xs capitalize">
                    {voice.labels.age}
                  </Badge>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
        </TabsContent>

        <TabsContent value="openai" className="space-y-4">
          {filteredOpenAIVoices.length === 0 ? (
            <EmptyState
              icon={Mic}
              title={t("voices.noVoicesMatch", "No voices match your search")}
              description={t("voices.tryDifferentSearch", "Try a different search term")}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredOpenAIVoices.map((voice) => (
                <Card
                  key={voice.id}
                  className="p-4 hover-elevate relative overflow-visible border-card-border"
                  data-testid={`card-openai-voice-${voice.id}`}
                >
                  <div className="absolute top-0 left-0 right-0 h-1 bg-info rounded-t-xl" />
                  
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex-1 min-w-0">
                      <h3 className="font-semibold truncate mb-1.5" data-testid="text-openai-voice-name">
                        {voice.name}
                      </h3>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Badge variant="secondary" className="text-xs">
                          {voice.gender}
                        </Badge>
                        <Badge variant="outline" className="text-xs capitalize">
                          {voice.style}
                        </Badge>
                      </div>
                    </div>
                    <OpenAIVoicePreviewButton
                      voiceId={voice.id}
                      voiceName={voice.name}
                    />
                  </div>

                  <p className="text-sm text-muted-foreground line-clamp-2">
                    {voice.description}
                  </p>

                  <div className="mt-3">
                    <Badge className="text-xs bg-info text-info-foreground border-0">
                      OpenAI Realtime
                    </Badge>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </TabsContent>

        <TabsContent value="library" className="space-y-4">
          {libraryIsError ? (
            <Alert variant="destructive" data-testid="alert-library-error">
              <AlertCircle className="h-4 w-4" />
              <AlertTitle>{t("common.error")}</AlertTitle>
              <AlertDescription>
                {(libraryError as Error)?.message ||
                  t("voices.libraryErrorLoading", "Failed to load the ElevenLabs voice library. Please try again.")}
              </AlertDescription>
            </Alert>
          ) : libraryPending ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <Card key={i} className="p-4">
                  <div className="flex items-start justify-between mb-3">
                    <div className="flex-1">
                      <Skeleton className="h-5 w-3/4 mb-2" />
                      <div className="flex gap-2">
                        <Skeleton className="h-5 w-16" />
                        <Skeleton className="h-5 w-12" />
                      </div>
                    </div>
                    <Skeleton className="h-9 w-9 rounded-md" />
                  </div>
                  <Skeleton className="h-4 w-full mb-2" />
                  <Skeleton className="h-9 w-full" />
                </Card>
              ))}
            </div>
          ) : libraryVoices.length === 0 ? (
            // With no search and no filters applied, an empty result is not a "no match" — it means
            // the library returned nothing at all (most often: no ElevenLabs API key is configured,
            // which the route answers with an empty 200 rather than an error).
            debouncedSearch || activeLibraryFilterCount > 0 ? (
              <EmptyState
                icon={Mic}
                title={t("voices.noLibraryVoicesMatch", "No voices match these filters")}
                description={t(
                  "voices.tryDifferentSearch",
                  "Try a different search or adjust filters"
                )}
              />
            ) : (
              <EmptyState
                icon={Mic}
                title={t("voices.libraryUnavailable", "No library voices available")}
                description={t(
                  "voices.libraryUnavailableDescription",
                  "The ElevenLabs Voice Library returned no voices. Check that an ElevenLabs API key is configured for your account.",
                )}
              />
            )
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {libraryVoices.map((voice) => {
                  const previewId = `library:${voice.voice_id}`;
                  const isPlaying = playingVoice === previewId;
                  const isAdding = addingVoiceIds.includes(voice.voice_id);
                  // addedLibraryVoiceIds is the durable signal (server-recorded library ids);
                  // locallyAddedIds covers this session before that query refetches, and the
                  // accountVoiceIds check still catches the case where ElevenLabs echoes the
                  // library id back unchanged as the account id.
                  const isAdded =
                    addedLibraryVoiceIds.has(voice.voice_id) ||
                    accountVoiceIds.has(voice.voice_id) ||
                    locallyAddedIds.includes(voice.voice_id);
                  const summary = voice.description || voice.descriptive;

                  return (
                    <Card
                      key={voice.voice_id}
                      className="p-4 hover-elevate relative overflow-visible border-card-border flex flex-col"
                      data-testid={`card-library-voice-${voice.voice_id}`}
                    >
                      <div className="absolute top-0 left-0 right-0 h-1 bg-primary rounded-t-xl" />

                      <div className="flex items-start justify-between mb-3">
                        <div className="flex-1 min-w-0">
                          <h3
                            className="font-semibold truncate mb-1.5"
                            data-testid="text-library-voice-name"
                          >
                            {voice.name}
                          </h3>
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {voice.language && (
                              <Badge variant="secondary" className="text-xs">
                                {formatLanguageName(voice.language)}
                              </Badge>
                            )}
                            {voice.gender && (
                              <Badge variant="outline" className="text-xs capitalize">
                                {formatFacetValue(voice.gender)}
                              </Badge>
                            )}
                            {voice.accent && (
                              <Badge variant="outline" className="text-xs capitalize">
                                {formatFacetValue(voice.accent)}
                              </Badge>
                            )}
                          </div>
                        </div>
                        {voice.preview_url && (
                          <Button
                            variant={isPlaying ? "default" : "ghost"}
                            size="icon"
                            onClick={() => handlePlayPreview(previewId, voice.preview_url)}
                            data-testid={`button-play-library-voice-${voice.voice_id}`}
                            aria-label={
                              isPlaying
                                ? `Stop ${voice.name} preview`
                                : `Play ${voice.name} preview`
                            }
                          >
                            {isPlaying ? (
                              <Square className="h-4 w-4" />
                            ) : (
                              <Play className="h-4 w-4" />
                            )}
                          </Button>
                        )}
                      </div>

                      {summary && (
                        <p className="text-sm text-muted-foreground line-clamp-2 mb-3">{summary}</p>
                      )}

                      <div className="flex items-center gap-1.5 flex-wrap mb-4">
                        {voice.category && (
                          <Badge className="text-xs capitalize bg-primary text-primary-foreground border-0">
                            {formatFacetValue(voice.category)}
                          </Badge>
                        )}
                        {voice.age && (
                          <Badge variant="outline" className="text-xs capitalize">
                            {formatFacetValue(voice.age)}
                          </Badge>
                        )}
                        {voice.use_case && (
                          <Badge variant="outline" className="text-xs capitalize">
                            {formatFacetValue(voice.use_case)}
                          </Badge>
                        )}
                      </div>

                      <div className="mt-auto">
                        {isAdded ? (
                          <Button
                            variant="outline"
                            size="sm"
                            className="w-full"
                            disabled
                            data-testid={`button-voice-added-${voice.voice_id}`}
                          >
                            <Check className="h-4 w-4 mr-2" />
                            {t("voices.alreadyAdded", "Added")}
                          </Button>
                        ) : (
                          <Button
                            variant="outline"
                            size="sm"
                            className="w-full"
                            disabled={isAdding}
                            onClick={() => addSharedVoiceMutation.mutate(voice)}
                            data-testid={`button-add-voice-${voice.voice_id}`}
                          >
                            {isAdding ? (
                              <Loader2 className="h-4 w-4 mr-2" />
                            ) : (
                              <Plus className="h-4 w-4 mr-2" />
                            )}
                            {isAdding
                              ? t("voices.addingVoice", "Adding...")
                              : t("voices.addToMyVoices", "Add to my voices")}
                          </Button>
                        )}
                      </div>
                    </Card>
                  );
                })}
              </div>

              {libraryHasMore && (
                <div className="flex justify-center">
                  <Button
                    variant="outline"
                    onClick={() => fetchMoreLibraryVoices()}
                    disabled={libraryFetchingMore}
                    data-testid="button-load-more-library-voices"
                  >
                    {libraryFetchingMore && <Loader2 className="h-4 w-4 mr-2" />}
                    {libraryFetchingMore
                      ? t("common.loading", "Loading...")
                      : t("voices.loadMore", "Load more voices")}
                  </Button>
                </div>
              )}
            </>
          )}
        </TabsContent>

        <TabsContent value="pronunciation" className="space-y-4">
          <PronunciationEditor />
        </TabsContent>
      </Tabs>
    </div>
  );
}
