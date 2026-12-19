import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Header from "./components/Header";
import Hero from "./components/Hero";
import GlitchMarqueeRow from "./components/GlitchMarqueeRow";
import Slideshow from "./components/Slideshow";
import Specs from "./components/Specs";
import StatsDashboard from "./components/StatsDashboard";
import ContactForm from "./components/ContactForm";
import ArchiveView from "./components/ArchiveView";
import DetailsView from "./components/DetailsView";
import { STOCK_GALLERY_IMAGES } from "./data/images";
import { GalleryImage } from "./types";
import EventsPage from "./events/EventsPage";
import EventPage from "./events/EventPage";
import { getEventBySlug } from "./events/registry";
import { getEventCaptureUrl } from "./events/eventCapture";
import type { EventConfig } from "./events/types";
import { timestampFromCaptureId } from "./utils/captureTime";
import { applyPageMeta } from "./utils/pageMeta";
import { lookupCapture } from "./utils/lookupCapture";

// Stock photos exist only for local `npm run dev` (where /api is not served).
// Vite turns import.meta.env.DEV into false in a production build, so this
// returns an empty list there and the stock images are left out of the bundle.
const devStock = (): GalleryImage[] =>
  import.meta.env.DEV ? STOCK_GALLERY_IMAGES : [];

type AppView =
  | "home"
  | "archive"
  | "details"
  | "slideshow"
  | "events"
  | "event"
  | "event-details"
  | "not-found";

type ResolvedRoute =
  | { kind: "home" | "archive" | "slideshow" | "events" | "not-found" }
  | { kind: "details"; captureId: string }
  | { kind: "event"; event: EventConfig }
  | { kind: "event-details"; event: EventConfig; captureId: string };

function resolveRoute(pathname: string): ResolvedRoute {
  const path = pathname.replace(/\/$/, "") || "/";
  if (path === "/") return { kind: "home" };
  if (path === "/archive") return { kind: "archive" };
  if (path === "/slideshow") return { kind: "slideshow" };
  if (path === "/events") return { kind: "events" };

  const mainCapture = path.match(/^\/p\/([^/]+)$/);
  if (mainCapture) return { kind: "details", captureId: mainCapture[1] };

  const eventCapture = path.match(/^\/([^/]+)\/p\/([^/]+)$/);
  if (eventCapture) {
    const event = getEventBySlug(eventCapture[1]);
    return event
      ? { kind: "event-details", event, captureId: eventCapture[2] }
      : { kind: "not-found" };
  }

  const eventLanding = path.match(/^\/([^/]+)$/);
  if (eventLanding) {
    const event = getEventBySlug(eventLanding[1]);
    return event ? { kind: "event", event } : { kind: "not-found" };
  }
  return { kind: "not-found" };
}

const IMAGEKIT_CDN = "https://ik.imagekit.io/w6lsfsw8j";

// Fallback for deep links with no loaded metadata. The ID encodes the capture
// time; "" renders as TIMESTAMP_UNAVAILABLE for non-numeric IDs.
function buildFallbackImage(id: string, url: string): GalleryImage {
  return {
    id,
    url,
    filename: `${id}_color.jpg`,
    title: `CAPTURE_${id}`,
    timestamp: timestampFromCaptureId(id) ?? "",
  };
}

// Real image metadata saved by navigateTo() in the current history entry.
// Survives back/forward and page reload within the same entry.
function getImageFromHistoryState(id: string): GalleryImage | null {
  const state = window.history.state as { image?: GalleryImage } | null;
  return state?.image && state.image.id === id ? state.image : null;
}

