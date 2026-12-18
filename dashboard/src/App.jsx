import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { Upload, Sparkles, Youtube, Instagram, Share2, ChevronDown, Check, Activity, LayoutDashboard, Settings, Plus, History, X, Terminal, Shield, LayoutGrid, Image, Globe, RotateCcw, Calendar, AlertTriangle, KeyRound, Bot, Users, Smartphone, ExternalLink, Copy, CheckCircle2, Mail, Loader2, Download, Menu, Lock, Rocket, ChevronLeft, ChevronRight } from 'lucide-react';
import KeyInput from './components/KeyInput';
import MediaInput from './components/MediaInput';
import McpConnectCard from './components/McpConnectCard';
import ResultCard from './components/ResultCard';
import { RenderProgressBar } from './components/RenderOverlay';
import ClipRow from './components/ClipRow';
import AudioEditor from './components/AudioEditor';
import { clipCopyBlock } from './lib/clipCopy';
import ProcessingAnimation from './components/ProcessingAnimation';
import JobProgress from './components/JobProgress';
import RecentProjects from './components/RecentProjects';
import StatusDock from './components/StatusDock';
import SettingsPage from './components/SettingsPage';
import FolderSettings from './components/FolderSettings';
// import Gallery from './components/Gallery';
const ThumbnailStudio = lazyPart(() => import('./components/ThumbnailStudio'));
const SaaShortsTab = lazyPart(() => import('./components/SaaShortsTab'));
const UGCGallery = lazyPart(() => import('./components/UGCGallery'));
import ScheduleWeekModal from './components/ScheduleWeekModal';
import ClipEditor from './components/ClipEditor';
import ReframeEditor from './components/ReframeEditor';
const UsageMeter = lazyPart(() => import('./components/UsageMeter'));
const TopUpModal = lazyPart(() => import('./components/TopUpModal'));
import WatermarkModal, { watermarkNoticeDismissed } from './components/WatermarkModal';
import { getApiUrl } from './config';
const PlanChoiceModal = lazyPart(() => import('./components/PlanChoiceModal'));
const ClipTutorial = lazyPart(() => import('./components/ClipTutorial'));
const OnboardingSurvey = lazyPart(() => import('./components/OnboardingSurvey'));
const TrialUpgradeModal = lazyPart(() => import('./components/TrialUpgradeModal'));
const LoginModal = lazyPart(() => import('./components/LoginModal'));
const TrialGate = lazyPart(() => import('./components/TrialGate'));
const AdvancedBanner = lazyPart(() => import('./components/AdvancedBanner'));
const HistoryTab = lazyPart(() => import('./components/HistoryTab'));
const AutopilotTab = lazyPart(() => import('./components/AutopilotTab'));
const ProfileMenu = lazyPart(() => import('./components/ProfileMenu'));
import Modal from './components/ui/Modal';
import { useAuth } from './contexts/AuthContext';
import { apiFetch, apiJson, QuotaError, QUOTA_WALL_EVENT } from './lib/api';
import { track } from './lib/events';
import { WorkspaceProvider } from './lib/workspace';
import { WORKSPACE_KEYS, WORKSPACE_TAB_KEYS, WORKSPACE_TRANSPORT_KEYS, WORKSPACE_CLIP_KEYS, WORKSPACE_SAFE_ZONE_KEYS, WORKSPACE_OTHER_KEYS, WORKSPACE_HELP_KEY, WORKSPACE_ESCAPE_KEY } from './lib/workspaceKeys';
import { ClipDraftProvider } from './lib/clipDraft';
import EditorShell from './components/workspace/EditorShell';
import { JobPollError, pollFailureAction } from './lib/jobPoll';

// Screens and dialogs that only the hosted edition or rare paths show: loaded
// when first rendered instead of in the startup bundle.
function lazyPart(loader) {
  const Part = React.lazy(loader);
  return function LazyPart(props) {
    return <React.Suspense fallback={null}><Part {...props} /></React.Suspense>;
  };
}

// Enhanced "Encryption" using XOR + Base64 with a Salt
// This is better than plain Base64 but still client-side.
const SECRET_KEY = import.meta.env.VITE_ENCRYPTION_KEY || "OpenShorts-Static-Salt-Change-Me";
const ENCRYPTION_PREFIX = "ENC:";

const encrypt = (text) => {
  if (!text) return '';
  try {
    const xor = text.split('').map((c, i) =>
      String.fromCharCode(c.charCodeAt(0) ^ SECRET_KEY.charCodeAt(i % SECRET_KEY.length))
    ).join('');
    return ENCRYPTION_PREFIX + btoa(xor);
  } catch (e) {
    console.error("Encryption failed", e);
    return text;
  }
};

const decrypt = (text) => {
  if (!text) return '';
  if (text.startsWith(ENCRYPTION_PREFIX)) {
    try {
      const raw = text.slice(ENCRYPTION_PREFIX.length);
      // Check if it's plain base64 or our custom XOR (simple try)
      const xor = atob(raw);
      const result = xor.split('').map((c, i) =>
        String.fromCharCode(c.charCodeAt(0) ^ SECRET_KEY.charCodeAt(i % SECRET_KEY.length))
      ).join('');
      return result;
    } catch (e) {
      // Fallback if decryption fails (might be old plain text)
      return '';
    }
  }
  // Backward compatibility: If no prefix, assume old plain text (or return empty if you want to force re-login)
  // For migration: Return text as is, so it populates the field, and next save will encrypt it.
  return text;
};

// Simple TikTok icon sine Lucide might not have it or it varies
const TikTokIcon = ({ size = 16, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" className={className}>
    <path d="M19.589 6.686a4.793 4.793 0 0 1-3.77-4.245V2h-3.445v13.672a2.896 2.896 0 0 1-5.201 1.743l-.002-.001.002.001a2.895 2.895 0 0 1 3.183-4.51v-3.5a6.329 6.329 0 0 0-5.394 10.692 6.33 6.33 0 0 0 10.857-4.424V8.687a8.182 8.182 0 0 0 4.773 1.526V6.79a4.831 4.831 0 0 1-1.003-.104z" />
  </svg>
);

// Cloud accounts get an auto-generated opaque id (os_<hash>) as username —
// meaningless to the user, so the selector shows connected networks instead.
const isAutoProfileId = (username) => /^os_[0-9a-f]/i.test(username || "");

/* The job a signed-out visitor started, parked until they come back signed in.
 *
 * Pressing "get free clips" without a session used to open the login modal and
 * drop the work on the floor: the magic link lands on a fresh document, so the
 * pasted URL was gone and the highest-intent step in the funnel ended in an
 * empty form. The same is true of the Google round trip.
 *
 * So the request is written down before the redirect and replayed after it.
 * localStorage rather than sessionStorage because the magic link usually opens
 * in a new tab, and a TTL because a request parked last week is not what the
 * user is doing now. File uploads cannot be serialised (a File is not JSON), so
 * those are only resumed within the same document, via the in-memory fallback. */
const PENDING_JOB_KEY = 'os_pending_job';
const PENDING_JOB_TTL_MS = 60 * 60 * 1000;
let pendingJobInMemory = null;

function stashPendingJob(data) {
  const stamp = Date.now();
  const entry = { stamp, data: { ...data, payload: typeof data?.payload === 'string' ? data.payload : null } };
  pendingJobInMemory = { stamp, data };
  try {
    localStorage.setItem(PENDING_JOB_KEY, JSON.stringify(entry));
  } catch (_) { /* private mode: the in-memory copy still covers same-document flows */ }
  return stamp;
}

function peekPendingJob() {
  try {
    const raw = localStorage.getItem(PENDING_JOB_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.data?.payload && Date.now() - (parsed.stamp || 0) < PENDING_JOB_TTL_MS) {
        return parsed;
      }
      localStorage.removeItem(PENDING_JOB_KEY);
    }
  } catch (_) { /* ignore */ }
  // A File cannot survive a reload; this covers a sign-in that did not reload.
  if (pendingJobInMemory && Date.now() - pendingJobInMemory.stamp < PENDING_JOB_TTL_MS) {
    return pendingJobInMemory;
  }
  return null;
}

function clearPendingJob() {
  pendingJobInMemory = null;
  try {
    localStorage.removeItem(PENDING_JOB_KEY);
  } catch (_) { /* ignore */ }
}

const formatRetention = (seconds) => {
  if (seconds >= 86400) return `${Math.round(seconds / 86400)} day${seconds >= 172800 ? 's' : ''}`;
  if (seconds >= 3600) return `${Math.round(seconds / 3600)} hour${seconds >= 7200 ? 's' : ''}`;
  return `${Math.max(1, Math.round(seconds / 60))} min`;
};

const ProfileNetworkIcons = ({ profile, size = 12 }) => (
  <span className="flex items-center gap-1.5">
    <span className={profile?.connected?.includes('tiktok') ? 'text-ink' : 'text-muted opacity-40'}>
      <TikTokIcon size={size} />
    </span>
    <span className={profile?.connected?.includes('instagram') ? 'text-ink' : 'text-muted opacity-40'}>
      <Instagram size={size} />
    </span>
    <span className={profile?.connected?.includes('youtube') ? 'text-ink' : 'text-muted opacity-40'}>
      <Youtube size={size} />
    </span>
  </span>
);