export default function App() {
  const [imagesPool, setImagesPool] = useState<GalleryImage[]>([]);
  const [archiveImages, setArchiveImages] = useState<GalleryImage[] | null>(null);
  const [archiveHasMore, setArchiveHasMore] = useState(false);
  const [archiveLoadingMore, setArchiveLoadingMore] = useState(false);
  const [hasMoreCaptures, setHasMoreCaptures] = useState(false);
  const [selectedImage, setSelectedImage] = useState<GalleryImage | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  // Persistent visibility toggle flag - stays across subcomponent view switching paths
  const [isHeroVisible, setIsHeroVisible] = useState<boolean>(true);

  const [currentView, setCurrentView] = useState<AppView>(
    () => resolveRoute(window.location.pathname).kind,
  );
  const [activeEvent, setActiveEvent] = useState<EventConfig | null>(() => {
    const route = resolveRoute(window.location.pathname);
    return "event" in route ? route.event : null;
  });

  // Centralized router function that pairs React state updates with window.history
  const navigateTo = useCallback(
    (
      view: AppView,
      path: string,
      image: GalleryImage | null = null,
      replace: boolean = false,
      event: EventConfig | null = null,
    ) => {
      setCurrentView(view);
      setSelectedImage(image);
      setActiveEvent(event);

      if (window.location.pathname !== path) {
        if (replace) {
          window.history.replaceState({ view, id: image?.id, image }, "", path);
        } else {
          window.history.pushState({ view, id: image?.id, image }, "", path);
        }
      }

      window.scrollTo({ top: 0, behavior: "smooth" });
    },
    [],
  );

  const navigateToPath = (path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, "", path);
    }
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const shuffleArray = (array: GalleryImage[]): GalleryImage[] => {
    const scrambled = [...array];
    for (let i = scrambled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [scrambled[i], scrambled[j]] = [scrambled[j], scrambled[i]];
    }
    return scrambled;
  };

  const handleRandomizeImages = () => {
    setImagesPool((prevImages) => shuffleArray(prevImages));
  };

  useEffect(() => {
    async function initializeProjectData() {
      try {
        const response = await fetch("/api/images?limit=100");
        const payload = response.ok
          ? await response.json().catch(() => null)
          : null;

        const liveImages = Array.isArray(payload?.images) ? payload.images : [];
        const pool = liveImages.length > 0 ? liveImages : devStock();

        setImagesPool(shuffleArray(pool));
        setHasMoreCaptures(liveImages.length > 0 && payload?.hasMore === true);
      } catch (err) {
        console.error("ImageKit sync failed:", err);
        setImagesPool(shuffleArray(devStock()));
        setHasMoreCaptures(false);
      } finally {
        setLoading(false);
      }
    }

    initializeProjectData();
  }, []);

  useEffect(() => {
    const syncViewWithUrl = () => {
      const route = resolveRoute(window.location.pathname);

      if (
        route.kind === "archive" ||
        route.kind === "home" ||
        route.kind === "slideshow" ||
        route.kind === "events" ||
        route.kind === "not-found"
      ) {
        setCurrentView(route.kind);
        setSelectedImage(null);
        setActiveEvent(null);
      } else if (route.kind === "details") {
        const photoId = route.captureId;
        const poolMatch = imagesPool.find((img) => img.id === photoId);
        const fromState = getImageFromHistoryState(photoId);

        // Priority: live pool data > saved history data > keep current > bare fallback.
        // "Keep current" stops the pool finishing its load from clobbering an
        // image that already has good metadata.
        setSelectedImage(
          (prev) =>
            poolMatch ??
            fromState ??
            (prev?.id === photoId
              ? prev
              : buildFallbackImage(
                  photoId,
                  `${IMAGEKIT_CDN}/booth_captures/${photoId}_color.jpg`,
                )),
        );
        setCurrentView("details");
        setActiveEvent(null);
      } else if (route.kind === "event") {
        setActiveEvent(route.event);
        setCurrentView("event");
        setSelectedImage(null);
      } else if (route.kind === "event-details") {
        const { event, captureId } = route;
        const fromState = getImageFromHistoryState(captureId);

        setActiveEvent(event);
        setSelectedImage(
          (prev) =>
            fromState ??
            (prev?.id === captureId
              ? prev
              : buildFallbackImage(
                  captureId,
                  getEventCaptureUrl(event, captureId),
                )),
        );
        setCurrentView("event-details");
      }
    };

    syncViewWithUrl();

    window.addEventListener("popstate", syncViewWithUrl);
    return () => window.removeEventListener("popstate", syncViewWithUrl);
  }, [imagesPool]);

  // Deep links (QR scans) start with a guessed image address. If the capture
  // was moved to another ImageKit folder, ask the server where it is now.
  const lookedUpIds = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (currentView !== "details" && currentView !== "event-details") return;
    const id = selectedImage?.id;
    if (!id || lookedUpIds.current.has(id)) return;
    if (imagesPool.some((img) => img.id === id)) return;
    if (getImageFromHistoryState(id)) return;
    lookedUpIds.current.add(id);
    lookupCapture(id).then((found) => {
      if (!found) return;
      setSelectedImage((prev) =>
        prev && prev.id === id && prev.url !== found.url
          ? { ...prev, url: found.url, filename: found.filename ?? prev.filename }
          : prev,
      );
    });
  }, [currentView, selectedImage?.id, imagesPool]);

  const backgroundRows = useMemo(() => {
    const base = imagesPool.length ? imagesPool : devStock(); // already shuffled
    if (base.length === 0) return { row1: [], row2: [], row3: [], row4: [] };
    const PER_ROW = 24;
    const slice = (row: number) =>
      Array.from(
        { length: PER_ROW },
        (_, i) => base[(row * PER_ROW + i) % base.length],
      );
    return { row1: slice(0), row2: slice(1), row3: slice(2), row4: slice(3) };
  }, [imagesPool]);

  const handleLearnMore = () => {
    const element = document.getElementById("about-section");
    if (element) element.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const handleViewHome = () => {
    navigateToPath("/");
  };

  const handleViewArchive = () => {
    navigateToPath("/archive");
  };

  const handleViewEvents = () => {
    navigateToPath("/events");
  }

  const handleSelectImageAndInspect = useCallback(
    (img: GalleryImage) => navigateTo("details", `/p/${img.id}`, img),
    [navigateTo],
  );

  // If the visitor navigated inside the app, go back to where they came from
  // (home marquee, archive, event page). Cold QR arrivals have no app state,
  // so send them to the fallback instead.
  const goBackFromDetails = (fallbackPath: string) => {
    if (window.history.state?.view) {
      window.history.back();
    } else {
      navigateToPath(fallbackPath);
    }
  };

  // Archive loads in pages of 100 (the server's `nextSkip` is the offset for the
  // next page). The first page loads when the archive opens; ArchiveView asks
  // for more as the visitor scrolls.
  const archiveSkip = useRef(0);
  const archiveBusy = useRef(false);

  const loadArchivePage = useCallback(async () => {
    if (archiveBusy.current) return;
    archiveBusy.current = true;
    setArchiveLoadingMore(true);
    try {
      // The server leaves out captures that belong to date-based events, so a
      // page can come back empty while more pages remain: keep going.
      for (let attempt = 0; attempt < 20; attempt++) {
        const response = await fetch(
          `/api/images?skip=${archiveSkip.current}&limit=100`,
        );
        const payload = response.ok ? await response.json() : null;
        if (!Array.isArray(payload?.images)) return;
        archiveSkip.current =
          typeof payload.nextSkip === "number"
            ? payload.nextSkip
            : archiveSkip.current + 100;
        const hasMore = payload.hasMore === true;
        if (payload.images.length === 0) {
          if (hasMore) continue;
          setArchiveHasMore(false);
          return;
        }
        setArchiveImages((prev) => {
          const known = new Set((prev ?? []).map((img) => img.id));
          const fresh = payload.images.filter(
            (img: GalleryImage) => !known.has(img.id),
          );
          return [...(prev ?? []), ...fresh];
        });
        setArchiveHasMore(hasMore);
        return;
      }
    } catch {
      // keep what is already loaded
    } finally {
      archiveBusy.current = false;
      setArchiveLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    if (currentView !== "archive" || archiveImages !== null) return;
    loadArchivePage();
  }, [currentView, archiveImages, loadArchivePage]);

  useEffect(() => {
    switch (currentView) {
      case "home":
        applyPageMeta({
          title: "GLITCH BOOTH — Experimental Photo Booth",
          description:
            "Glitch Booth is an experimental photo booth installation capturing moments in the tension between perfect execution and hardware failure.",
          path: "/",
        });
        break;
      case "archive":
        applyPageMeta({
          title: "Archive — GLITCH BOOTH",
          description: "Browse captures from the Glitch Booth archive.",
          path: "/archive",
        });
        break;
      case "events":
        applyPageMeta({
          title: "Event Directory — GLITCH BOOTH",
          description: "Events where the Glitch Booth has appeared.",
          path: "/events",
        });
        break;
      case "event":
        if (activeEvent) {
          applyPageMeta({
            title: `${activeEvent.cardTitle} — GLITCH BOOTH`,
            description: activeEvent.description.replace(/\s+/g, " ").slice(0, 160),
            path: `/${activeEvent.slug}`,
          });
        }
        break;
      default:
        // capture pages, slideshow, 404: keep out of the index
        applyPageMeta({
          title: "GLITCH BOOTH",
          description: "Glitch Booth capture.",
          path: window.location.pathname,
          noindex: true,
        });
    }
  }, [currentView, activeEvent]);

  if (currentView === "slideshow") {
    return <Slideshow images={imagesPool} loading={loading} />;
  }

  return (
    <div
      className="relative min-h-screen bg-[#131313] text-[#e2e2e2]"
      id="home"
    >
      <div className="scanlines-overlay" />
      <div className="scanline-moving-bar" />

      <Header
        currentView={currentView}
        setView={(view) => setCurrentView(view as AppView)}
        onNavigateToPath={navigateToPath}
      />

      <main className="pb-16 min-h-[75vh]">
        {currentView === "event" && activeEvent ? (
          <EventPage
            event={activeEvent}
            onImageSelect={(image) =>
              navigateTo(
                "event-details",
                `/${activeEvent.slug}/p/${image.id}`,
                image,
                false,
                activeEvent,
              )
            }
          />
        ) : currentView === "event-details" && activeEvent && selectedImage ? (
          <DetailsView
            image={selectedImage}
            event={activeEvent}
            onBackToArchive={() => goBackFromDetails(`/${activeEvent.slug}`)}
            onBackToHome={handleViewHome}
          />
        ) : currentView === "details" && selectedImage ? (
          <DetailsView
            image={selectedImage}
            onBackToArchive={() => goBackFromDetails("/archive")}
            onBackToHome={handleViewHome}
          />
        ) : currentView === "events" ? (
          <EventsPage />
        ) : currentView === "not-found" ? (
          <div className="min-h-[60vh] flex items-center justify-center font-mono text-sm text-[#84967e]">
            [ ROUTE_NOT_FOUND ]
          </div>
        ) : loading ? (
          <div className="w-full h-[70vh] flex flex-col items-center justify-center font-mono text-[#00ff41] text-xs tracking-widest">
            <div className="flex items-center space-x-2 animate-pulse mb-2">
              <span className="w-2 h-2 bg-[#00ff41] rounded-full" />
              <span>CONNECTING_TO_GLITCH_BOOTH_STORAGE...</span>
            </div>
          </div>
        ) : imagesPool.length === 0 && currentView === "home" ? (
          <div className="w-full h-[70vh] flex flex-col items-center justify-center gap-4 font-mono text-xs tracking-widest">
            <span className="text-[#ffabf3]">[ STORAGE_OFFLINE ]</span>
            <button
              onClick={() => window.location.reload()}
              className="border border-[#00ff41] px-5 py-2 font-bold text-[#00ff41] hover:bg-[#00ff41] hover:text-black transition-all"
              style={{ borderRadius: "0px" }}
            >
              RETRY_CONNECTION
            </button>
          </div>
        ) : (
          <>
            {currentView === "home" && (
              <>
                <section
                  id="gallery-section"
                  onClick={() => isHeroVisible && setIsHeroVisible(false)}
                  className="relative w-full min-h-[calc(100vh-80px)] min-h-[550px] md:min-h-[750px] overflow-hidden bg-black flex items-center justify-center border-b border-matrix/20 px-4 py-12"
                >
                  {/* Background Sliding Tapes - Becomes interactive when Hero drops */}
                  <div
                    className={`absolute inset-0 z-0 flex flex-col justify-between py-2 transition-opacity duration-500 ${
                      isHeroVisible
                        ? "opacity-30 md:opacity-35 pointer-events-none"
                        : "opacity-100"
                    }`}
                  >
                    <GlitchMarqueeRow
                      images={backgroundRows.row1}
                      direction="right"
                      speed={22}
                      interactive={!isHeroVisible}
                      onImageClick={handleSelectImageAndInspect}
                    />
                    <GlitchMarqueeRow
                      images={backgroundRows.row2}
                      direction="left"
                      speed={21}
                      interactive={!isHeroVisible}
                      onImageClick={handleSelectImageAndInspect}
                    />
                    <GlitchMarqueeRow
                      images={backgroundRows.row3}
                      direction="right"
                      speed={23}
                      interactive={!isHeroVisible}
                      onImageClick={handleSelectImageAndInspect}
                    />
                    <GlitchMarqueeRow
                      images={backgroundRows.row4}
                      direction="left"
                      speed={24}
                      interactive={!isHeroVisible}
                      onImageClick={handleSelectImageAndInspect}
                    />
                  </div>

                  {/* Hero Container Box */}
                  {isHeroVisible && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="relative z-10 w-full max-w-3xl drop-shadow-[0_20px_40px_rgba(0,0,0,0.98)] shadow-black/15"
                    >
                      <Hero
                        onLearnMoreClick={handleLearnMore}
                        onViewArchiveClick={handleViewArchive}
                        onViewEventsClick={handleViewEvents}
                        onRandomizeClick={handleRandomizeImages}
                        onClose={() => setIsHeroVisible(false)}
                      />
                    </div>
                  )}
                </section>

                <Specs />
                <StatsDashboard />
                <ContactForm />
              </>
            )}

            {currentView === "archive" && (
              <ArchiveView
                images={archiveImages ?? imagesPool}
                hasMoreCaptures={archiveImages ? archiveHasMore : hasMoreCaptures}
                onImageSelect={handleSelectImageAndInspect}
                onBackToHome={handleViewHome}
                onRandomize={handleRandomizeImages}
                onLoadMore={loadArchivePage}
                loadingMore={archiveLoadingMore}
              />
            )}
          </>
        )}
      </main>

      <footer className="w-full border-t border-matrix/20 bg-black py-8 font-mono text-xs text-[#84967e] select-none">
        <div className="max-w-[1200px] mx-auto px-4 md:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-center sm:text-left flex items-center space-x-2">
            <span className="w-1.5 h-1.5 bg-[#00ff41] rounded-full animate-ping" />
            <span>(C) 2026 GLITCH_BOOTH // STATUS: ONLINE</span>
          </div>
          <div className="text-center sm:text-right uppercase tracking-[0.1em]">
            <span>
              POWERED BY{" "}
              <a
                href="https://dirtcakestudio.com"
                target="_blank"
                rel="noopener noreferrer"
                className="text-white hover:text-[#00ff41] font-bold transition-colors duration-300 decoration-none"
              >
                DIRTCAKE STUDIO
              </a>
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}