const UserProfileSelector = ({ profiles, selectedUserId, onSelect, onConnect }) => {
  const [isOpen, setIsOpen] = useState(false);

  if (!profiles || profiles.length === 0) return null;

  const selectedProfile = profiles.find(p => p.username === selectedUserId) || profiles[0];
  const autoId = isAutoProfileId(selectedProfile?.username);

  return (
    <div className="relative z-50">
      <button
        onClick={() => setIsOpen(!isOpen)}
        aria-label="social profile"
        /* Phone: avatar + chevron only. A 180px pill next to the menu button,
           the section title and the minutes meter overflowed a 360px header. */
        className="flex items-center justify-between gap-1 bg-paper3/60 border border-rule2 rounded-input px-2 sm:px-3 py-2 text-sm text-ink2 hover:bg-paper3 transition-colors sm:min-w-[180px]"
      >
        <span className="flex items-center gap-2">
          <div className="w-5 h-5 rounded-full bg-paper3 border border-rule flex items-center justify-center font-mono text-micro text-brass shrink-0">
            {autoId ? "S" : (selectedProfile?.username?.substring(0, 1).toUpperCase() || "U")}
          </div>
          {autoId ? (
            <span className="hidden sm:flex"><ProfileNetworkIcons profile={selectedProfile} size={13} /></span>
          ) : (
            <span className="hidden sm:block font-medium text-ink truncate max-w-[100px]">{selectedProfile?.username || "Select User"}</span>
          )}
        </span>
        <ChevronDown size={14} className={`text-muted transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div className="absolute top-full mt-2 right-0 w-64 card overflow-hidden">
          <div className="max-h-60 overflow-y-auto custom-scrollbar">
            {profiles.map((profile) => (
              <button
                key={profile.username}
                onClick={() => {
                  onSelect(profile.username);
                  setIsOpen(false);
                }}
                className="w-full flex items-center justify-between px-4 py-3 hover:bg-paper3 transition-colors text-left group border-b border-rule last:border-0"
              >
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-full bg-paper3 flex items-center justify-center font-mono text-micro text-ink border border-rule shrink-0">
                    {isAutoProfileId(profile.username) ? "S" : profile.username.substring(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-ink2 group-hover:text-ink transition-colors truncate">
                      {isAutoProfileId(profile.username)
                        ? `Social profile ${profiles.indexOf(profile) + 1}`
                        : profile.username}
                    </div>
                    <div className="flex gap-2 mt-0.5">
                      {/* Status indicators */}
                      <div className={`flex items-center gap-1 ${profile.connected.includes('tiktok') ? 'text-ink2' : 'text-muted opacity-40'}`}>
                        <TikTokIcon size={10} />
                      </div>
                      <div className={`flex items-center gap-1 ${profile.connected.includes('instagram') ? 'text-ink2' : 'text-muted opacity-40'}`}>
                        <Instagram size={10} />
                      </div>
                      <div className={`flex items-center gap-1 ${profile.connected.includes('youtube') ? 'text-ink2' : 'text-muted opacity-40'}`}>
                        <Youtube size={10} />
                      </div>
                    </div>
                  </div>
                </div>
                {selectedUserId === profile.username && <Check size={14} className="text-brass shrink-0" />}
              </button>
            ))}
          </div>
          {/* For managed users this dropdown otherwise does nothing (one profile,
              nothing to switch) — its real job is being the door to connecting
              the greyed-out networks it displays. */}
          {onConnect && (
            <button
              onClick={() => { setIsOpen(false); onConnect(); }}
              className="w-full flex items-center gap-2 px-4 py-3 text-sm text-brass hover:bg-paper3 transition-colors text-left border-t border-rule"
            >
              <Share2 size={14} /> Connect / manage accounts
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const SESSION_KEY = 'openshorts_session';

// Where a clip is in its life: rejected, on YouTube (scheduled or live),
// marked done, or still to edit.
function clipStatus(clip) {
  if (clip?.rejected) return 'rejected';
  const yt = clip?.youtube;
  if (yt?.video_id) {
    const at = yt.publish_at ? Date.parse(yt.publish_at) : NaN;
    return Number.isFinite(at) && at > Date.now() ? 'scheduled' : 'published';
  }
  return clip?.done ? 'done' : 'todo';
}

// The server's own explanation for a rejected/failed job, readable: FastAPI
// answers {"detail": "..."} or {"detail": {"message": ...}}. Showing the raw
// JSON (or a generic "failed") hid actionable reasons such as "this video is
// only 30s long", and new users in the tutorial saw only "That run failed".
const readableError = (raw) => {
  const text = String(raw || '').trim();
  try {
    const body = JSON.parse(text);
    const d = body?.detail ?? body;
    if (typeof d === 'string' && d) return d.slice(0, 300);
    if (d && typeof d.message === 'string') return d.message.slice(0, 300);
  } catch (_) { /* not JSON */ }
  return text.replace(/^Error:\s*/, '').slice(0, 300) || 'Something went wrong.';
};
// Matches the self-host JOB_RETENTION_SECONDS default. A restore whose job was
// already purged server-side (Cloud keeps it 1 h) gets a 404 from the status
// poll, which clears the saved session (see lib/jobPoll.js).
const SESSION_MAX_AGE = 86400000; // 24 hours

// Mock polling function
const pollJob = async (jobId, raw = false) => {
  const res = await apiFetch(`/api/status/${jobId}${raw ? '?raw=1' : ''}`);
  if (!res.ok) throw new JobPollError(res.status);
  return res.json();
};

function App() {
  const [engineStarting, setEngineStarting] = useState(false);
  const [savedModelConfigured, setSavedModelConfigured] = useState(null);
  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      try {
        const settings = await apiJson('/api/settings');
        const chain = (settings.llm_chain || []).filter((entry) => {
          if (entry.enabled === false || !String(entry.model || '').trim()) return false;
          return entry.provider === 'custom'
            ? !!settings.providers?.custom?.base_url
            : !!settings.providers?.[entry.provider]?.has_key;
        });
        if (mounted) setSavedModelConfigured(chain.length > 0);
      } catch {
        if (mounted) setSavedModelConfigured(false);
      }
    };
    refresh();
    window.addEventListener('os:settings-saved', refresh);
    return () => {
      mounted = false;
      window.removeEventListener('os:settings-saved', refresh);
    };
  }, []);
  useEffect(() => {
    const update = (event) => setEngineStarting(!!event.detail);
    window.addEventListener('os:engine-starting', update);
    return () => window.removeEventListener('os:engine-starting', update);
  }, []);
  // Cloud auth/billing session (inert when billing is disabled).
  const { billingEnabled, isManaged, isSignedIn, me, plan, refreshMe, jobRetentionSeconds, localLlm } = useAuth();
  const [showLogin, setShowLogin] = useState(false);
  const [showTopUp, setShowTopUp] = useState(false);
  // Free plan: "want the watermark off?" once per job, when the clips land.
  const [showWmNotice, setShowWmNotice] = useState(false);
  const wmNoticedJobRef = useRef(null);
  const [showPlanChoice, setShowPlanChoice] = useState(false);
  const [tutorialPhase, setTutorialPhase] = useState(null); // null | intro | coach | celebrate
  const [showTrialUpgrade, setShowTrialUpgrade] = useState(false);
  const [topUpInfo, setTopUpInfo] = useState({});
  // {processed_minutes, total_minutes} when the running/finished job clips
  // only the first part of the source (the quota wall's free offer).
  const [partialJob, setPartialJob] = useState(null);
  // The free plan's first video, clipped whole past the 20-minute balance.
  const [firstVideoJob, setFirstVideoJob] = useState(false);
  // {position, ahead, eta_seconds} while the job waits in line, else null.
  const [queueInfo, setQueueInfo] = useState(null);
  // Why the last job could not start or failed, in plain words (or '').
  const [jobError, setJobError] = useState('');
  // Durable R2 URLs (per clip index) for the current job — used as a fallback when
  // the ephemeral local /videos/ files have been cleaned up (e.g. after a reload).
  const [durableClips, setDurableClips] = useState({});

  const [apiKey] = useState(localStorage.getItem('gemini_key') || '');
  // Social API State - Load encrypted or plain
  const [uploadPostKey] = useState(() => {
    const stored = localStorage.getItem('uploadPostKey_v3');
    if (stored) return decrypt(stored);
    return '';
  });
  // ElevenLabs API State - Load encrypted
  const [elevenLabsKey] = useState(() => {
    const stored = localStorage.getItem('elevenLabsKey_v1');
    if (stored) return decrypt(stored);
    return '';
  });

  // fal.ai API State - Load encrypted
  const [falKey] = useState(() => {
    const stored = localStorage.getItem('falKey_v1');
    if (stored) return decrypt(stored);
    return '';
  });

  const [uploadUserId, setUploadUserId] = useState(() => localStorage.getItem('uploadUserId') || '');
  const [userProfiles, setUserProfiles] = useState([]); // List of {username, connected: []}
  // Post-generation social nudge: shown at the results peak until the user
  // either connects a network or dismisses it. Only 2.7% of cloud users who
  // reach the social flow ever connect an account — this is the moment (clips
  // just appeared) with the best odds of moving that number.
  const [socialNudgeDismissed, setSocialNudgeDismissed] = useState(() => {
    try { return localStorage.getItem('os_social_nudge_dismissed') === '1'; } catch (_) { return false; }
  });
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [jobId, setJobId] = useState(null);
  const [status, setStatus] = useState('idle'); // idle, processing, complete, error
  const [results, setResults] = useState(null);
  // Best clips first. The backend hands them back in transcript order, which
  // buries the strongest one wherever it happens to fall in the video — and
  // the first card is the one people actually watch and publish.
  //
  // The ORIGINAL array position travels with each clip and is what gets passed
  // down as `index`: it is the clip's identity everywhere else (clip_index on
  // /api/subtitle, /api/edit and publishing, the clip-N.mp4 download name, the
  // saved per-clip project state). Sorting the array itself would silently
  // repoint all of that at the wrong clip.
  const rankedClips = useMemo(() => {
    const clips = results?.clips;
    if (!Array.isArray(clips)) return [];
    return clips
      .map((clip, index) => ({ clip, index }))
      .sort((a, b) => {
        const sa = Number.isFinite(a.clip?.predicted_score) ? a.clip.predicted_score : -1;
        const sb = Number.isFinite(b.clip?.predicted_score) ? b.clip.predicted_score : -1;
        // Ties (and clips with no score at all) keep transcript order.
        return sb - sa || a.index - b.index;
      });
  }, [results]);

  // Clip list management: status filter, sort, bulk selection, workspace.
  const [clipFilter, setClipFilter] = useState('all');
  const [clipSort, setClipSort] = useState('score');
  const [selectedIdx, setSelectedIdx] = useState(() => new Set());
  const [focusIdx, setFocusIdx] = useState(null);       // original clip index in the workspace
  const [workspaceDirty, setWorkspaceDirty] = useState(false);
  const [pendingWorkspaceAction, setPendingWorkspaceAction] = useState(null);
  // Saved or reverted while the question was up: nothing left to ask about.
  useEffect(() => { if (!workspaceDirty) setPendingWorkspaceAction(null); }, [workspaceDirty]);
  const [draftReset, setDraftReset] = useState(0);   // bumped by "discard": the shared draft reloads what is saved
  const requestWorkspaceAction = (action) => {
    if (workspaceDirty) setPendingWorkspaceAction(() => action);
    else action();
  };
  const warmedScenes = useRef(new Set());
  const warmedSubtitleSettings = useRef(new Set());
  const [focusCmd, setFocusCmd] = useState(null);       // { name, n } keyboard command
  const [showWorkspaceKeys, setShowWorkspaceKeys] = useState(false);
  // Workspace tab: clip | trim | frame | subs | hook | check. Kept when
  // stepping to another clip, so a pass over one step goes clip by clip.
  const [wsTab, setWsTab] = useState('clip');
  const [hookOverlay, setHookOverlay] = useState(null);
  const openWorkspace = useCallback((index, tab = 'trim') => { setWsTab(tab); setFocusIdx(index); }, []);
  // Done / not done for a clip (the workspace's Done button).
  const toggleClipDone = async (index, done) => {
    patchClip(index, { done });
    try {
      const res = await apiFetch(`/api/clip/${jobId}/${index}/done`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ done }),
      });
      if (!res.ok) patchClip(index, { done: !done });
    } catch {
      patchClip(index, { done: !done });
    }
  };
  const [bulkBusy, setBulkBusy] = useState(false);
  const [scheduleSubset, setScheduleSubset] = useState(null);
  // Pre-publish checklist summaries per clip index ({ok, warn, fail, info}).
  const [clipChecks, setClipChecks] = useState({});
  useEffect(() => { setSelectedIdx(new Set()); setFocusIdx(null); setClipFilter('all'); setClipChecks({}); }, [jobId]);
  useEffect(() => {
    if (focusIdx === null || !jobId) return;
    const key = `${jobId}:${focusIdx}`;
    if (warmedScenes.current.has(key)) return;
    warmedScenes.current.add(key);
    apiJson(`/api/clip/${jobId}/${focusIdx}/scenes`).catch(() => {});
    // SubtitleModal also fetches the global defaults on open. This settings
    // GET is a cheap read; the transcript GET may trigger a remote restore.
    if (!warmedSubtitleSettings.current.has(key)) {
      warmedSubtitleSettings.current.add(key);
      apiJson('/api/settings').catch(() => {});
    }
  }, [focusIdx, jobId]);
  // Renders made in one card (workspace or grid) land in the job metadata;
  // re-reading it on every workspace switch keeps the other copy current.
  useEffect(() => {
    if (jobId && results?.clips?.length) refreshResults();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusIdx]);
  const visibleClips = useMemo(() => {
    const list = clipSort === 'order'
      ? [...rankedClips].sort((a, b) => a.index - b.index)
      : rankedClips;
    if (clipFilter === 'all') return list.filter(({ clip }) => !clip.rejected);
    if (clipFilter === 'issues') {
      return list.filter(({ clip, index }) => !clip.rejected && (clipChecks[index]?.fail || clipChecks[index]?.warn));
    }
    return list.filter(({ clip }) => clipStatus(clip) === clipFilter);
  }, [rankedClips, clipFilter, clipSort, clipChecks]);
  // Re-run the checklist whenever a clip's file or text changes (renders,
  // title edits); the backend caches the slow media part per file.
  const checksKey = (results?.clips || []).map((c) => [c.video_url, c.video_title_for_youtube_short,
    c.video_description_for_tiktok, c.auto_hook?.text, c.rejected, c.youtube?.video_id].join('|')).join(' / ');
  useEffect(() => {
    if (status !== 'complete' || !jobId || !checksKey) return undefined;
    let stop = false;
    let t;
    const fetchChecks = async (retry) => {
      try {
        const res = await apiFetch(`/api/checks/${jobId}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        if (stop) return;
        const next = {};
        Object.entries(body).forEach(([i, r]) => { next[i] = r.summary; });
        setClipChecks(next);
      } catch {
        // Advisory only: one retry (the backend may still be starting).
        if (retry && !stop) t = setTimeout(() => fetchChecks(false), 5000);
      }
    };
    t = setTimeout(() => fetchChecks(true), 1200);
    return () => { stop = true; clearTimeout(t); };
  }, [checksKey, jobId, status]);
  const issueCount = rankedClips.filter(({ clip, index }) => !clip.rejected
    && (clipChecks[index]?.fail || clipChecks[index]?.warn)).length;
  const onChecks = (index, summary) => setClipChecks((prev) => ({ ...prev, [index]: summary }));
  const clipCounts = useMemo(() => {
    const c = { all: 0, todo: 0, done: 0, scheduled: 0, published: 0, rejected: 0 };
    rankedClips.forEach(({ clip }) => {
      const s = clipStatus(clip);
      c[s] += 1;
      if (s !== 'rejected') c.all += 1;
    });
    return c;
  }, [rankedClips]);
  // The Hook and Subtitles tabs' live preview is a separate ~500 KB chunk:
  // fetch it while the clip list is on screen, so the first open of those
  // tabs does not stall on it.
  const hasClips = !!results?.clips?.length;
  useEffect(() => {
    if (!hasClips) return undefined;
    const warm = () => { import('./components/RemotionPreview').catch(() => {}); };
    const id = window.requestIdleCallback ? window.requestIdleCallback(warm, { timeout: 4000 }) : setTimeout(warm, 1500);
    return () => (window.cancelIdleCallback ? window.cancelIdleCallback(id) : clearTimeout(id));
  }, [hasClips]);

  const patchClip = (index, patch) => {
    const id = jobId;
    if (jobIdRef.current !== id) return;
    setResults((prev) => {
      if (jobIdRef.current !== id) return prev;
      if (!prev?.clips?.[index]) return prev;
      return { ...prev, clips: prev.clips.map((c, i) => (i === index ? { ...c, ...patch } : c)) };
    });
  };
  const toggleSelect = useCallback((index) => {
    setSelectedIdx((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index); else next.add(index);
      return next;
    });
  }, []);
  // The clip shown in the detail pane (original index); falls back to the
  // first clip of the current filter when it is filtered out.
  const [activeClip, setActiveClip] = useState(null);
  const activeIdx = useMemo(() => {
    if (!visibleClips.length) return null;
    return visibleClips.some(({ index }) => index === activeClip) ? activeClip : visibleClips[0].index;
  }, [visibleClips, activeClip]);
  const [showProjectLogs, setShowProjectLogs] = useState(false);
  const [projectTitle, setProjectTitle] = useState('');
  useEffect(() => {
    setActiveClip(null);
    setProjectTitle('');
    if (!jobId) return;
    let cancelled = false;
    apiFetch('/api/local/projects').then((r) => r.json())
      .then((list) => {
        if (!cancelled) setProjectTitle((list || []).find((p) => p.job_id === jobId)?.title || '');
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [jobId, status]);
  // One clip into the schedule dialog (the card's YouTube button).
  const scheduleOne = useCallback((index) => {
    const clip = results?.clips?.[index];
    if (clip) setScheduleSubset([{ ...clip, _index: index }]);
  }, [results]);
  const bulkMeta = async (patch) => {
    setBulkBusy(true);
    for (const index of selectedIdx) {
      try {
        const res = await apiFetch(`/api/clip/${jobId}/${index}/meta`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
        });
        if (res.ok) patchClip(index, patch);
      } catch { /* leave that clip as it was */ }
    }
    setBulkBusy(false);
    setSelectedIdx(new Set());
  };
  const refreshResults = async () => {
    const id = jobId;
    if (!id) return;
    try {
      const data = await pollJob(id);
      if (jobIdRef.current !== id) return;
      if (data.result) setResults(data.result);
    } catch { /* keep current results */ }
  };
  // Workspace navigation moves through the clips currently listed.
  const stepFocus = (dir) => {
    const pos = visibleClips.findIndex(({ index }) => index === focusIdx);
    const next = visibleClips[pos + dir];
    if (next) setFocusIdx(next.index);
  };
  useEffect(() => {
    if (focusIdx === null) return undefined;
    const onKey = (e) => {
      if (e.defaultPrevented) return;   // an editor already handled this key
      const t = e.target;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey) return;
      // An editor or modal opened from the workspace owns the keyboard.
      if (editingClip !== null || reframingClip !== null || document.querySelector('[role="dialog"]')) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (WORKSPACE_HELP_KEY[key]) { e.preventDefault(); setShowWorkspaceKeys((v) => !v); return; }
      if (e.altKey && WORKSPACE_CLIP_KEYS[key]) { e.preventDefault(); requestWorkspaceAction(() => stepFocus(WORKSPACE_CLIP_KEYS[key])); return; }
      if (e.altKey) return;
      if (WORKSPACE_TAB_KEYS[key]) { e.preventDefault(); requestWorkspaceAction(() => setWsTab(WORKSPACE_TAB_KEYS[key])); return; }
      // In an editor tab the editor owns the other keys (space, S, I, O…).
      if (wsTab !== 'clip' && wsTab !== 'check') {
        if (WORKSPACE_ESCAPE_KEY[key]) requestWorkspaceAction(() => setWsTab('clip'));
        return;
      }
      if (WORKSPACE_ESCAPE_KEY[key]) { requestWorkspaceAction(() => { if (wsTab !== 'clip') setWsTab('clip'); else setFocusIdx(null); }); return; }
      if (WORKSPACE_CLIP_KEYS[key]) { e.preventDefault(); stepFocus(WORKSPACE_CLIP_KEYS[key]); return; }
      const name = { ...WORKSPACE_TRANSPORT_KEYS, ...WORKSPACE_SAFE_ZONE_KEYS, ...WORKSPACE_OTHER_KEYS }[key];
      if (!name) return;
      e.preventDefault();
      setFocusCmd((prev) => ({ name, n: (prev?.n || 0) + 1 }));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    if (!showWorkspaceKeys) return undefined;
    const close = (e) => {
      const target = e.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
      if (WORKSPACE_ESCAPE_KEY[e.key] || WORKSPACE_HELP_KEY[e.key]) { e.preventDefault(); setShowWorkspaceKeys(false); }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [showWorkspaceKeys]);
  // Bulk subtitles: apply one style to every clip of the job (triggered from
  // within a clip's subtitle modal via "apply to all").
  const [bulkSub, setBulkSub] = useState({ running: false, current: 0, total: 0, errors: 0 });
  const [bulkHook, setBulkHook] = useState({ running: false, current: 0, total: 0, errors: 0 });
  const [downloadingAll, setDownloadingAll] = useState(false);
  // Pre-flight quality gate: { info: {max_height, min_height, cookies_invalid}, data }
  const [qualityGate, setQualityGate] = useState(null);
  const [logs, setLogs] = useState([]);
  // When each server log line arrived (epoch s, parallel to logs), from /api/status.
  const [logTimes, setLogTimes] = useState([]);
  // Per-stage progress from /api/status (progress_events.py on the backend).
  const [jobProgress, setJobProgress] = useState(null);
  // Curated log by default; the raw toggle shows every pipeline line.
  const [rawLogs, setRawLogs] = useState(false);
  // Collapsed on phones: the log tail is the least useful thing on a 360px
  // screen and it was pushing the actual clips a full scroll down.
  const [logsVisible, setLogsVisible] = useState(() => {
    try { return window.innerWidth >= 768; } catch { return true; }
  });
  const [processingMedia, setProcessingMedia] = useState(null);
  const [activeTab, setActiveTab] = useState('dashboard'); // dashboard, settings
  // Mobile only: the full nav lives in a drawer behind the header's menu button.
  const [navOpen, setNavOpen] = useState(false);
  // Reopened-project state (paid mode): per-clip {index, server_file, active_layers}
  // restored from the backend so ResultCards resume editing where they left off.
  const [projectState, setProjectState] = useState(null);
  // True when the current job was reopened from the library: its source video
  // was never persisted, so the session must not fall back to /api/source.
  const [noSource, setNoSource] = useState(false);

  const [sessionRecovered, setSessionRecovered] = useState(false);
  // The job a restored session was polling is no longer on the server.
  const [jobGone, setJobGone] = useState(false);
  const [showScheduleWeek, setShowScheduleWeek] = useState(false);
  // Clip editor overlay: index of the clip being edited, or null.
  const [editingClip, setEditingClip] = useState(null);
  const [reframingClip, setReframingClip] = useState(null);


  // Sync state for original video playback
  const [syncedTime, setSyncedTime] = useState(0);
  const [isSyncedPlaying, setIsSyncedPlaying] = useState(false);
  const [syncTrigger, setSyncTrigger] = useState(0);

  const handleClipPlay = (startTime) => {
    setSyncedTime(startTime);
    setIsSyncedPlaying(true);
    setSyncTrigger(prev => prev + 1);
  };

  const handleClipPause = () => {
    setIsSyncedPlaying(false);
  };

  // --- Project persistence (paid mode) ---
  // Debounced sync of each clip's browser-only edit state (Remotion layers +
  // current server file) to the backend, so a reopened project resumes intact.
  const clipStateSync = useRef({ jobId: null, pending: {}, files: {}, timer: null });
  // Read by in-flight async chases to notice that the user moved on to another job.
  const jobIdRef = useRef(jobId);
  useEffect(() => { jobIdRef.current = jobId; }, [jobId]);

  const flushClipState = () => {
    const s = clipStateSync.current;
    if (s.timer) { clearTimeout(s.timer); s.timer = null; }
    const entries = Object.entries(s.pending);
    if (!s.jobId || entries.length === 0) return;
    const clips = entries.map(([i, v]) => ({
      index: Number(i),
      active_layers: v.activeLayers,
      server_file: v.serverVideoFile,
    }));
    s.pending = {};
    apiFetch(`/api/projects/${s.jobId}/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clips }),
    }).catch(() => {});
  };

  // One /api/history read, reduced to this job's clips.
  const fetchDurableMap = async () => {
    const d = await apiJson('/api/history');
    const map = {};
    for (const v of (d.videos || [])) {
      if (v.job_id === jobId && v.clip_index != null) map[v.clip_index] = { url: v.view_url, filename: v.filename };
    }
    return map;
  };

  // A server-side edit rewrites the clip's file while the R2 re-archive behind it
  // is still in flight (_archive_clip_edit_bg is fire-and-forget), so the durable
  // map goes stale and the card falls back to streaming from the API. Re-read the
  // map on a backoff until the archived name matches the clip's new file, then it
  // can play from R2 again. Gives up quietly: staying on /videos is correct, just
  // slower, and is exactly what happens for self-hosted users all the time.
  // opts.source / opts.highlight: which surface opened it (CheckoutStarted
  // source) and which plan the modal puts forward (WatermarkModal: starter).
  // opts.partialJob: the trimmed job on screen, so the modal sells the rest of it.
  const openUpsell = (opts = {}) => {
    setTopUpInfo({ context: 'upsell', source: opts.source, highlight: opts.highlight,
                   partialJob: opts.partialJob || null });
    setShowTopUp(true);
  };

  // Out-of-minutes errors from the thumbnail studio, clip editor and autopilot
  // (lib/api.openQuotaWall) open the same wall as the main clip flow.
  const meStatus = me?.status;
  useEffect(() => {
    if (!isManaged) return undefined;
    const onWall = (ev) => {
      refreshMe();
      if (meStatus === 'trialing') { setShowTrialUpgrade(true); return; }
      const d = ev.detail || {};
      setTopUpInfo({ context: 'wall', required: d.required, remaining: d.remaining, source: d.source });
      setShowTopUp(true);
    };
    window.addEventListener(QUOTA_WALL_EVENT, onWall);
    return () => window.removeEventListener(QUOTA_WALL_EVENT, onWall);
  }, [isManaged, meStatus, refreshMe]);

  // The clips just landed on a free account: ask once, per job, whether they
  // want the mark off. A beat after the grid renders, so the first thing they
  // see is their clips and not a modal over them.
  useEffect(() => {
    if (status !== 'complete' || plan !== 'free' || !isManaged || !jobId) return;
    if (!(results?.clips?.length > 0)) return;
    // Not on top of the tutorial's celebrate step: it shows once that closes.
    if (tutorialPhase === 'coach' || tutorialPhase === 'celebrate') return;
    if (wmNoticedJobRef.current === jobId || watermarkNoticeDismissed(jobId)) return;
    wmNoticedJobRef.current = jobId;
    const t = setTimeout(() => { if (jobIdRef.current === jobId) setShowWmNotice(true); }, 2500);
    return () => clearTimeout(t);
  }, [status, plan, isManaged, jobId, results?.clips?.length, tutorialPhase]);

  // Paying re-points the clips already on screen at their clean twins (the API
  // does it from the Stripe webhook, a few seconds after the plan flips). Chase
  // the job result until no served file carries the wm_ prefix, then refresh
  // the durable map so the players switch to the clean R2 copies too.
  useEffect(() => {
    if (!isManaged || !jobId || !plan || plan === 'free') return;
    const isMarked = (c) => /\/wm_[^/]*$/.test(c?.video_url || '');
    if (!(results?.clips || []).some(isMarked)) return;
    let cancelled = false;
    (async () => {
      for (const delay of [1500, 3000, 6000, 12000, 20000]) {
        await new Promise((r) => setTimeout(r, delay));
        if (cancelled || jobIdRef.current !== jobId) return;
        let data;
        try { data = await pollJob(jobId); } catch { continue; }
        if (cancelled || jobIdRef.current !== jobId) return;
        if (data?.result) setResults(data.result);
        if (!(data?.result?.clips || []).some(isMarked)) {
          fetchDurableMap().then((m) => { if (!cancelled) setDurableClips(m); }).catch(() => {});
          return;
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, isManaged, jobId]);

  const chaseDurableFile = async (index, expectedFile) => {
    const forJob = jobId;
    for (const delay of [2500, 6000, 15000, 30000]) {
      await new Promise((r) => setTimeout(r, delay));
      if (jobIdRef.current !== forJob) return;
      let map;
      try { map = await fetchDurableMap(); } catch { return; }
      // A new job started mid-chase: this map describes the old one, so dropping
      // it here keeps it from overwriting the new job's URLs.
      if (jobIdRef.current !== forJob) return;
      setDurableClips(map);
      if (map[index]?.filename === expectedFile) return;
    }
  };

  const handleClipStateChange = (index, state) => {
    if (!isManaged || !jobId) return;
    const s = clipStateSync.current;
    if (s.jobId !== jobId) { s.pending = {}; s.files = {}; s.jobId = jobId; }
    s.pending[index] = state;
    // Cards report on mount too, so only an actual change of server file means an
    // edit just landed. The first report per clip is the mount, never a chase.
    const files = s.files || (s.files = {});
    const file = state?.serverVideoFile;
    if (file && files[index] !== file) {
      const isMount = files[index] === undefined;
      files[index] = file;
      if (!isMount) chaseDurableFile(index, file);
    }
    if (s.timer) clearTimeout(s.timer);
    s.timer = setTimeout(flushClipState, 2000);
  };

  // A recut replaced the clip's server file with a fresh render (burned layers
  // reset), so update the results, the reopened-project state and the synced
  // per-clip edit state, and let the ResultCard remount from the new file.
  const handleClipRerendered = (index, data) => {
    const newFile = (data.new_video_url || '').split('/').pop();
    setResults((prev) => {
      if (!prev?.clips?.[index]) return prev;
      const clips = prev.clips.slice();
      clips[index] = {
        ...clips[index],
        video_url: data.new_video_url,
        card_key: undefined,
        start: data.start,
        end: data.end,
        recipe: data.recipe,
      };
      return { ...prev, clips };
    });
    setProjectState((prev) => {
      if (!prev?.clips) return prev;
      return {
        ...prev,
        clips: prev.clips.map((c) => (c.index === index
          ? { ...c, server_file: newFile, active_layers: null }
          : c)),
      };
    });
    // The old durable R2 object is deleted when the recut is archived, so the
    // stale URL would 404 as a fallback; drop it until the next refresh.
    setDurableClips((prev) => {
      if (!(index in prev)) return prev;
      const next = { ...prev };
      delete next[index];
      return next;
    });
    handleClipStateChange(index, { activeLayers: null, serverVideoFile: newFile });
    if (data.text_changed) refreshClipMeta(index, { save_description: true });
  };

  // A re-cut moved the words: write a description for what is said now (and,
  // for a clip made in the Trim tab, a title). Runs after the render so a slow
  // or rate-limited model never holds it up; failures leave the old text.
  const refreshClipMeta = async (index, body) => {
    try {
      const res = await apiFetch(`/api/clip/${jobId}/${index}/rewrite`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      if (!res.ok) return;
      const meta = await res.json();
      const patch = { video_description_for_tiktok: meta.description, video_description_for_instagram: meta.description };
      if (body.save_title && meta.title) patch.video_title_for_youtube_short = meta.title;
      patchClip(index, patch);
    } catch { /* keep the old text */ }
  };

  // Open a job from the sidebar's project list. The status poll loads it:
  // a running job keeps streaming progress, a finished one comes back from
  // disk with its clips.
  const openProject = (projectJobId) => {
    if (projectJobId === jobId && status !== 'idle') { setActiveTab('dashboard'); return; }
    flushClipState();
    setProjectState(null);
    setNoSource(false);
    setJobId(projectJobId);
    setResults(null);
    setLogs([]);
    setLogTimes([]);
    setJobProgress(null);
    setJobError('');
    setQualityGate(null);
    setProcessingMedia({ type: 'server', payload: `/api/source/${projectJobId}` });
    setStatus('processing');
    setActiveTab('dashboard');
  };

  // Reopen an archived project from the History tab: the backend re-downloads
  // its files from R2 into the server's working dir and returns the full state.
  const restoreProject = async (projectJobId) => {
    const data = await apiJson(`/api/projects/${projectJobId}/restore`, { method: 'POST' });
    flushClipState();
    setProjectState(data.project_state || null);
    setNoSource(true);
    setJobId(data.job_id);
    setResults(data.result || null);
    setLogs(['♻️ Project restored from your library.']);
    setLogTimes([Date.now() / 1000]);
    setProcessingMedia(null);
    setQualityGate(null);
    setStatus('complete');
    setActiveTab('dashboard');
  };

  // Apply one subtitle style to every clip of the job, sequentially.
  const handleBulkSubtitles = async (options) => {
    const clips = results?.clips || [];
    const total = clips.length;
    if (!total) return;
    setBulkSub({ running: true, current: 0, total, errors: 0 });
    let errors = 0;
    for (let i = 0; i < total; i++) {
      setBulkSub({ running: true, current: i + 1, total, errors });
      try {
        const res = await apiFetch('/api/subtitle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            job_id: jobId,
            clip_index: i,
            position: options.position,
            font_size: options.fontSize,
            font_name: options.fontName,
            font_color: options.fontColor,
            border_color: options.borderColor,
            border_width: options.borderWidth,
            bg_color: options.bgColor,
            bg_opacity: options.bgOpacity,
            style: options.style || 'pill',
            highlight_color: options.highlightColor || '#FFD700',
            effect: options.effect || 'none',
            base_opacity: options.baseOpacity ?? 1.0,
            uppercase: options.uppercase || false,
            reveal: options.reveal || false,
            shadow: options.shadow || 0,
            bold: options.bold ?? true,
            italic: !!options.italic,
            letter_spacing: options.letterSpacing || 0,
            max_chars: options.maxChars ?? null,
            max_duration: options.maxDuration ?? null,
            // Chain from the clip's current server file (its video_url basename).
            input_filename: (clips[i].video_url || '').split('/').pop(),
            // The clip open in the editor carries its text edits; every other
            // clip keeps the edits it already has (the server burns them).
            ...(i === options.clipIndex
              ? { words: options.captions || null, reset_words: !!options.resetWords }
              : {}),
          }),
        });
        if (!res.ok) errors++;
      } catch {
        errors++;
      }
    }
    setBulkSub({ running: false, current: total, total, errors });
    // The look also becomes the caption default for new projects (Settings ->
    // subtitles), as "apply to all" does for hooks. It used to stay in this
    // project only, so the next video came out in the old Settings style.
    try {
      await apiFetch('/api/settings/subtitle_defaults', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          style: options.style || 'karaoke',
          position: options.position,
          font_name: options.fontName,
          font_size: options.fontSize,
          font_color: options.fontColor,
          highlight_color: options.highlightColor || '#FFD700',
          border_color: options.borderColor,
          border_width: options.borderWidth,
          effect: options.effect || 'none',
          base_opacity: options.baseOpacity ?? 1.0,
          uppercase: !!options.uppercase,
          max_chars: options.maxChars ?? 16,
          max_duration: options.maxDuration ?? 1.4,
          bold: options.bold ?? true,
          italic: !!options.italic,
          letter_spacing: options.letterSpacing || 0,
          shadow: options.shadow || 0,
        }),
      });
    } catch { /* the clips are done; the default is a convenience */ }
    refreshMe();
    // Refresh results so each ResultCard picks up its new subtitled video_url.
    try {
      const data = await pollJob(jobId);
      if (data.result) setResults(data.result);
    } catch { /* keep current results */ }
  };

  // One hook look (style, font, size, position, duration) on every clip of
  // the job; each clip keeps its own hook text. Also saved as the default for
  // new projects' auto-hooks.
  const handleBulkHooks = async (options) => {
    let clips = results?.clips || [];
    try {
      const fresh = await pollJob(jobId);          // current hook text per clip
      if (fresh.result?.clips) clips = fresh.result.clips;
    } catch { /* use what we have */ }
    const targets = clips
      .map((c, i) => ({ i, text: (c.auto_hook?.text || c.viral_hook_text || '').trim() }))
      .filter((t) => t.text);
    const total = targets.length;
    if (!total) return;
    const scale = typeof options.size === 'number' ? options.size : null;
    setBulkHook({ running: true, current: 0, total, errors: 0 });
    let errors = 0;
    for (let n = 0; n < total; n++) {
      const { i, text } = targets[n];
      setBulkHook({ running: true, current: n + 1, total, errors });
      try {
        const res = await apiFetch('/api/hook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            job_id: jobId,
            clip_index: i,
            text,
            position: options.position,
            y: options.y,
            size: scale ? 'M' : (options.size || 'M'),
            scale,
            style: options.style || 'pill',
            font: options.font || null,
            duration_seconds: options.remotion?.displayDurationSec ?? null,
            input_filename: (clips[i].video_url || '').split('/').pop(),
          }),
        });
        if (!res.ok) errors++;
      } catch {
        errors++;
      }
    }
    setBulkHook({ running: false, current: total, total, errors });
    // Default for new projects: the server's auto-hook settings and the
    // upload form's style picker.
    try {
      await apiFetch('/api/local/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hook_defaults: {
          style: options.style || 'pill', font: options.font || null, scale: scale || 1,
          position: options.position || 'auto',
          duration_seconds: options.remotion?.displayDurationSec ?? 5,
        } }),
      });
      localStorage.setItem('os_auto_hook_style_v2', options.style || 'pill');
    } catch { /* defaults are a convenience */ }
    try {
      const data = await pollJob(jobId);
      if (data.result) setResults(data.result);
    } catch { /* keep current results */ }
  };

  // "copy all": every clip as #N / Name / Description, ready to paste.
  const [copiedAll, setCopiedAll] = useState(false);
  const copyAllMeta = async () => {
    const blocks = (results?.clips || [])
      .map((clip, i) => (clip?.rejected ? null : clipCopyBlock(clip, i)))
      .filter(Boolean);
    try {
      await navigator.clipboard.writeText(blocks.join('\n\n'));
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1500);
    } catch { /* clipboard unavailable */ }
  };

  const handleDownloadAll = async () => {
    if (!jobId) return;
    setDownloadingAll(true);
    try {
      const res = await apiFetch(`/api/jobs/${jobId}/download-all`);
      if (!res.ok) throw new Error(await res.text());
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `autoshortscut_clips_${(jobId || '').slice(0, 8)}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert(`Download failed: ${e.message}`);
    } finally {
      setDownloadingAll(false);
    }
  };

  // Session Recovery: Restore on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(SESSION_KEY);
      if (!saved) return;
      const session = JSON.parse(saved);
      if (Date.now() - session.timestamp > SESSION_MAX_AGE) {
        localStorage.removeItem(SESSION_KEY);
        return;
      }
      if (session.jobId && session.status && session.status !== 'idle') {
        setJobId(session.jobId);
        setResults(session.results || null);
        // Restore the source preview. Older sessions (or uploads) saved no
        // media, so fall back to the backend-served source for this job —
        // except for reopened projects, whose source was never persisted.
        if (session.processingMedia) setProcessingMedia(session.processingMedia);
        else if (!session.noSource) setProcessingMedia({ type: 'server', payload: `/api/source/${session.jobId}` });
        if (session.noSource) setNoSource(true);
        if (session.projectState) setProjectState(session.projectState);
        if (session.activeTab) setActiveTab(session.activeTab);
        // If was processing, resume polling; if complete/error, just show results
        setStatus(session.status === 'processing' ? 'processing' : session.status);
        setSessionRecovered(true);
        setTimeout(() => setSessionRecovered(false), 5000);
      }
    } catch (e) {
      localStorage.removeItem(SESSION_KEY);
    }
  }, []);

  // Session Recovery: Save state changes
  useEffect(() => {
    if (status === 'idle') {
      localStorage.removeItem(SESSION_KEY);
      return;
    }
    try {
      // URL (YouTube) media serializes as-is. Uploaded 'file' media is a blob
      // that can't be persisted, so point the recovered preview at the source
      // served by the backend instead of dropping it.
      let persistMedia = null;
      if (processingMedia?.type === 'url') persistMedia = processingMedia;
      else if (processingMedia && jobId) persistMedia = { type: 'server', payload: `/api/source/${jobId}` };
      const sessionData = {
        jobId,
        status,
        results,
        processingMedia: persistMedia,
        activeTab,
        noSource,
        projectState,
        timestamp: Date.now()
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(sessionData));
    } catch (e) {
      // localStorage full or serialization error - ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId, status, results, activeTab, noSource, projectState]);

  useEffect(() => {
    // Encrypt Gemini Key too for consistency if desired, but user asked specifically about Social integration not saving well.
    // For now keeping gemini plain for compatibility unless requested.
    if (apiKey) localStorage.setItem('gemini_key', apiKey);
  }, [apiKey]);

  useEffect(() => {
    if (uploadPostKey) {
      localStorage.setItem('uploadPostKey_v3', encrypt(uploadPostKey));
    }
    if (uploadUserId) {
      localStorage.setItem('uploadUserId', uploadUserId);
    }
  }, [uploadPostKey, uploadUserId]);

  useEffect(() => {
    if (elevenLabsKey) {
      localStorage.setItem('elevenLabsKey_v1', encrypt(elevenLabsKey));
    }
  }, [elevenLabsKey]);

  useEffect(() => {
    if (falKey) {
      localStorage.setItem('falKey_v1', encrypt(falKey));
    }
  }, [falKey]);

  useEffect(() => {
    if ((uploadPostKey || isManaged) && userProfiles.length === 0) {
      fetchUserProfiles({ silent: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadPostKey, isManaged]);

  // For managed users, fetch the durable R2 URLs of the current job's clips. The
  // preview player prefers them (free egress, edge-served, and not competing with
  // the renders for the API process), and falls back to /videos when the local
  // file is newer than the archived one or the signed link fails.
  // Kept fresh by chaseDurableFile after each edit and by the completion chase
  // below; until either lands, the card just streams from /videos.
  useEffect(() => {
    if (!isManaged || !jobId || !(results?.clips?.length)) { setDurableClips({}); return; }
    let cancelled = false;
    fetchDurableMap()
      .then((map) => { if (!cancelled) setDurableClips(map); })
      .catch(() => {});
    return () => { cancelled = true; };
    // Keyed on the clip COUNT, not on results: the status poll hands back a new
    // results object every couple of seconds while the job runs, and this used to
    // re-read the history on every one of them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isManaged, jobId, results?.clips?.length]);

  // A job is marked complete BEFORE _archive_managed_job has finished uploading
  // (app.py:878), so the read above can land while R2 still has nothing for it and
  // every card would stream from the API for the rest of the session. Chase until
  // all clips have a durable copy.
  useEffect(() => {
    const count = results?.clips?.length || 0;
    if (!isManaged || !jobId || status !== 'complete' || !count) return;
    let cancelled = false;
    (async () => {
      for (const delay of [0, 3000, 8000, 20000, 40000]) {
        if (delay) await new Promise((r) => setTimeout(r, delay));
        if (cancelled) return;
        let map;
        try { map = await fetchDurableMap(); } catch { return; }
        if (cancelled) return;
        setDurableClips(map);
        if (Object.keys(map).length >= count) return;
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isManaged, jobId, status, results?.clips?.length]);

  // Read at failure time: the poll effect must not restart when auth settles.
  const historyAvailableRef = useRef(false);
  historyAvailableRef.current = billingEnabled && isSignedIn;
  const handleResetRef = useRef(null);
  const pollInFlightRef = useRef(null);

  useEffect(() => {
    let interval;
    let failures = 0;
    if ((status === 'processing' || status === 'completed') && jobId) {
      interval = setInterval(async () => {
        if (pollInFlightRef.current) return;
        const token = {};
        pollInFlightRef.current = token;
        const id = jobId;
        try {
          const data = await pollJob(id, rawLogs);
          if (jobIdRef.current !== id) return;
          failures = 0;
          if (data.progress) setJobProgress(data.progress);

          // Update results if available (real-time)
          if (data.result) {
            setResults(data.result);
          }

          if (data.partial) setPartialJob(data.partial);
          setQueueInfo(data.status === 'queued' && data.queue ? data.queue : null);

          if (data.status === 'completed') {
            setQueueInfo(null);
            setStatus('complete');
            clearInterval(interval);
            refreshMe();
          } else if (data.status === 'failed') {
            setStatus('error');
            const errorMsg = data.error || (data.logs && data.logs.length > 0 ? data.logs[data.logs.length - 1] : "Process failed");
            setJobError(readableError(errorMsg));
            setLogs(prev => [...prev, "Error: " + errorMsg]);
            clearInterval(interval);
            refreshMe();
          } else {
            // Update logs if available
            if (data.logs) {
              setLogs(data.logs);
              setLogTimes(data.log_times || []);
            }
          }
        } catch (e) {
          if (jobIdRef.current !== id) return;
          console.error("Polling error", e);
          failures += 1;
          if (pollFailureAction(e, failures) === 'gone') {
            clearInterval(interval);
            // Back to idle (which drops the saved session) and on to History,
            // where a finished job's clips are kept.
            handleResetRef.current();
            setSessionRecovered(false);
            setJobGone(true);
            if (historyAvailableRef.current) setActiveTab('history');
          }
        } finally {
          if (pollInFlightRef.current === token) pollInFlightRef.current = null;
        }
      }, 1000);
    }
    return () => {
      clearInterval(interval);
      pollInFlightRef.current = null;
    };
  }, [status, jobId, refreshMe, rawLogs]);


  // silent: background auto-fetch — never alert(), just log. Managed users need
  // no local key (the server resolves its own); BYOK sends the header.
  const fetchUserProfiles = async ({ silent = false } = {}) => {
    if (!uploadPostKey && !isManaged) return;
    try {
      const res = await apiFetch('/api/social/user', {
        headers: uploadPostKey ? { 'X-Upload-Post-Key': uploadPostKey } : {}
      });
      if (!res.ok) throw new Error("Failed to fetch");
      const data = await res.json();
      if (data.profiles && data.profiles.length > 0) {
        setUserProfiles(data.profiles);
        // Auto select first if none selected
        if (!uploadUserId) {
          setUploadUserId(data.profiles[0].username);
        }
      } else if (!silent) {
        alert("No profiles found for this API Key.");
      }
    } catch (e) {
      if (!silent) alert("Error fetching User Profiles. Please check key.");
      console.error(e);
    }
  };

  // Hosted is paid-only (no BYOK core). Self-host uses BYOK keys.
  // `keysMissing` now means "self-host BYOK keys missing" — it never fires on hosted.
  // A self-hosted server running the moment picker on a local LLM
  // (LLM_BASE_URL) does not need a Gemini key for the core pipeline.
  const geminiOk = !!apiKey || !!localLlm || savedModelConfigured === true;
  // Upload-Post only powers social auto-posting; clipping works without it.
  // Wait for the saved settings check before blocking or showing a warning;
  // config/settings load independently during desktop startup.
  const keysMissing = !billingEnabled && !geminiOk && savedModelConfigured === false;
  const needsPlan = billingEnabled && !isManaged;   // hosted, signed-out or no active plan/trial

  // Fresh sign-up: Clip Generator tutorial (AuthContext set os_show_clip_tutorial
  // after the auth redirect). QA: #app?tutorial=1. Resume coach if they refreshed
  // mid-job. Runs once on mount so a later isSignedIn flip cannot reset intro→coach.
  useEffect(() => {
    let showTutorial = false;
    let resumeCoach = false;
    try {
      const q = new URLSearchParams((window.location.hash.split('?')[1] || ''));
      const qa = q.get('tutorial');
      if (qa === '1') showTutorial = true;
      if (qa === 'coach') resumeCoach = true;
      if (qa === 'celebrate') { setTutorialPhase('celebrate'); return; }
      if (localStorage.getItem('os_show_clip_tutorial') === '1') showTutorial = true;
      if (localStorage.getItem('os_clip_tutorial') === 'coach') resumeCoach = true;
      // A request parked before the sign-in redirect is about to resume on its
      // own: opening the intro ("paste a link and generate") on top of a job
      // that is already starting contradicts itself. Skip it for this signup.
      if (showTutorial && peekPendingJob()) {
        showTutorial = false;
        localStorage.removeItem('os_show_clip_tutorial');
      }
    } catch (_) { /* ignore */ }
    if (showTutorial) {
      setTutorialPhase('intro');
      setActiveTab('dashboard');
    } else if (resumeCoach) {
      setTutorialPhase('coach');
      setActiveTab('dashboard');
    }
  }, []);

  // Legacy: an older build may still have set os_show_plan_choice. Don't open it
  // on top of the tutorial.
  useEffect(() => {
    if (tutorialPhase) return;
    if (!(billingEnabled && isSignedIn)) return;
    let showPlans = false;
    try { showPlans = localStorage.getItem('os_show_plan_choice') === '1'; } catch (_) { /* ignore */ }
    if (showPlans) {
      setShowPlanChoice(true);
      try { localStorage.removeItem('os_show_plan_choice'); } catch (_) { /* ignore */ }
    }
  }, [billingEnabled, isSignedIn, tutorialPhase]);

  const tutorialLock = tutorialPhase === 'intro' || tutorialPhase === 'coach' || tutorialPhase === 'celebrate';

  // Sign-up survey (cloud/onboarding.py): before the tutorial intro, never on
  // top of a job that is already running (a parked request resuming, or the
  // coach phase) or of the celebration.
  const [surveyDone, setSurveyDone] = useState(false);
  const showSurvey = billingEnabled && !!me?.onboarding_survey_pending && !surveyDone
    && (tutorialPhase === null || tutorialPhase === 'intro') && status === 'idle';

  useEffect(() => {
    if (tutorialLock && activeTab !== 'dashboard') setActiveTab('dashboard');
  }, [tutorialLock, activeTab]);

  // Deep links into a tab: #app?tab=autopilot (Autopilot emails, the social
  // connect page's return URL). Read once per hash change, then the query is
  // dropped so a reload does not keep forcing the tab.
  const [autopilotConnected, setAutopilotConnected] = useState(false);
  useEffect(() => {
    const DEEP_LINK_TABS = ['autopilot', 'history', 'settings', 'thumbnails', 'dashboard'];
    const apply = () => {
      const hash = window.location.hash || '';
      if (!hash.startsWith('#app?')) return;
      const params = new URLSearchParams(hash.slice(5));
      const tab = params.get('tab');
      if (!tab || !DEEP_LINK_TABS.includes(tab)) return;  // e.g. #app?tutorial=1
      setActiveTab(tab);
      if (tab === 'autopilot' && params.get('connected') === '1') setAutopilotConnected(true);
      try { window.history.replaceState(null, '', '#app'); } catch (_) { /* ignore */ }
    };
    apply();
    window.addEventListener('hashchange', apply);
    return () => window.removeEventListener('hashchange', apply);
  }, []);

  useEffect(() => {
    if (tutorialPhase === 'coach' && status === 'complete' && (results?.clips?.length > 0)) {
      setTutorialPhase('celebrate');
      track('ClipTutorialCompleted', { props: { clips: results.clips.length } });
    }
  }, [tutorialPhase, status, results]);

  const finishTutorial = () => {
    try { localStorage.setItem('os_clip_tutorial', 'done'); } catch (_) { /* ignore */ }
    try { localStorage.removeItem('os_show_clip_tutorial'); } catch (_) { /* ignore */ }
    setTutorialPhase(null);
  };
  const startTutorial = () => {
    try { localStorage.setItem('os_clip_tutorial', 'coach'); } catch (_) { /* ignore */ }
    try { localStorage.removeItem('os_show_clip_tutorial'); } catch (_) { /* ignore */ }
    track('ClipTutorialStarted');
    setTutorialPhase('coach');
    setActiveTab('dashboard');
  };
  const skipTutorial = () => {
    track('ClipTutorialSkipped', { props: { phase: tutorialPhase } });
    finishTutorial();
  };
  // Included in the plan (fully managed, no keys): Clip Generator + YouTube Studio.
  // Advanced (bring your own fal.ai + ElevenLabs keys): AI Shorts + AI Agent.
  const INCLUDED_TOOL_TABS = ['dashboard', 'thumbnails'];
  const ADVANCED_TOOL_TABS = ['saasshorts', 'ai-agent'];
  const TOOL_NAMES = { dashboard: 'the Clip Generator', thumbnails: 'the YouTube Studio' };
  const gateThisTab = needsPlan && INCLUDED_TOOL_TABS.includes(activeTab);      // included tool, no plan yet
  const advancedThisTab = billingEnabled && ADVANCED_TOOL_TABS.includes(activeTab); // BYOK-notice tools

  // Social nudge visibility: managed users with clips on screen and no network
  // connected yet. userProfiles being empty (not yet fetched / none created)
  // also counts as "not connected" — that is the 97% case.
  const connectedSocials = ((userProfiles.find((p) => p.username === uploadUserId) || userProfiles[0])?.connected) || [];
  const showSocialNudge = isManaged && !socialNudgeDismissed && connectedSocials.length === 0 && !tutorialLock;

  // One Seen event per job, only when the banner actually rendered.
  const socialNudgeSeenRef = useRef(null);
  useEffect(() => {
    if (status === 'complete' && (results?.clips?.length > 0) && showSocialNudge && socialNudgeSeenRef.current !== jobId) {
      socialNudgeSeenRef.current = jobId;
      track('SocialNudgeSeen', { props: { clips: results.clips.length } });
    }
  }, [status, results, showSocialNudge, jobId]);

  // Managed users connect their socials via Upload-Post's branded hosted page.
  const handleConnectSocials = async () => {
    try {
      const { access_url } = await apiJson('/api/social/connect', { method: 'POST' });
      // Same tab so the connect page's redirectUrl brings the user back into the app.
      if (access_url) window.location.href = access_url;
    } catch (e) {
      alert('Could not open the connection page. Please try again.');
    }
  };


  const handleProcess = async (data, forceLowQuality = false) => {
    // Hosted: must be signed in AND on an active plan/trial. Self-host: BYOK keys.
    if (billingEnabled) {
      // The billing gate below is unchanged: signed in, then entitled, then the
      // processing path. The only new thing is the first branch remembering what
      // the visitor asked for before sending them to sign in, so the resume
      // effect can hand the exact same request back to this function and let it
      // fall through the same gates.
      if (!isSignedIn) { stashPendingJob(data); setShowLogin(true); return; }
      if (!isManaged) { window.location.hash = '#/pricing'; return; }
    } else if (keysMissing) {
      setShowKeyModal(true);
      return;
    }
    // Past every gate, so this request is really running: nothing left to resume.
    clearPendingJob();
    setStatus('processing');
    setJobError('');
    setLogs(["starting process…"]);
    setJobProgress(null);
    setLogTimes([Date.now() / 1000]);
    setResults(null);
    // Studio handovers have no local media object; the preview switches to the
    // backend-served source once the job id is known.
    setProcessingMedia(data.type === 'thumbnail_session' ? null : data);
    setQualityGate(null);
    setProjectState(null);
    setNoSource(false);
    setPartialJob(null);
    setFirstVideoJob(false);

    try {
      let body;
      // BYOK sends the Gemini header; managed users rely on the bearer token
      // that apiFetch attaches automatically.
      const headers = apiKey ? { 'X-Gemini-Key': apiKey } : {};

      // Advanced generation controls: only sent when the user set them, so the
      // default request stays byte-identical to the pre-feature one.
      const advanced = {
        target_clips: data.targetClips || null,
        clip_min_seconds: data.clipMinSeconds || null,
        clip_max_seconds: data.clipMaxSeconds || null,
        // Sent explicitly both ways: absent means off for raw API callers,
        // but the dashboard always states the user's choice.
        auto_hook: data.autoHook ? '1' : '0',
        auto_hook_style: data.autoHook ? (data.autoHookStyle || 'pill') : null,
        // 'auto' is the server default, so only a deliberate choice travels.
        layouts: data.layout && data.layout !== 'auto' ? data.layout : null,
        // Set when the user took the quota wall's "clip the first N minutes"
        // offer: the server reserves N minutes and cuts the source to them.
        max_minutes: data.maxMinutes || null,
      };

      if (data.type === 'url') {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({
          url: data.payload,
          acknowledged: !!data.acknowledged,
          output_format: data.outputFormat || 'auto',
          force_low_quality: forceLowQuality,
          ...Object.fromEntries(Object.entries(advanced).filter(([, v]) => v != null)),
        });
      } else if (data.type === 'thumbnail_session') {
        // Handover from Thumbnail Studio (issue #68): the video and transcript
        // already live server-side, keyed by the Studio session.
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({
          thumbnail_session_id: data.payload,
          acknowledged: !!data.acknowledged,
          output_format: data.outputFormat || 'auto',
          ...Object.fromEntries(Object.entries(advanced).filter(([, v]) => v != null)),
        });
      } else {
        const formData = new FormData();
        formData.append('file', data.payload);
        formData.append('acknowledged', data.acknowledged ? 'true' : 'false');
        formData.append('output_format', data.outputFormat || 'auto');
        for (const [k, v] of Object.entries(advanced)) {
          if (v != null) formData.append(k, v);
        }
        body = formData;
      }

      const res = await apiFetch('/api/process', { method: 'POST', headers, body });

      if (!res.ok) throw new Error(await res.text());
      const resData = await res.json();

      // Quality gate: the source is below the min resolution — ask before burning
      // 20 min on it. On confirm we resend with force_low_quality.
      if (resData.needs_confirmation) {
        setStatus('idle');
        setQualityGate({ info: resData.quality_check, data });
        return;
      }

      setJobId(resData.job_id);
      setPartialJob(resData.partial || null);
      setFirstVideoJob(!!resData.first_video);
      // The server clipped past the balance on its own (no wall): the first
      // video whole, or the first N minutes of a later one.
      if (resData.first_video) track('FirstVideoGrant');
      else if (resData.partial && data.maxMinutes == null) {
        track('AutoPartial', { props: { processed: resData.partial.processed_minutes, total: resData.partial.total_minutes } });
      }
      if (data.type === 'thumbnail_session') {
        setProcessingMedia({ type: 'server', payload: `/api/source/${resData.job_id}` });
      }
      // Minutes are reserved at job start, not at complete.
      refreshMe();

    } catch (e) {
      if (e instanceof QuotaError) {
        setStatus('idle');
        refreshMe();
        // Trial users hit the trial minute cap → prompt them to activate the plan
        // now (unlocks full minutes). Active users → offer a top-up.
        if (me?.status === 'trialing') {
          setShowTrialUpgrade(true);
        } else {
          // The wall can offer the first N minutes of this same submission on
          // the minutes they have: same data, plus max_minutes.
          const partial = e.partialMinutes || 0;
          setTopUpInfo({
            required: e.minutesRequired,
            remaining: e.minutesRemaining,
            partialMinutes: partial,
            onPartial: partial
              ? () => {
                  track('PartialClipChosen', { props: { required: e.minutesRequired, partial } });
                  setShowTopUp(false);
                  handleProcess({ ...data, maxMinutes: partial }, forceLowQuality);
                }
              : null,
          });
          setShowTopUp(true);
        }
        return;
      }
      const reason = readableError(e.message);
      setJobError(reason);
      setStatus('error');
      setLogs(l => [...l, `Error starting job: ${reason}`]);
    }
  };

  // Resume the job the visitor started before signing in. Runs on the render
  // that first sees isSignedIn true — after a magic link or a Google round trip,
  // i.e. a fresh document — and replays the request through handleProcess, so
  // the entitlement gate still decides whether it actually runs: an unentitled
  // account lands on #/pricing with the request still parked, and pays for it
  // later. `resumedStamp` keeps one parked request from being replayed twice in
  // the same document (the pricing redirect would otherwise loop on it).
  const handleProcessRef = useRef(null);
  const resumedStampRef = useRef(0);
  useEffect(() => {
    handleProcessRef.current = handleProcess;
  });
  useEffect(() => {
    if (!billingEnabled || !isSignedIn) return;
    const pending = peekPendingJob();
    if (!pending || pending.stamp === resumedStampRef.current) return;
    resumedStampRef.current = pending.stamp;
    track('JobResumedAfterSignin', { props: { type: pending.data?.type || 'unknown' } });
    handleProcessRef.current(pending.data);
  }, [billingEnabled, isSignedIn]);

  const handleReset = () => {
    setJobGone(false);
    // Flush any pending edit-state sync before dropping the project: the clips
    // themselves are already archived to R2 as they were edited.
    flushClipState();
    setStatus('idle');
    setJobId(null);
    setResults(null);
    setLogs([]);
    setJobProgress(null);
    setLogTimes([]);
    setProcessingMedia(null);
    setProjectState(null);
    setNoSource(false);
    setPartialJob(null);
    setFirstVideoJob(false);
    setQueueInfo(null);
    setJobError('');
    localStorage.removeItem(SESSION_KEY);
  };
  useEffect(() => {
    handleResetRef.current = handleReset;
  });

  // --- UI Components ---

  // One nav definition drives all three surfaces: the desktop rail, the mobile
  // drawer, and the bottom tab bar. `short` is the tab-bar label — the full one
  // wraps to two lines in a 5-up bar on a 360px phone.
  const navItems = [
    { id: 'dashboard', ord: '01', icon: LayoutDashboard, label: 'Clip Generator', short: 'clips', primary: true },
    // Cloud only: it runs on the managed pipeline and the Upload-Post connection.
    ...(billingEnabled ? [{ id: 'autopilot', ord: '02', icon: Rocket, label: 'Autopilot', short: 'autopilot', isNew: true }] : []),
    ...(billingEnabled && isSignedIn ? [{ id: 'history', ord: '07', icon: History, label: 'History', short: 'history' }] : []),
    { id: 'settings', ord: '08', icon: Settings, label: 'Settings', short: 'settings' },
  ];
  const activeNav = navItems.find((n) => n.id === activeTab);

  // Escape closes the mobile drawer. The shell itself is overflow-hidden, so
  // there is no body scroll to lock behind it.
  useEffect(() => {
    if (!navOpen) return;
    const onKey = (e) => { if (e.key === 'Escape') setNavOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [navOpen]);

  const goToTab = (id) => {
    if (tutorialLock && id !== 'dashboard') return;
    setActiveTab(id);
    setNavOpen(false);
  };
  const tabLocked = (id) => tutorialLock && id !== 'dashboard';

  // Desktop rail: icon-only from md, labelled from lg. Below md it is gone
  // entirely — an unlabelled 80px rail ate a fifth of a phone screen.
  const Sidebar = () => (
    <div className="hidden md:flex w-20 lg:w-64 glass-rail flex-col h-full shrink-0">
      <button type="button" onClick={() => goToTab('dashboard')} className="p-6 flex items-center gap-3 text-left" title="clip generator">
        <div className="w-8 h-8 bg-paper3 rounded-input flex items-center justify-center shrink-0 overflow-hidden border border-rule">
          <img src="/logo-autoshortscut.png" alt="Logo" className="w-full h-full object-cover" />
        </div>
        <span className="font-display lowercase text-lg text-ink hidden lg:block">autoshortscut</span>
      </button>

      <div className="px-3 lg:px-4 pb-3 shrink-0">
        <button
          type="button"
          onClick={() => { handleReset(); goToTab('dashboard'); }}
          title="New project"
          className="btn-primary w-full h-10 px-0 lg:px-3 rounded-input text-sm"
        >
          <Plus size={16} />
          <span className="hidden lg:inline">New project</span>
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar hidden lg:block">
        <RecentProjects
          activeJobId={jobId}
          onOpen={openProject}
          onDeleted={(id) => { if (id === jobId) handleReset(); }}
        />
      </div>
      <div className="flex-1 lg:hidden" />

      <div className="p-3 lg:p-4 border-t border-rule space-y-3">
        <StatusDock onOpen={openProject} />
        <button
          type="button"
          onClick={() => goToTab('settings')}
          title="Settings"
          className={`w-full flex items-center justify-center lg:justify-start gap-2.5 px-2 py-2 rounded-input text-sm transition-colors ${activeTab === 'settings' ? 'bg-paper3 text-ink' : 'text-muted hover:text-ink2 hover:bg-paper3/50'}`}
        >
          <Settings size={16} className="shrink-0" />
          <span className="hidden lg:inline">Settings</span>
        </button>
      </div>
    </div>
  );

  // Mobile drawer: the complete nav, reachable from the header's menu button.
  const MobileNavDrawer = () => (
    <div
      className="md:hidden fixed inset-0 z-[90] flex"
      role="dialog"
      aria-modal="true"
      aria-label="Navigation"
    >
      <div
        className="absolute inset-0 bg-black/55 backdrop-blur-md animate-fade"
        onClick={() => setNavOpen(false)}
        aria-hidden="true"
      />
      <div className="relative w-[17rem] max-w-[82vw] h-full glass-pop rounded-none border-y-0 border-l-0 border-r border-rule flex flex-col animate-slide-in-left">
        <div className="flex items-center justify-between px-5 h-14 border-b border-rule shrink-0">
          <button type="button" className="flex items-center gap-2.5" onClick={() => { setNavOpen(false); goToTab('dashboard'); }}>
            <div className="w-7 h-7 bg-paper3 rounded-input overflow-hidden border border-rule shrink-0">
              <img src="/logo-autoshortscut.png" alt="" className="w-full h-full object-cover" />
            </div>
            <span className="font-display lowercase text-lg text-ink">autoshortscut</span>
          </button>
          <button
            onClick={() => setNavOpen(false)}
            aria-label="close navigation"
            className="p-2 -mr-2 text-muted hover:text-ink transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto custom-scrollbar px-3 py-3 space-y-1">
          {navItems.map((item) => {
            const NavIcon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => goToTab(item.id)}
                disabled={tabLocked(item.id)}
                aria-current={isActive ? 'page' : undefined}
                title={tabLocked(item.id) ? 'Finish your first clips to unlock' : undefined}
                className={`relative w-full flex items-center gap-3 px-3 py-3 rounded-input transition-colors ${isActive ? 'bg-paper3 text-ink' : 'text-muted active:bg-paper3/60'} ${tabLocked(item.id) ? 'opacity-40 cursor-not-allowed' : ''}`}
              >
                {isActive && (
                  <span className="absolute left-0 top-2 bottom-2 w-0.5 bg-brass rounded-full" aria-hidden="true" />
                )}
                <NavIcon size={18} className={`shrink-0 ${isActive ? 'text-brass' : ''}`} />
                <span className="text-[0.95rem] lowercase flex-1 text-left truncate">{item.label}</span>
                {tabLocked(item.id)
                  ? <Lock size={12} className="shrink-0" />
                  : item.byok ? <span className="readout shrink-0">BYOK</span>
                    : item.isNew ? <span className="badge-brass shrink-0">new</span> : null}
              </button>
            );
          })}
        </nav>

        <div className="px-3 py-3 border-t border-rule safe-bottom shrink-0">
          <StatusDock onOpen={(id) => { setNavOpen(false); openProject(id); }} />
        </div>
      </div>
    </div>
  );

  // Bottom tab bar: the four everyday destinations plus "more" for the rest.
  // It is a flex sibling of the scrolling pane rather than `fixed`, so nothing
  // ever hides behind it and no pane needs compensating padding.
  const MobileTabBar = () => {
    const tabs = navItems.filter((n) => n.primary);
    const moreActive = !tabs.some((t) => t.id === activeTab);
    return (
      <nav className="md:hidden shrink-0 border-t border-rule glass-bar safe-bottom">
        <div className="flex items-stretch">
          {tabs.map((item) => {
            const NavIcon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                data-tutorial={item.id === 'dashboard' ? 'nav-clips' : undefined}
                onClick={() => goToTab(item.id)}
                disabled={tabLocked(item.id)}
                aria-current={isActive ? 'page' : undefined}
                title={tabLocked(item.id) ? 'Finish your first clips to unlock' : undefined}
                className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-1 py-2 min-h-[56px] transition-colors ${isActive ? 'text-ink' : 'text-muted active:text-ink2'} ${tabLocked(item.id) ? 'opacity-40 cursor-not-allowed' : ''}`}
              >
                <NavIcon size={19} className={isActive ? 'text-brass' : ''} />
                <span className="text-[10.5px] lowercase leading-none truncate max-w-full px-0.5">{item.short}</span>
              </button>
            );
          })}
          <button
            onClick={() => setNavOpen(true)}
            aria-label="more sections"
            aria-expanded={navOpen}
            className={`flex-1 min-w-0 flex flex-col items-center justify-center gap-1 py-2 min-h-[56px] transition-colors ${moreActive ? 'text-ink' : 'text-muted active:text-ink2'}`}
          >
            <Menu size={19} className={moreActive ? 'text-brass' : ''} />
            <span className="text-[10.5px] lowercase leading-none">more</span>
          </button>
        </div>
      </nav>
    );
  };

  return (
    /* h-dvh where supported: on mobile Safari/Chrome `100vh` is the tallest the
       viewport ever gets, so a h-screen shell hides its own bottom bar behind
       the browser chrome until the user scrolls. */
    <div className="flex h-screen supports-[height:100dvh]:h-[100dvh] app-bg overflow-hidden">
      {Sidebar()}
      {navOpen && MobileNavDrawer()}

      <main className="flex-1 min-w-0 flex flex-col h-full overflow-hidden relative">
        {/* Top Header */}
        <header className="h-14 glass-bar flex items-center justify-between gap-2 px-3 sm:px-6 shrink-0 z-10">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            {/* Mobile: the drawer handle, and the section name the icon rail
                used to carry. Without it a phone has no "where am I". */}
            <button
              onClick={() => setNavOpen(true)}
              aria-label="open navigation"
              className="md:hidden -ml-1 p-2 rounded-input text-muted active:bg-paper3 transition-colors shrink-0"
            >
              <Menu size={20} />
            </button>
            <span data-tutorial="nav-clips" className="md:hidden font-display lowercase text-base text-ink truncate">
              {activeNav?.label || 'autoshortscut'}
            </span>
            {status !== 'idle' && (
              <button
                onClick={handleReset}
                className="md:hidden btn-quiet px-3 py-1.5 text-xs shrink-0"
                aria-label="New Project"
              >
                <Plus size={14} />
                <span className="hidden sm:inline">New Project</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-4 shrink-0">
            {engineStarting && <span className="rounded-full border border-brass/30 bg-brass/10 px-2.5 py-1 text-[11px] text-brass">starting engine…</span>}
            {userProfiles.length > 0 && (
              <UserProfileSelector
                profiles={userProfiles}
                selectedUserId={uploadUserId}
                onSelect={setUploadUserId}
                onConnect={isManaged ? handleConnectSocials : undefined}
              />
            )}

            {/* Cloud: minutes meter + account/sign-in. For free users the meter
                opens the upgrade modal — otherwise the only path to a plan is
                failing against the quota wall. */}
            {billingEnabled && isManaged && (
              <UsageMeter onClick={() => {
                if (plan === 'free') openUpsell({ source: 'meter' });
                else { window.location.hash = '#/account'; }
              }} />
            )}
            {billingEnabled && isSignedIn && !isManaged && (
              <button onClick={() => setShowPlanChoice(true)}
                className="btn-primary px-4 py-2 text-xs">
                Choose a plan
              </button>
            )}
            {billingEnabled && !isSignedIn && (
              <button onClick={() => setShowLogin(true)}
                className="btn-ghost px-4 py-2 text-xs">
                Sign in
              </button>
            )}
            {billingEnabled && isSignedIn && <ProfileMenu onUpgrade={isManaged ? openUpsell : null} />}

            {/* Hidden below sm: the standing banner underneath already says the
                same thing, and two warnings in a 360px header is just noise. */}
            {keysMissing && (
              <button
                onClick={() => (billingEnabled && !isSignedIn ? setShowLogin(true) : goToTab('settings'))}
                className="badge-warn hover:brightness-125 transition-all hidden sm:inline-flex"
                title="Configure API keys or choose a plan"
              >
                <AlertTriangle size={12} />
                <span className="hidden md:inline">
                  no AI model set up
                </span>
                <span className="md:hidden">no AI model</span>
              </button>
            )}
          </div>
        </header>

        {/* Persistent Missing Keys Banner — visible on every screen */}
        {keysMissing && activeTab !== 'settings' && (
          <div className="mx-3 sm:mx-6 mt-3 px-3.5 sm:px-4 py-3 card flex flex-wrap items-center justify-between gap-2.5 sm:gap-4 shrink-0 animate-fade">
            <div className="flex items-start sm:items-center gap-2.5 sm:gap-3 text-sm text-ink2 min-w-0 flex-1">
              <KeyRound size={16} className="shrink-0 text-warn mt-0.5 sm:mt-0" />
              <div className="min-w-0">
                <span className="font-medium text-ink">No AI model set up.</span>{' '}
                <span className="text-muted">
                  Add a key and a model under Settings → AI models; it picks the moments and writes the titles.
                </span>
              </div>
            </div>
            <button
              onClick={() => goToTab('settings')}
              className="btn-quiet btn-sm shrink-0 w-full sm:w-auto"
            >
              go to settings
            </button>
          </div>
        )}

        {/* Session Recovery Banner */}
        {sessionRecovered && (
          <div className="mx-3 sm:mx-6 mt-2 px-3.5 sm:px-4 py-3 card flex items-start justify-between gap-3 animate-fade shrink-0">
            <div className="flex items-start sm:items-center gap-2 text-sm text-ink2 flex-wrap min-w-0">
              <RotateCcw size={16} className="text-brass shrink-0 mt-0.5 sm:mt-0" />
              <span className="font-medium">Session recovered</span>
              <span className="text-muted text-xs">Your previous work has been restored.</span>
            </div>
            <button
              onClick={() => setSessionRecovered(false)}
              aria-label="dismiss"
              className="text-muted hover:text-ink transition-colors shrink-0 -m-1 p-1"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* The restored job is no longer on the server (purged or not yours). */}
        {jobGone && (
          <div role="status" className="mx-3 sm:mx-6 mt-2 px-3.5 sm:px-4 py-3 bg-paper2 border border-rule rounded-card flex items-start justify-between gap-3 animate-fade shrink-0">
            <div className="flex items-start sm:items-center gap-2 text-sm text-ink2 flex-wrap min-w-0">
              <History size={16} className="text-brass shrink-0 mt-0.5 sm:mt-0" />
              <span className="font-medium">That project is no longer open</span>
              <span className="text-muted text-xs">
                {billingEnabled && isSignedIn
                  ? 'If it finished, its clips are saved in History.'
                  : 'The server has already cleared it. Start a new project to keep going.'}
              </span>
            </div>
            <button
              onClick={() => setJobGone(false)}
              aria-label="dismiss"
              className="text-muted hover:text-ink transition-colors shrink-0 -m-1 p-1"
            >
              <X size={16} />
            </button>
          </div>
        )}

        {/* Included tools (Clip Generator, YouTube Studio): non-blocking trial prompt. */}
        {gateThisTab && <TrialGate toolName={TOOL_NAMES[activeTab] || 'this'} />}

        {/* Advanced tools (AI Shorts, AI Agent): BYOK fal.ai + ElevenLabs notice. */}
        {advancedThisTab && <AdvancedBanner needsPlan={needsPlan} onKeys={() => goToTab('settings')} />}

        {/* Main Workspace */}
        <div className="flex-1 overflow-hidden relative">

          {/* View: Settings */}
          {activeTab === 'settings' && <SettingsPage />}

          {/* View: SaaS Shorts */}
          {activeTab === 'saasshorts' && (
            <SaaShortsTab geminiApiKey={apiKey} elevenLabsKey={elevenLabsKey} falKey={falKey} uploadPostKey={uploadPostKey} uploadUserId={uploadUserId} managed={isManaged} />
          )}

          {/* View: AI Agent */}
          {activeTab === 'ai-agent' && (
            <div className="h-full overflow-y-auto custom-scrollbar p-4 sm:p-6 md:p-10 animate-fade">
              <div className="max-w-4xl mx-auto space-y-8">

                {/* Header */}
                <div className="space-y-3">
                  <p className="eyebrow flex items-center gap-2">
                    <Bot size={12} /> 03 · AI AGENT · AUTONOMOUS SKILL
                  </p>
                  <h1 className="font-display lowercase text-3xl md:text-4xl text-ink">
                    Your Personal Clipping Team
                  </h1>
                  <p className="text-muted text-base md:text-lg leading-relaxed max-w-2xl">
                    Drop your videos in a folder and a team of AI clippers picks the viral moments, edits them, and queues them for your approval — like having a 24/7 short-form editing crew on autopilot.
                  </p>
                </div>

                {/* Mobile-format warning */}
                <div className="px-4 py-3 card flex items-start gap-3">
                  <Smartphone size={18} className="text-warn shrink-0 mt-0.5" />
                  <div className="text-sm text-ink2">
                    <p className="font-medium text-ink mb-1">Upload videos already in vertical (9:16) mobile format.</p>
                    <p className="text-muted leading-relaxed">
                      The agent does not reframe horizontal footage. Make sure every source video is shot or pre-cropped to mobile/portrait format before dropping it into the input folder.
                    </p>
                  </div>
                </div>

                {/* Workflow */}
                <div className="grid md:grid-cols-3 gap-4">
                  <div className="card p-5 space-y-2">
                    <div className="w-10 h-10 rounded-input bg-paper3 flex items-center justify-center">
                      <Upload size={18} className="text-brass" />
                    </div>
                    <h3 className="font-medium text-ink lowercase">1. Drop your videos</h3>
                    <p className="text-xs text-muted leading-relaxed">
                      Put your long-form vertical footage in the watched folder. The skill picks one video per run.
                    </p>
                  </div>

                  <div className="card p-5 space-y-2">
                    <div className="w-10 h-10 rounded-input bg-paper3 flex items-center justify-center">
                      <Users size={18} className="text-brass" />
                    </div>
                    <h3 className="font-medium text-ink lowercase">2. AI clippers work</h3>
                    <p className="text-xs text-muted leading-relaxed">
                      Whisper transcribes, Gemini 3 Flash spots viral beats, FFmpeg cuts each clip and adds a hook overlay.
                    </p>
                  </div>

                  <div className="card p-5 space-y-2">
                    <div className="w-10 h-10 rounded-input bg-paper3 flex items-center justify-center">
                      <CheckCircle2 size={18} className="text-brass" />
                    </div>
                    <h3 className="font-medium text-ink lowercase">3. You validate, it ships</h3>
                    <p className="text-xs text-muted leading-relaxed">
                      Approve the candidates you like and the skill auto-publishes them to TikTok, Reels and YouTube Shorts via Upload-Post.
                    </p>
                  </div>
                </div>

                {/* Repo CTA */}
                <div className="card p-6 md:p-8 space-y-5">
                  <div className="flex items-start justify-between gap-4 flex-wrap">
                    <div>
                      <h2 className="font-display lowercase text-xl text-ink mb-1">skill-autoshorts</h2>
                      <p className="text-sm text-muted">
                        The Claude Code skill that powers this workflow. Install it once and trigger it whenever you want a fresh batch of clips.
                      </p>
                    </div>
                    <a
                      href="https://github.com/mutonby/skill-autoshorts"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-primary py-2 px-4 text-sm shrink-0"
                    >
                      View on GitHub <ExternalLink size={14} />
                    </a>
                  </div>

                  <div className="bg-black/25 border border-rule rounded-card p-4 font-mono text-xs text-ink2 flex items-center justify-between gap-3">
                    <span className="truncate">git clone https://github.com/mutonby/skill-autoshorts</span>
                    <button
                      onClick={() => navigator.clipboard.writeText('git clone https://github.com/mutonby/skill-autoshorts')}
                      className="text-muted hover:text-ink transition-colors shrink-0"
                      title="Copy"
                    >
                      <Copy size={14} />
                    </button>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-3 text-sm">
                    <div className="flex items-start gap-2 text-ink2">
                      <Check size={16} className="text-brass shrink-0 mt-0.5" />
                      <span>Daily batch — picks one long video per run</span>
                    </div>
                    <div className="flex items-start gap-2 text-ink2">
                      <Check size={16} className="text-brass shrink-0 mt-0.5" />
                      <span>Whisper transcription with word-level timing</span>
                    </div>
                    <div className="flex items-start gap-2 text-ink2">
                      <Check size={16} className="text-brass shrink-0 mt-0.5" />
                      <span>Gemini 3 Flash multimodal moment detection</span>
                    </div>
                    <div className="flex items-start gap-2 text-ink2">
                      <Check size={16} className="text-brass shrink-0 mt-0.5" />
                      <span>Auto-publish to TikTok, Reels & YouTube Shorts</span>
                    </div>
                  </div>
                </div>

              </div>
            </div>
          )}

          {/* View: UGC Gallery */}
          {activeTab === 'ugc-gallery' && (
            <div className="h-full overflow-y-auto custom-scrollbar animate-fade">
              <div className="max-w-6xl mx-auto p-4 sm:p-6 md:p-8">
                <UGCGallery />
              </div>
            </div>
          )}

          {/* View: Autopilot */}
          {activeTab === 'autopilot' && (
            <div className="h-full overflow-y-auto custom-scrollbar animate-fade">
              <div className="max-w-6xl mx-auto p-4 sm:p-6 md:p-8">
                {isSignedIn ? (
                  <AutopilotTab
                    onOpenProject={restoreProject}
                    onUpgrade={() => (isManaged ? openUpsell({ source: 'autopilot' }) : setShowPlanChoice(true))}
                    justConnected={autopilotConnected}
                  />
                ) : (
                  <div className="max-w-2xl mx-auto card p-8 text-center">
                    <Rocket size={28} className="mx-auto mb-4 text-brass" />
                    <h1 className="font-display lowercase text-2xl text-ink mb-2">your channel, clipped on its own</h1>
                    <p className="text-muted text-sm mb-6">
                      Connect your YouTube channel and every new video turns into shorts automatically.
                      Sign in to set it up.
                    </p>
                    <button onClick={() => setShowLogin(true)} className="btn-primary">sign in</button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* View: History */}
          {activeTab === 'history' && (
            <div className="h-full overflow-y-auto custom-scrollbar animate-fade">
              <div className="max-w-6xl mx-auto p-4 sm:p-6 md:p-8">
                <HistoryTab onReopenProject={restoreProject} />
              </div>
            </div>
          )}

          {activeTab === 'thumbnails' && (
            <ThumbnailStudio
              geminiApiKey={apiKey}
              uploadPostKey={uploadPostKey}
              uploadUserId={uploadUserId}
              managed={isManaged}
              onCreateClips={(sessionId) => {
                setActiveTab('dashboard');
                // The Studio source is the user's own upload, published to their
                // own channel; the handover carries that same attestation.
                handleProcess({ type: 'thumbnail_session', payload: sessionId, acknowledged: true });
              }}
            />
          )}

          {/* View: Gallery */}
          {/* {activeTab === 'gallery' && (
            <Gallery />
          )} */}

          {/* View: Dashboard (Idle) */}
          {activeTab === 'dashboard' && status === 'idle' && (
            <div className="h-full overflow-y-auto custom-scrollbar animate-fade">
              <div className="min-h-full flex flex-col items-center justify-center px-4 py-5 sm:p-6">
              {/* On a phone the hero used to fill the fold on its own and push
                  the uploader — the whole point of the screen — below it. The
                  eyebrow, the display size and the gaps all shrink first. */}
              <div className="max-w-xl w-full text-center space-y-5 sm:space-y-8">
                <div className="space-y-2.5 sm:space-y-4">
                  <p className="eyebrow hidden sm:block">01 · CLIP GENERATOR</p>
                  <h1 className="font-display lowercase text-3xl sm:text-4xl md:text-5xl text-ink">
                    Create Viral Shorts
                  </h1>
                  <p className="text-muted text-[15px] sm:text-lg leading-snug sm:leading-normal max-w-sm sm:max-w-none mx-auto">
                    Drop your long-form video below to instantly generate viral clips with AI.
                  </p>
                  {/* The same pipeline is an MCP server: point people at the
                      one place that explains how to drive it from an agent. */}
                  {!tutorialLock && (
                  <p className="text-xs text-muted">
                    Or let an agent do it:{' '}
                    <a
                      href={billingEnabled ? '#/account' : '#app'}
                      onClick={(e) => { if (!billingEnabled) { e.preventDefault(); goToTab('settings'); } }}
                      className="text-ink2 underline underline-offset-2 hover:text-brass transition-colors"
                    >
                      connect Claude, ChatGPT or n8n →
                    </a>
                  </p>
                  )}
                </div>

                <MediaInput onProcess={handleProcess} isProcessing={status === 'processing'} />

                <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-8 text-muted text-xs sm:text-sm">
                  <span className="flex items-center gap-2"><Youtube size={16} /> YouTube</span>
                  <span className="flex items-center gap-2"><Instagram size={16} /> Instagram</span>
                  <span className="flex items-center gap-2"><TikTokIcon size={16} /> TikTok</span>
                </div>
              </div>
              </div>
            </div>
          )}

          {/* View: Processing / Results (Split View) */}
          {activeTab === 'dashboard' && (status === 'processing' || status === 'complete' || status === 'error') && (
            <div className="h-full flex flex-col md:flex-row gap-3 md:gap-4 p-3 md:p-4 overflow-y-auto md:overflow-y-hidden custom-scrollbar animate-fade">

              {/* Left Panel: progress and logs. Not mounted at all for a finished
                  project unless asked for: its source preview is a second
                  <video> decoding the whole source. */}
              {(status !== 'complete' || showProjectLogs) && (
              <div className={`${status === 'complete' ? (showProjectLogs ? 'w-full md:w-[30%] lg:w-[25%]' : 'hidden') : 'w-full md:w-[55%] lg:w-[60%]'} md:h-full flex flex-col shrink-0 md:shrink card p-3.5 sm:p-6 md:overflow-y-auto custom-scrollbar`}>
                <div className="mb-4 sm:mb-6 flex items-center justify-between gap-2">
                  <h2 className="text-sm font-medium text-ink lowercase flex items-center gap-2">
                    <Activity className={`text-brass ${status === 'processing' ? 'animate-pulse' : ''}`} size={18} />
                    Live Analysis
                  </h2>
                  <span className={status === 'processing' ? 'badge-brass' :
                    status === 'complete' ? 'badge-ok' :
                      'badge-danger'
                    }>
                    {status.toUpperCase()}
                  </span>
                </div>

                {/* Trimmed run: say it while it renders, not only once the
                    clips land, so the shorter result is no surprise. */}
                {status === 'processing' && partialJob && plan === 'free' && isManaged && (
                  <button
                    onClick={() => openUpsell({ source: 'partial_processing', partialJob })}
                    className="mb-4 w-full text-left rounded-card border border-brass/40 bg-brass/5 px-4 py-3 text-sm hover:border-brass transition-colors"
                  >
                    <span className="text-ink">Clipping the first {partialJob.processed_minutes} of {partialJob.total_minutes} minutes with your free minutes.</span>{' '}
                    <span className="text-brass font-medium">Clip the whole video →</span>
                  </button>
                )}

                {/* Waiting in line: say where and for how long, and that paid
                    plans go first (they do: plan priority in the job queue). */}
                {status === 'processing' && queueInfo && (
                  <div className="mb-4 rounded-card border border-brass/40 bg-brass/5 px-4 py-3 text-sm">
                    <p className="text-ink">
                      {queueInfo.ahead === 0
                        ? 'You are next in line. Starting in a moment…'
                        : <>You are <b>#{queueInfo.position}</b> in line · about <b>{Math.max(1, Math.round(queueInfo.eta_seconds / 60))} min</b></>}
                    </p>
                    {billingEnabled && !['starter', 'creator', 'pro'].includes(plan) && queueInfo.ahead > 0 && (
                      <button
                        onClick={() => { track('QueueUpsellClick', { props: { position: String(queueInfo.position) } }); if (isManaged) openUpsell({ source: 'queue' }); else setShowPlanChoice(true); }}
                        className="mt-2 text-xs lowercase text-brass hover:underline"
                      >
                        paid plans skip the line →
                      </button>
                    )}
                  </div>
                )}

                {/* Real per-stage progress while the job runs. */}
                {status === 'processing' && (
                  <JobProgress
                    progress={jobProgress}
                    running={status === 'processing'}
                    isUpload={processingMedia?.type === 'file' || processingMedia?.type === 'server'}
                  />
                )}

                {/* Source preview once the clips exist: hovering a clip plays
                    that moment of the source here. */}
                {processingMedia && status !== 'processing' && (
                  <ProcessingAnimation
                    media={processingMedia}
                    isComplete={status === 'complete'}
                    syncedTime={syncedTime}
                    isSyncedPlaying={isSyncedPlaying}
                    syncTrigger={syncTrigger}
                  />
                )}

                {/* Phones only. The scan box drops its invented telemetry at
                    this size and the log terminal below starts collapsed, so
                    without this the screen would say nothing about what the job
                    is actually doing. The log tail is the real answer. */}
                {status === 'processing' && (
                  <div className="sm:hidden mb-3 flex items-start gap-2 text-xs text-ink2 min-w-0">
                    <Loader2 size={14} className="animate-spin text-brass shrink-0 mt-px" />
                    <span className="min-w-0 leading-snug break-words">
                      {logs.length ? logs[logs.length - 1] : 'starting up…'}
                    </span>
                  </div>
                )}


                {/* Logs Terminal */}
                <div className={`bg-black/25 rounded-card border border-rule overflow-hidden flex flex-col transition-all duration-200 ${status === 'complete' ? `min-h-0 opacity-50 hover:opacity-100 ${logsVisible ? 'h-32' : 'h-auto'}` : `flex-1 ${logsVisible ? 'min-h-[160px] sm:min-h-[200px]' : 'min-h-0 flex-none'}`}`}>
                  <button
                    type="button"
                    onClick={() => setLogsVisible(!logsVisible)}
                    aria-expanded={logsVisible}
                    className="w-full px-3.5 sm:px-4 py-2.5 border-b border-rule flex items-center justify-between gap-2 bg-paper3/50 shrink-0 text-left"
                  >
                    <span className="readout flex items-center gap-2">
                      <Terminal size={12} /> System Logs
                    </span>
                    <span className="flex items-center gap-2 text-muted">
                      {logsVisible && (
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(e) => { e.stopPropagation(); setRawLogs((r) => !r); }}
                          onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setRawLogs((r) => !r); } }}
                          className={`readout px-2 py-0.5 rounded-full border ${rawLogs ? 'border-brass text-brass' : 'border-rule'}`}
                          title="show every line the pipeline printed"
                        >
                          raw
                        </span>
                      )}
                      {!logsVisible && logs.length > 0 && (
                        <span className="readout normal-case">{logs.length}</span>
                      )}
                      <ChevronDown size={16} className={logsVisible ? '' : 'rotate-180'} />
                    </span>
                  </button>
                  {logsVisible && (
                    <div className="flex-1 p-3.5 sm:p-4 overflow-y-auto font-mono text-[11px] sm:text-xs space-y-1.5 custom-scrollbar text-muted break-words">
                      {logs.map((log, i) => (
                        <div key={i} className={`flex gap-2 ${log.toLowerCase().includes('error') ? 'text-danger' : 'text-muted'}`}>
                          <span className="text-muted opacity-50 shrink-0 hidden sm:inline tabular-nums">
                            {logTimes[i] ? new Date(logTimes[i] * 1000).toLocaleTimeString() : ''}
                          </span>
                          <span className="min-w-0 break-words">{log}</span>
                        </div>
                      ))}
                      {status === 'processing' && (
                        <div className="animate-pulse text-brass">_</div>
                      )}
                    </div>
                  )}
                </div>
              </div>
              )}

              {/* Right Panel: Results Grid */}
              <div className={`${status === 'complete' ? 'w-full flex-1 min-w-0' : 'w-full md:w-[45%] lg:w-[40%]'} md:h-full flex flex-col shrink-0 md:shrink card overflow-hidden`}>
                <div className="shrink-0 flex flex-wrap items-center gap-3 px-4 sm:px-6 py-4 border-b border-rule">
                  <div className="min-w-0 flex-1 basis-[320px]">
                    <h2 className="text-lg font-semibold tracking-tight text-ink truncate" title={projectTitle || ''}>
                      {projectTitle || (status === 'processing' ? 'Processing…' : 'Clips')}
                    </h2>
                    <p className="text-xs text-muted mt-0.5 truncate">
                      {[
                        results?.clips?.length ? `${results.clips.length} clips` : null,
                        results?.cost_analysis ? `${results.cost_analysis.model || 'AI'} · $${Number(results.cost_analysis.total_cost || 0).toFixed(3)}` : null,
                        status === 'processing' ? 'clips appear as they finish' : null,
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  {results?.clips?.length > 0 && status === 'complete' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" onClick={() => setShowProjectLogs((v) => !v)}
                        className={`btn-ghost btn-sm ${showProjectLogs ? 'border-brass text-ink' : ''}`}>
                        <Terminal size={13} /> logs
                      </button>
                      <button type="button" onClick={copyAllMeta} className="btn-ghost btn-sm"
                        title="Copy #, name and description of every clip (rejected ones left out)">
                        {copiedAll ? <><Check size={13} className="text-ok" />copied</> : <><Copy size={13} />copy all</>}
                      </button>
                      <button onClick={handleDownloadAll} disabled={downloadingAll} className="btn-ghost btn-sm" title="download all clips as a ZIP">
                        {downloadingAll ? <><Loader2 size={13} className="animate-spin" />zipping…</> : <><Download size={13} />download all</>}
                      </button>
                      {results.clips.length > 1 && (
                        <button onClick={() => setShowScheduleWeek(true)} className="btn-primary btn-sm">
                          <Calendar size={13} /> schedule week
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {status === 'complete' && results?.clips?.length > 0 && (
                  <div className="px-4 sm:px-6 pt-3 space-y-2 empty:hidden">
                    {/* Partial job: the clips on screen come from the first N
                        minutes only. Say so, and sell the rest of the video. */}
                    {partialJob && (
                      <button
                        onClick={() => openUpsell({ source: 'partial_banner', partialJob })}
                        className="w-full text-left px-3 py-2.5 rounded-input bg-paper3 border border-brass/40 hover:border-brass text-sm transition-colors"
                      >
                        <span className="text-ink">These clips come from the first {partialJob.processed_minutes} of {partialJob.total_minutes} minutes.</span>{' '}
                        <span className="text-brass font-medium">Clip the whole video →</span>
                      </button>
                    )}
                    {/* Peak-moment upsell: they just SAW their clips — sell while
                        they're proud of the result, before asking for stars. */}
                    {firstVideoJob && !partialJob && (
                      <button
                        onClick={() => openUpsell({ source: 'first_video_banner' })}
                        className="w-full text-left px-3 py-2.5 rounded-input bg-paper3 border border-brass/40 hover:border-brass text-sm transition-colors"
                      >
                        <span className="text-ink">Your first video is on us: we clipped all of it.</span>{' '}
                        <span className="text-muted">That used this month's free minutes.</span>{' '}
                        <span className="text-brass font-medium">Keep clipping →</span>
                      </button>
                    )}
                    {plan === 'free' && !partialJob && !firstVideoJob && (
                      <button
                        onClick={() => openUpsell({ source: 'results_banner' })}
                        className="w-full text-left px-3 py-2.5 rounded-input bg-paper3 border border-brass/40 hover:border-brass text-sm transition-colors"
                      >
                        <span className="text-ink">Like these clips?</span>{' '}
                        <span className="text-muted">Upgrade and these exact clips lose the watermark on the spot, and stay for good.</span>{' '}
                        <span className="text-brass font-medium">Remove the watermark →</span>
                      </button>
                    )}
                    {/* Distribution nudge at the same peak: clips on screen,
                        publishing them is one connect away. Hidden once any
                        network is linked or the user dismisses it. */}
                    {showSocialNudge && (
                      <div className="w-full flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 px-3 py-2.5 rounded-input bg-paper3 border border-rule text-sm">
                        <div className="flex items-start gap-3 flex-1 min-w-0">
                          <div className="min-w-0 leading-relaxed">
                            <span className="text-ink">Publish these clips straight from here.</span>{' '}
                            <span className="text-muted">Connect your YouTube, TikTok or Instagram once — after that every clip is one click from posted.</span>
                          </div>
                          {/* On a phone the dismiss X rides the copy, so the CTA
                              below can run the full width of the card. */}
                          <button
                            onClick={() => {
                              track('SocialNudgeDismissed');
                              setSocialNudgeDismissed(true);
                              try { localStorage.setItem('os_social_nudge_dismissed', '1'); } catch (_) { /* ignore */ }
                            }}
                            aria-label="dismiss"
                            className="sm:hidden shrink-0 -m-1 p-1 text-muted hover:text-ink"
                          >
                            <X size={16} />
                          </button>
                        </div>
                        <button
                          onClick={() => { track('SocialNudgeConnect'); handleConnectSocials(); }}
                          className="btn-quiet shrink-0 text-xs py-1.5 px-3 lowercase w-full sm:w-auto"
                        >
                          connect socials →
                        </button>
                        <button
                          onClick={() => {
                            track('SocialNudgeDismissed');
                            setSocialNudgeDismissed(true);
                            try { localStorage.setItem('os_social_nudge_dismissed', '1'); } catch (_) { /* ignore */ }
                          }}
                          aria-label="dismiss"
                          className="hidden sm:block shrink-0 p-1 text-muted hover:text-ink"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    )}
                    {/* Self-host only: cloud archives clips to the video library,
                        here they really are gone once the retention sweep runs. */}
                    {!billingEnabled && jobRetentionSeconds > 0 && (
                      <div className="px-3 py-2.5 rounded-input bg-paper3 border border-paper3 text-sm">
                        <span className="text-ink">Clips are kept for {formatRetention(jobRetentionSeconds)}, then deleted.</span>{' '}
                        <span className="text-muted">Download what you want to keep, or raise JOB_RETENTION_SECONDS in your env.</span>
                      </div>
                    )}
                  </div>
                )}

                {status === 'complete' && results?.clips?.length > 0 && (
                  <div className="shrink-0 flex flex-wrap items-center gap-1.5 px-4 sm:px-6 py-3 border-b border-rule">
                    {[['all', 'all'], ['todo', 'to edit'], ['done', 'done'], ['scheduled', 'scheduled'], ['published', 'published'], ['rejected', 'rejected']].map(([key, label]) => (
                      (key === 'all' || clipCounts[key] > 0) && (
                        <button key={key} type="button" onClick={() => setClipFilter(key)}
                          className={`px-2.5 py-1 rounded-full text-xs transition-colors ${clipFilter === key ? 'bg-brass text-black' : 'bg-paper3 text-muted hover:text-ink2'}`}>
                          {label} <span className={`readout ${clipFilter === key ? '!text-black/70' : 'opacity-70'}`}>{clipCounts[key]}</span>
                        </button>
                      )
                    ))}
                    {issueCount > 0 && (
                      <button type="button" onClick={() => setClipFilter('issues')}
                        title="clips whose pre-publish checklist has warnings or blockers"
                        className={`px-2.5 py-1 rounded-full text-xs transition-colors ${clipFilter === 'issues' ? 'bg-warn text-black' : 'bg-paper3 text-warn hover:brightness-125'}`}>
                        needs fixes <span className="readout opacity-80">{issueCount}</span>
                      </button>
                    )}
                    <select value={clipSort} onChange={(e) => setClipSort(e.target.value)}
                      className="ml-auto bg-paper3 text-xs text-ink2 rounded-full px-2.5 py-1 border border-rule">
                      <option value="score">by score</option>
                      <option value="order">by video order</option>
                    </select>
                    <button type="button" title="select everything listed"
                      onClick={() => setSelectedIdx((prev) => (prev.size === visibleClips.length && visibleClips.length > 0
                        ? new Set() : new Set(visibleClips.map(({ index }) => index))))}
                      className="px-2.5 py-1 rounded-full text-xs bg-paper3 text-muted hover:text-ink2">
                      {selectedIdx.size > 0 && selectedIdx.size === visibleClips.length ? 'select none' : 'select all'}
                    </button>
                  </div>
                )}
                {selectedIdx.size > 0 && (
                  <div className="shrink-0 flex flex-wrap items-center gap-2 mx-4 sm:mx-6 mt-3 px-3 py-2 rounded-input bg-paper3 border border-brass/40 text-xs">
                    <span className="text-ink2 mr-auto">{selectedIdx.size} selected</span>
                    <button type="button" disabled={bulkBusy} onClick={() => bulkMeta({ done: true })} className="btn-ghost btn-sm">
                      <Check size={12} /> mark done
                    </button>
                    {clipFilter === 'rejected' ? (
                      <button type="button" disabled={bulkBusy} onClick={() => bulkMeta({ rejected: false })} className="btn-ghost btn-sm">
                        <RotateCcw size={12} /> restore
                      </button>
                    ) : (
                      <button type="button" disabled={bulkBusy} onClick={() => bulkMeta({ rejected: true })} className="btn-ghost btn-sm">
                        <X size={12} /> reject
                      </button>
                    )}
                    <button type="button" disabled={bulkBusy}
                      onClick={() => setScheduleSubset(rankedClips
                        .filter(({ index }) => selectedIdx.has(index))
                        .sort((a, b) => a.index - b.index)
                        .map(({ clip, index }) => ({ ...clip, _index: index })))}
                      className="btn-primary btn-sm">
                      <Calendar size={12} /> schedule selected
                    </button>
                    <button type="button" onClick={() => setSelectedIdx(new Set())} className="btn-icon" aria-label="clear selection" title="clear selection">
                      <X size={14} />
                    </button>
                    {bulkBusy && <Loader2 size={14} className="animate-spin text-brass" />}
                  </div>
                )}

                <div className="flex-1 min-h-0 flex flex-col md:flex-row">
                  {results && results.clips && results.clips.length > 0 ? (<>
                    {/* The list: light rows only. */}
                    <div className="md:flex-1 min-w-0 overflow-y-auto custom-scrollbar p-2 sm:p-3 space-y-0.5 max-h-[45vh] md:max-h-none">
                      {visibleClips.length === 0 && (
                        <p className="text-sm text-muted py-8 text-center">No clips here.</p>
                      )}
                      {visibleClips.map(({ clip, index: i }) => (
                        <ClipRow
                          key={`${jobId}-${i}`}
                          clip={clip}
                          index={i}
                          status={clipStatus(clip)}
                          active={i === activeIdx}
                          selected={selectedIdx.has(i)}
                          checks={clipChecks[i] || null}
                          onOpen={setActiveClip}
                          onToggleSelect={status === 'complete' ? toggleSelect : null}
                        />
                      ))}
                    </div>
                    {/* The one clip with a player. */}
                    {activeIdx !== null && results.clips[activeIdx] && (
                      <div className="md:w-[440px] lg:w-[480px] shrink-0 border-t md:border-t-0 md:border-l border-rule overflow-y-auto custom-scrollbar p-3 sm:p-4">
                        <ResultCard
                          key={`${jobId}-${activeIdx}-${results.clips[activeIdx].video_url || ''}`}
                          clip={results.clips[activeIdx]}
                          index={activeIdx}
                          stacked
                          selected={selectedIdx.has(activeIdx)}
                          // A clip that is already rendered opens in the tabbed
                          // workspace even while the rest of the job runs; the
                          // standalone editors were the only way in until the end.
                          onOpenFocus={status === 'complete' || results.clips[activeIdx].video_url ? (idx) => openWorkspace(idx) : null}
                          onOpenTab={status === 'complete' || results.clips[activeIdx].video_url ? openWorkspace : null}
                          jobId={jobId}
                          onClipPatch={patchClip}
                          checks={clipChecks[activeIdx] || null}
                          onChecks={onChecks}
                          onEditClip={(index) => setEditingClip(index)}
                          onReframeClip={(index) => setReframingClip(index)}
                          onSchedule={scheduleOne}
                          onUpgrade={isManaged ? openUpsell : null}
                          initialState={projectState?.clips?.find((c) => c.index === activeIdx) || null}
                          onStateChange={handleClipStateChange}
                          durable={durableClips[activeIdx]}
                          uploadPostKey={uploadPostKey}
                          uploadUserId={uploadUserId}
                          geminiApiKey={apiKey}
                          elevenLabsKey={elevenLabsKey}
                          isManaged={isManaged}
                          connectedPlatforms={(userProfiles.find((p) => p.username === uploadUserId) || userProfiles[0])?.connected ?? null}
                          onConnectSocials={isManaged ? handleConnectSocials : null}
                          onPlay={(time) => handleClipPlay(time)}
                          onPause={handleClipPause}
                          onBulkSubtitle={handleBulkSubtitles}
                          clipCount={results.clips.length}
                          bulkProgress={bulkSub}
                          onBulkHook={handleBulkHooks}
                          bulkHookProgress={bulkHook}
                        />
                        {status === 'complete' && (
                          <button type="button" onClick={() => openWorkspace(activeIdx)}
                            className="btn-ghost btn-sm w-full mt-3">
                            open in workspace
                          </button>
                        )}
                      </div>
                    )}
                  </>) : (
                    status === 'processing' ? (
                      <div className="flex-1 min-h-[140px] flex flex-col items-center justify-center text-muted space-y-3 text-center px-4">
                        <Loader2 size={28} className="animate-spin text-brass" />
                        <p className="text-sm">Waiting for clips…</p>
                        <p className="text-xs text-muted/80 max-w-[26ch] leading-snug">
                          They appear here one by one as each finishes rendering.
                        </p>
                      </div>
                    ) : status === 'error' ? (
                      <div className="flex-1 min-h-[120px] flex flex-col items-center justify-center text-danger space-y-2">
                        <p>Generation failed.</p>
                      </div>
                    ) : null
                  )}
                </div>
              </div>

            </div>
          )}

        </div>

        {/* Phone navigation. A flex sibling of the scrolling pane, not a fixed
            overlay, so content is never trapped behind it. */}
        <MobileTabBar />

      </main>

      {/* Missing API Key Modal */}
      <Modal
        isOpen={showKeyModal}
        onClose={() => setShowKeyModal(false)}
        eyebrow="SETUP"
        title="No AI model set up"
        footer={
          <div className="flex gap-3">
            <button
              onClick={() => setShowKeyModal(false)}
              className="btn-ghost btn-sm flex-1"
            >
              cancel
            </button>
            <button
              onClick={() => { setShowKeyModal(false); goToTab('settings'); }}
              className="btn-primary btn-sm flex-1"
            >
              go to settings
            </button>
          </div>
        }
      >
        <p className="text-sm text-muted">
          Clipping needs one AI model to pick the moments and write titles: Claude, Gemini, Groq, OpenAI,
          OpenRouter or any OpenAI-compatible server. Add its key and model under Settings → AI models.
        </p>
      </Modal>

      <ScheduleWeekModal
        isOpen={showScheduleWeek}
        onClose={() => setShowScheduleWeek(false)}
        clips={results?.clips || []}
        jobId={jobId}
        uploadPostKey={uploadPostKey}
        uploadUserId={uploadUserId}
        isManaged={isManaged}
        onScheduled={refreshResults}
        checks={clipChecks}
      />
      <ScheduleWeekModal
        isOpen={!!scheduleSubset}
        onClose={() => { setScheduleSubset(null); setSelectedIdx(new Set()); }}
        clips={scheduleSubset || []}
        jobId={jobId}
        onScheduled={refreshResults}
        checks={clipChecks}
      />

      {/* Clip workspace: one clip, one tab bar. Clip shows the preview and
          details; Trim and Framing fill the area below the tabs; Subtitles
          and Hook bring their own live preview; Check sits beside the clip.
          Every editor that used to be a popup lives here as a tab. */}
      {focusIdx !== null && results?.clips?.[focusIdx] && (() => {
        const pos = visibleClips.findIndex(({ index }) => index === focusIdx);
        const clip = results.clips[focusIdx];
        const chk = clipChecks[focusIdx];
        const tabs = [
          ['clip', 'clip', '1', false, false],
          ['trim', 'trim', '2', !!clip.recipe, false],
          ['frame', 'framing', '3', !!(clip.recipe?.framing || (clip.crop_overrides && Object.keys(clip.crop_overrides).length)), false],
          ['subs', 'subtitles', '4', !!(clip.caption_style || clip.caption_words), false],
          ['hook', 'hook', '5', !!clip.auto_hook?.text, false],
          ['audio', 'audio', '6', !!clip.audio_fx?.chain?.length, false],
          ['check', 'check', '7', !!chk && !chk.fail && !chk.warn, !!(chk?.fail || chk?.warn)],
        ];
        const backToClip = () => setWsTab('clip');
        return (
          <WorkspaceProvider key={`${jobId}:${focusIdx}`} jobId={jobId} clipIndex={focusIdx} onDirtyChange={setWorkspaceDirty}>
          <ClipDraftProvider jobId={jobId} clipIndex={focusIdx} savedHook={clip.auto_hook || null} version={clip.video_url || ''} resetKey={draftReset}>
          <div className="fixed inset-0 z-40 app-bg flex flex-col animate-fade">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 sm:px-4 py-2.5 glass-bar shrink-0">
              <button type="button" onClick={() => requestWorkspaceAction(() => setFocusIdx(null))} className="btn-ghost btn-sm" title="back to the clip list (Esc)">
                <X size={14} /> close
              </button>
              <span className="readout text-xs text-muted hidden sm:inline">
                clip #{focusIdx + 1}{pos >= 0 ? ` · ${pos + 1} of ${visibleClips.length}` : ''} · {clipStatus(clip).replace('todo', 'to edit')}
              </span>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => requestWorkspaceAction(() => stepFocus(-1))} disabled={pos <= 0} className="btn-ghost btn-sm" title="previous clip (←)">
                  <ChevronLeft size={14} /> prev clip
                </button>
                <button type="button" onClick={() => requestWorkspaceAction(() => stepFocus(1))} disabled={pos < 0 || pos >= visibleClips.length - 1} className="btn-ghost btn-sm" title="next clip (→)">
                  next clip <ChevronRight size={14} />
                </button>
              </div>
              <nav role="tablist" aria-label="clip editing" className="relative flex items-center gap-1 overflow-x-auto order-last sm:order-none w-full sm:w-auto sm:mx-auto">
                <RenderProgressBar jobId={jobId} clipIndex={focusIdx} />
                {tabs.map(([id, label, key, isDone, warn]) => {
                  const on = wsTab === id;
                  return (
                    <button key={id} type="button" role="tab" aria-selected={on} onClick={() => requestWorkspaceAction(() => setWsTab(id))}
                      className={`flex items-center gap-2 h-9 px-3 rounded-input text-sm shrink-0 transition-colors ${on ? 'bg-paper3 text-ink' : 'text-muted hover:text-ink2 hover:bg-paper3/50'}`}>
                      {key && (
                        <span className={`w-5 h-5 rounded-md flex items-center justify-center font-mono text-[11px] ${isDone ? 'bg-ok/15 text-ok' : warn ? 'bg-warn/15 text-warn' : 'bg-paper3 text-muted'}`}>
                          {isDone ? '✓' : warn ? '!' : key}
                        </span>
                      )}
                      {label}
                    </button>
                  );
                })}
              </nav>
              <div className="flex gap-1.5 ml-auto sm:ml-0">
                <button type="button" className="btn-quiet btn-sm" onClick={() => setShowWorkspaceKeys(true)}>? shortcuts</button>
                {(() => {
                  // The editing steps in order; "next step" walks them.
                  const flow = ['trim', 'frame', 'subs', 'hook', 'audio', 'check'];
                  const i = flow.indexOf(wsTab);
                  const nextId = i < 0 ? flow[0] : flow[i + 1];
                  const nextTab = tabs.find(([id]) => id === nextId);
                  return i === flow.length - 1 ? (
                    <button type="button" onClick={() => requestWorkspaceAction(() => { void (async () => { await toggleClipDone(focusIdx, true); stepFocus(1); setWsTab('trim'); })(); })} disabled={pos < 0 || pos >= visibleClips.length - 1} className={`${workspaceDirty ? 'btn-ghost' : 'btn-primary'} btn-sm disabled:opacity-40`} title={pos < 0 || pos >= visibleClips.length - 1 ? 'last clip' : 'mark done and move to the next clip'}>
                      done · next clip → <ChevronRight size={14} />
                    </button>
                  ) : nextTab ? (
                    <button type="button" onClick={() => requestWorkspaceAction(() => setWsTab(nextId))} className={`${workspaceDirty ? 'btn-ghost' : 'btn-primary'} btn-sm`}
                      title={`go to ${nextTab[1]} (${nextTab[2]})`}>
                      next: {nextTab[1].toLowerCase()} →
                    </button>
                  ) : null;
                })()}
                {/* Done for the whole clip, from any tab (same as O on the Clip tab). */}
                <button type="button" onClick={() => toggleClipDone(focusIdx, !clip.done)} aria-pressed={!!clip.done}
                  title={clip.done ? 'marked done: click to reopen' : 'mark this clip done'}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-input border text-xs transition-colors ${clip.done
                    ? 'border-ok bg-ok/15 text-ok' : 'border-rule2 text-ink2 hover:border-ok/60 hover:text-ok'}`}>
                  <Check size={14} /> {clip.done ? 'done' : 'mark done'}
                </button>
              </div>
            </div>
            {showWorkspaceKeys && <div role="dialog" aria-modal="true" aria-label="keyboard shortcuts" className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onClick={() => setShowWorkspaceKeys(false)}>
              <div className="card w-full max-w-sm p-4" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between mb-3"><h2 className="text-sm font-semibold lowercase">keyboard shortcuts</h2><button type="button" className="btn-quiet btn-sm" onClick={() => setShowWorkspaceKeys(false)}>close</button></div>
                <div className="space-y-2">{WORKSPACE_KEYS.map((item) => <div key={item.key} className="flex gap-3 text-xs"><kbd className="w-28 shrink-0 font-mono text-muted">{item.key}</kbd><span className="lowercase">{item.action}{item.detail ? ` · ${item.detail}` : ''}</span></div>)}</div>
              </div>
            </div>}
            {pendingWorkspaceAction && <div className="flex items-center justify-center gap-3 px-3 py-2 border-b border-rule bg-paper2 text-xs lowercase"><span>unsaved changes in {tabs.find(([id]) => id === wsTab)?.[1] || wsTab}</span><button className="btn-danger btn-sm" onClick={() => { const action = pendingWorkspaceAction; setPendingWorkspaceAction(null); setWorkspaceDirty(false); setDraftReset((n) => n + 1); try { localStorage.removeItem(`subtitle-draft:${jobId}:${focusIdx}`); } catch { /* storage off */ } action(); }}>discard</button><button className="btn-ghost btn-sm" onClick={() => setPendingWorkspaceAction(null)}>keep editing</button></div>}
            <div className="flex-1 min-h-0">
              <EditorShell overlay={wsTab === 'hook' ? hookOverlay : null}>
              {wsTab === 'trim' ? (
                <div className="h-full p-3 sm:p-6">
                  <div className="card h-full overflow-hidden">
                    <ClipEditor
                      key={`ws-trim-${focusIdx}`}
                      inline
                      shell
                      jobId={jobId}
                      clipIndex={focusIdx}
                      clipTitle={clip.video_title_for_youtube_short || ''}
                      onClose={backToClip}
                      onRerendered={handleClipRerendered}
                      onCreated={(data) => {
                        setResults((prev) => (prev?.clips ? { ...prev, clips: [...prev.clips, { ...data.clip, video_url: data.new_video_url }] } : prev));
                        setWsTab('clip');
                        setFocusIdx(data.clip_index);
                        refreshClipMeta(data.clip_index, { save_description: true, save_title: true });
                      }}
                    />
                  </div>
                </div>
              ) : wsTab === 'audio' ? (
                <div className="h-full p-3 sm:p-6">
                  <div className="card h-full overflow-hidden">
                    <AudioEditor
                      key={`ws-audio-${focusIdx}`}
                      shell
                      jobId={jobId}
                      clipIndex={focusIdx}
                      onApplied={(body) => {
                        handleClipRerendered(focusIdx, { new_video_url: body.video_url, start: clip.start, end: clip.end, recipe: clip.recipe });
                        patchClip(focusIdx, { audio_fx: body.audio_fx });
                      }}
                    />
                  </div>
                </div>
              ) : wsTab === 'frame' ? (
                <div className="h-full p-3 sm:p-6">
                  <ReframeEditor
                    key={`ws-frame-${focusIdx}`}
                    inline
                    shell
                    jobId={jobId}
                    clipIndex={focusIdx}
                    clipTitle={clip.video_title_for_youtube_short || ''}
                    onClose={backToClip}
                    onReframed={handleClipRerendered}
                  />
                </div>
              ) : (
                <div className="h-full overflow-y-auto p-3 sm:p-6">
                  {/* The clip view reads best capped; editor tabs use the whole width. */}
                  <div className={`${wsTab === 'subs' || wsTab === 'hook' ? '' : 'max-w-6xl'} mx-auto md:h-full`}>
                    <ResultCard
                      hideSteps
                      panel={wsTab === 'subs' || wsTab === 'hook' || wsTab === 'check' ? wsTab : null}
                      onPanelClose={backToClip}
                      onOpenTab={(_, tab) => setWsTab(tab)}
                      onSchedule={scheduleOne}
                      key={`focus-${jobId}-${focusIdx}-${clip.card_key ?? (clip.video_url || '')}`}
                      clip={clip}
                      index={focusIdx}
                      jobId={jobId}
                      focus
                      shell
                      command={focusCmd}
                      onClipPatch={patchClip}
                      checks={chk || null}
                      onChecks={onChecks}
                      onEditClip={() => setWsTab('trim')}
                      onReframeClip={() => setWsTab('frame')}
                      durable={durableClips[focusIdx]}
                      uploadPostKey={uploadPostKey}
                      uploadUserId={uploadUserId}
                      geminiApiKey={apiKey}
                      elevenLabsKey={elevenLabsKey}
                      isManaged={isManaged}
                      onPlay={(time) => handleClipPlay(time)}
                      onPause={handleClipPause}
                      onBulkSubtitle={handleBulkSubtitles}
                      clipCount={results.clips.length}
                      bulkProgress={bulkSub}
                      onBulkHook={handleBulkHooks}
                      bulkHookProgress={bulkHook}
                      onHookOverlay={setHookOverlay}
                    />
                  </div>
                </div>
              )}
              </EditorShell>
            </div>
          </div>
          </ClipDraftProvider>
          </WorkspaceProvider>
        );
      })()}

      {/* Pre-flight quality gate */}
      {qualityGate && (
        <Modal isOpen={true} onClose={() => setQualityGate(null)} size="md" eyebrow="HEADS UP" title="low source quality">
          <div className="space-y-4">
            <p className="text-sm text-ink2">
              YouTube only offers <span className="text-brass font-semibold">{qualityGate.info.max_height}p</span> for this video
              (below the {qualityGate.info.min_height}p we recommend). Processing anyway will produce lower-quality clips.
            </p>
            {qualityGate.info.cookies_invalid && (
              <p className="text-xs text-muted">
                Your YouTube cookies look expired — refreshing them (export again from an incognito window) often unlocks HD.
              </p>
            )}
            <div className="flex gap-2 justify-end pt-2">
              <button onClick={() => setQualityGate(null)} className="btn-ghost">cancel</button>
              <button
                onClick={() => { const d = qualityGate.data; setQualityGate(null); handleProcess(d, true); }}
                className="btn-primary"
              >
                process anyway
              </button>
            </div>
          </div>
        </Modal>
      )}


      {editingClip !== null && results?.clips?.[editingClip] && (
        <ClipEditor
          jobId={jobId}
          clipIndex={editingClip}
          clipTitle={results.clips[editingClip].video_title_for_youtube_short || ''}
          onClose={() => setEditingClip(null)}
          onRerendered={handleClipRerendered}
        />
      )}
      {reframingClip !== null && results?.clips?.[reframingClip] && (
        <ReframeEditor
          jobId={jobId}
          clipIndex={reframingClip}
          clipTitle={results.clips[reframingClip].video_title_for_youtube_short || ''}
          onClose={() => setReframingClip(null)}
          onReframed={handleClipRerendered}
        />
      )}
      {showLogin && <LoginModal onClose={() => setShowLogin(false)} queued={typeof peekPendingJob()?.data?.payload === 'string'} />}
      {showSurvey && <OnboardingSurvey onDone={() => setSurveyDone(true)} />}
      {tutorialPhase && !showSurvey && (
        <ClipTutorial
          phase={tutorialPhase}
          jobStatus={status}
          errorText={jobError}
          onStart={startTutorial}
          onSkip={skipTutorial}
          onDismissCelebrate={finishTutorial}
        />
      )}
      {showPlanChoice && <PlanChoiceModal onClose={() => setShowPlanChoice(false)} />}
      {showWmNotice && (
        <WatermarkModal
          source="results"
          jobId={jobId}
          previewSrc={results?.clips?.[0]?.video_url ? getApiUrl(results.clips[0].video_url) : null}
          onUpgrade={openUpsell}
          onClose={() => setShowWmNotice(false)}
        />
      )}
      {showTopUp && (
        <TopUpModal
          onClose={() => setShowTopUp(false)}
          required={topUpInfo.required}
          remaining={topUpInfo.remaining}
          partialMinutes={topUpInfo.partialMinutes}
          onPartial={topUpInfo.onPartial}
          context={topUpInfo.context || 'wall'}
          source={topUpInfo.source}
          highlight={topUpInfo.highlight}
          partialJob={topUpInfo.partialJob}
        />
      )}
      {showTrialUpgrade && (
        <TrialUpgradeModal
          plan={plan}
          onActivated={refreshMe}
          onClose={() => setShowTrialUpgrade(false)}
        />
      )}
    </div>
  );
}

export default App;
