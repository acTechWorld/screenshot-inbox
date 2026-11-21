import { useEffect, useMemo, useRef, useState } from "react";
import { createWorker } from "tesseract.js";
import {
  Archive, ArrowDownToLine, ArrowLeft, Bell, Camera, Check, CheckCheck, ChevronDown, Download,
  Clock3, FileImage, ImagePlus, Inbox, Search, ShieldCheck, Sparkles, Trash2,
  Moon, Sun, Upload, X,
} from "lucide-react";
import { getItems, removeItem, replaceItems, saveItem, TRASH_RETENTION_MS, type InboxItem } from "./storage";
import { firebaseConfigured, signInWithGoogle, signOutGoogle, syncInboxItems, watchCloudUser, type CloudUser } from "../firebase";

type View = "inbox" | "action" | "later" | "kept" | "trash";
type PendingImage = { id: string; file: File; description: string };
type Theme = "light" | "dark";
const themeStorageKey = "screenshot-inbox-theme";

function storedTheme(): Theme {
  try {
    const value = localStorage.getItem(themeStorageKey);
    if (value === "light" || value === "dark") return value;
  } catch { /* Fall back to the app's original light appearance. */ }
  return "light";
}

const views: { id: View; label: string; icon: typeof Inbox }[] = [
  { id: "inbox", label: "Inbox", icon: Inbox },
  { id: "action", label: "Ready to act", icon: CheckCheck },
  { id: "later", label: "Remind me", icon: Bell },
  { id: "kept", label: "Saved", icon: Archive },
  { id: "trash", label: "Recently deleted", icon: Trash2 },
];

function formatDate(value: number) {
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(value);
}

function localInputDate(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}

export default function ScreenshotInbox() {
  const [theme, setTheme] = useState<Theme>(storedTheme);
  const [cloudUser, setCloudUser] = useState<CloudUser | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudError, setCloudError] = useState("");
  const [items, setItems] = useState<InboxItem[]>([]);
  const [activeView, setActiveView] = useState<View>("inbox");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkTarget, setBulkTarget] = useState<InboxItem["status"]>("action");
  const [bulkReminderAt, setBulkReminderAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [ocrProgressById, setOcrProgressById] = useState<Record<string, number>>({});
  const [reminder, setReminder] = useState("");
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [descriptionDraft, setDescriptionDraft] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const backupInput = useRef<HTMLInputElement>(null);
  const selectButtonRef = useRef<HTMLButtonElement>(null);
  const captureActionsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#17191a" : "#f5f4ef");
    try { localStorage.setItem(themeStorageKey, theme); } catch { /* Theme still applies for this session. */ }
  }, [theme]);

  const refresh = async () => setItems(await getItems());
  useEffect(() => { void refresh(); }, []);
  useEffect(() => watchCloudUser((user) => {
    setCloudUser(user);
    if (!user) return;
    setCloudBusy(true);
    setCloudError("");
    void getItems()
      .then((local) => syncInboxItems(user, local, async (merged) => {
        await replaceItems(merged);
        setItems(merged);
      }))
      .catch((cause: unknown) => setCloudError(cause instanceof Error ? cause.message : "Could not sync screenshots."))
      .finally(() => setCloudBusy(false));
  }), []);
  useEffect(() => {
    const nextExpiry = items
      .filter((item) => item.status === "trash" && item.trashedAt !== undefined)
      .reduce((earliest, item) => Math.min(earliest, item.trashedAt! + TRASH_RETENTION_MS), Infinity);
    if (!Number.isFinite(nextExpiry)) return;
    const timeout = window.setTimeout(() => void refresh(), Math.max(0, Math.min(nextExpiry - Date.now(), 24 * 60 * 60 * 1000)));
    return () => window.clearTimeout(timeout);
  }, [items]);
  useEffect(() => {
    const alignCaptureActions = () => {
      const selectButton = selectButtonRef.current;
      const captureActions = captureActionsRef.current;
      if (!selectButton || !captureActions) return;
      captureActions.style.right = `${window.innerWidth - selectButton.getBoundingClientRect().right}px`;
    };
    alignCaptureActions();
    window.addEventListener("resize", alignCaptureActions);
    const observer = new ResizeObserver(alignCaptureActions);
    if (selectButtonRef.current) observer.observe(selectButtonRef.current);
    if (selectButtonRef.current?.parentElement) observer.observe(selectButtonRef.current.parentElement);
    return () => {
      window.removeEventListener("resize", alignCaptureActions);
      observer.disconnect();
    };
  }, []);

  const visibleItems = useMemo(() => items.filter((item) => {
    const inView = item.status === activeView;
    const matches = !query || `${item.name} ${item.description} ${item.text}`.toLowerCase().includes(query.toLowerCase());
    return inView && matches;
  }), [items, activeView, query]);
  const current = items.find((item) => item.id === selected);

  const stageFiles = (files: FileList | File[]) => {
    const images = Array.from(files).filter((file) => file.type.startsWith("image/"));
    if (!images.length) { setNotice("Choose image files to add."); return; }
    setPendingImages(images.map((file) => ({ id: crypto.randomUUID(), file, description: "" })));
    setActiveView("inbox");
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((currentIds) => currentIds.includes(id)
      ? currentIds.filter((currentId) => currentId !== id)
      : [...currentIds, id]);
  };

  const toggleSelectAll = () => {
    const visibleIds = visibleItems.map((item) => item.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    setSelectedIds((currentIds) => allSelected
      ? currentIds.filter((id) => !visibleIds.includes(id))
      : [...new Set([...currentIds, ...visibleIds])]);
  };

  const applyBulkState = async () => {
    if (!selectedIds.length) return;
    if (bulkTarget === "later" && (!bulkReminderAt || new Date(bulkReminderAt).getTime() < Date.now())) {
      setNotice("Choose a reminder time in the future.");
      return;
    }
    const selectedItems = items.filter((item) => selectedIds.includes(item.id));
    const reminderAt = bulkTarget === "later" ? new Date(bulkReminderAt).getTime() : undefined;
    await Promise.all(selectedItems.map((item) => saveItem({
      ...item,
      status: bulkTarget,
      reminderAt,
      trashedAt: bulkTarget === "trash" ? item.trashedAt ?? Date.now() : undefined,
    })));
    await refresh();
    setSelectedIds([]);
    setSelectionMode(false);
    setNotice(`Updated ${selectedItems.length} screenshot${selectedItems.length === 1 ? "" : "s"}.`);
    window.setTimeout(() => setNotice(""), 4500);
  };

  const permanentlyDeleteSelected = async () => {
    const selectedItems = items.filter((item) => selectedIds.includes(item.id));
    if (!selectedItems.length || !window.confirm(`Permanently delete ${selectedItems.length} screenshot${selectedItems.length === 1 ? "" : "s"}? This can’t be undone.`)) return;
    await Promise.all(selectedItems.map((item) => removeItem(item.id)));
    await refresh();
    setSelectedIds([]);
    setSelectionMode(false);
    setNotice(`Deleted ${selectedItems.length} screenshot${selectedItems.length === 1 ? "" : "s"}.`);
  };

  const clearTrash = async () => {
    const trashedItems = items.filter((item) => item.status === "trash");
    if (!trashedItems.length || !window.confirm(`Permanently delete all ${trashedItems.length} item${trashedItems.length === 1 ? "" : "s"} in Recently deleted? This can’t be undone.`)) return;
    await Promise.all(trashedItems.map((item) => removeItem(item.id)));
    await refresh();
    setSelectedIds([]);
    setSelectionMode(false);
    setNotice(`Cleared ${trashedItems.length} item${trashedItems.length === 1 ? "" : "s"} from Recently deleted.`);
    window.setTimeout(() => setNotice(""), 4500);
  };

  const savePendingImages = async () => {
    const images = pendingImages;
    if (!images.length) return;
    setBusy(true);
    const savedItems: InboxItem[] = [];
    try {
      for (const [index, pending] of images.entries()) {
        const { file } = pending;
        setProgress(`Saving image ${index + 1} of ${images.length}…`);
        const item: InboxItem = {
          id: crypto.randomUUID(), name: file.name || `Screenshot ${formatDate(Date.now())}`,
          type: file.type || "image/jpeg", image: file, addedAt: Date.now(),
          text: "", ocrStatus: "pending", description: pending.description.trim(), status: "inbox",
        };
        await saveItem(item);
        savedItems.push(item);
      }
      await refresh();
      setActiveView("inbox");
      setNotice(`${images.length} screenshot${images.length === 1 ? "" : "s"} saved. Text reading continues in the background.`);
      setPendingImages([]);
      window.setTimeout(() => setNotice(""), 4500);
      void recognizeInBackground(savedItems);
    } catch {
      setNotice("Could not add those images. Check available device storage and try again.");
    } finally {
      setBusy(false);
      setProgress("");
      if (fileInput.current) fileInput.current.value = "";
      if (cameraInput.current) cameraInput.current.value = "";
    }
  };

  const recognizeInBackground = async (queuedItems: InboxItem[]) => {
    const setStatus = async (id: string, status: InboxItem["ocrStatus"], text?: string) => {
      const latest = (await getItems()).find((item) => item.id === id);
      if (!latest) return;
      await saveItem({ ...latest, ocrStatus: status, ...(text === undefined ? {} : { text }) });
    };
    let worker: Awaited<ReturnType<typeof createWorker>>;
    let activeItemId: string | null = null;
    try {
      worker = await createWorker("eng", 1, { logger: (message) => {
        if (message.status === "recognizing text" && activeItemId) {
          const id = activeItemId;
          setOcrProgressById((current) => ({ ...current, [id]: message.progress * 100 }));
        }
      } });
    } catch {
      for (const item of queuedItems) await setStatus(item.id, "failed");
      await refresh();
      setNotice("Images are saved, but text reading is unavailable right now.");
      return;
    }

    try {
      for (const item of queuedItems) {
        activeItemId = item.id;
        setOcrProgressById((current) => ({ ...current, [item.id]: 0 }));
        try {
          const result = await worker.recognize(item.image);
          const text = result.data.confidence < 45
            ? ""
            : (result.data.blocks ?? [])
              .flatMap((block) => block.paragraphs.flatMap((paragraph) => paragraph.lines.flatMap((line) => line.words)))
              .filter((word) => word.confidence >= 65)
              .map((word) => word.text.trim())
              .filter(Boolean)
              .join(" ");
          await setStatus(item.id, "complete", text);
        } catch {
          await setStatus(item.id, "failed");
        }
        activeItemId = null;
        setOcrProgressById((current) => {
          const next = { ...current };
          delete next[item.id];
          return next;
        });
        await refresh();
      }
    } finally {
      await worker.terminate();
    }
  };

  const update = async (item: InboxItem, patch: Partial<InboxItem>) => {
    const next = { ...item, ...patch };
    if (patch.status === "trash" && item.status !== "trash") next.trashedAt = Date.now();
    else if (patch.status && patch.status !== "trash") delete next.trashedAt;
    await saveItem(next);
    await refresh();
    if (patch.status && patch.status !== "trash") setSelected(null);
  };

  const exportBackup = async () => {
    const data = await Promise.all(items.map(async ({ image, ...item }) => ({
      ...item, type: image.type || item.type, image: await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(image);
      }),
    })));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, items: data })], { type: "application/json" }));
    link.download = "remember-screenshot-backup.json";
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const importBackup = async (file?: File) => {
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text()) as { items?: (Omit<InboxItem, "image"> & { image: string })[] };
      if (!Array.isArray(backup.items)) throw new Error("Invalid backup");
      for (const item of backup.items) {
        const response = await fetch(item.image);
        await saveItem({ ...item, description: item.description ?? "", ocrStatus: item.ocrStatus ?? "complete", image: await response.blob() });
      }
      await refresh();
      setNotice(`Restored ${backup.items.length} item${backup.items.length === 1 ? "" : "s"}.`);
    } catch {
      setNotice("That backup could not be read.");
    }
    if (backupInput.current) backupInput.current.value = "";
  };

  const count = (status: View) => items.filter((item) => item.status === status).length;
  const dueCount = items.filter((item) => item.status === "later" && item.reminderAt && item.reminderAt <= Date.now()).length;

  return (
    <div className="inbox-app" onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={(event) => {
      if (event.currentTarget === event.target) setDragging(false);
    }} onDrop={(event) => { event.preventDefault(); setDragging(false); stageFiles(event.dataTransfer.files); }}>
      <aside className="inbox-sidebar">
        <a className="inbox-brand" href="./" aria-label="Remember home">
          <span className="brand-mark"><Check size={20} strokeWidth={3} /></span>
          <span><strong>remember</strong><small>SCREENSHOT INBOX</small></span>
        </a>
        <button className="add-screenshot" onClick={() => fileInput.current?.click()} disabled={busy}>
          <ImagePlus size={17} /> Add screenshots <span>＋</span>
        </button>
        <p className="nav-heading">YOUR SPACE</p>
        <nav className="inbox-nav" aria-label="Screenshot views">
          {views.map(({ id, label, icon: Icon }) => (
            <button key={id} className={activeView === id ? "nav-item active" : "nav-item"} onClick={() => { setActiveView(id); setSelected(null); setSelectionMode(false); setSelectedIds([]); }}>
              <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
              <span className="nav-count">{count(id) > 99 ? "99+" : count(id) || ""}{id === "later" && dueCount > 0 && <i />}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="privacy-note"><ShieldCheck size={16} /><span><b>Private by design</b><small>Your screenshots never leave this device.</small></span></div>
          <button className="text-button backup-button" onClick={() => void exportBackup()}><ArrowDownToLine size={15} /> Export backup</button>
          <button className="text-button backup-button" onClick={() => backupInput.current?.click()}><Upload size={15} /> Restore backup</button>
        </div>
      </aside>

      <main className="inbox-main">
        <header className="inbox-topbar">
          <div className="breadcrumbs"><span>YOUR SPACE</span><span className="crumb-divider">/</span><b>{views.find((view) => view.id === activeView)?.label.toUpperCase()}</b></div>
          <div className="topbar-actions">
            <a className="download-link" href="./remember-screenshot-inbox.apk" download><Download size={14} /><span>Android app</span></a>
            {cloudUser ? <button className="cloud-account" title={cloudError || cloudUser.email || ""} onClick={() => void signOutGoogle()}>{cloudBusy ? "SYNCING…" : "GOOGLE · SIGN OUT"}</button> : <button className="cloud-account" disabled={!firebaseConfigured} title={cloudError || (!firebaseConfigured ? "Add Firebase web configuration to enable Google sign-in" : "Sign in with Google to sync screenshots")} onClick={() => void signInWithGoogle().catch((cause: unknown) => { const message = cause instanceof Error ? cause.message : "Google sign-in failed."; setCloudError(message); setNotice(message); })}>SIGN IN WITH GOOGLE</button>}
            <button className="theme-toggle" onClick={() => setTheme((current) => current === "dark" ? "light" : "dark")} aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`} title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}>{theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}</button>
            <span className="local-pill" title={cloudError}>{cloudUser ? cloudBusy ? "SYNCING" : cloudError ? "SYNC ERROR" : "SYNCED" : "LOCAL ONLY"}</span>
          </div>
        </header>

        <section className="inbox-content">
          <div className="page-heading">
            <div><p className="eyebrow">A LITTLE LESS TO REMEMBER</p><h1>{views.find((view) => view.id === activeView)?.label}<span className="heading-period">.</span></h1>
              <p className="page-subtitle">{activeView === "inbox" ? "A home for the things you meant to come back to." : activeView === "action" ? "The things you decided to do something about." : activeView === "later" ? "A gentle nudge when the time is right." : activeView === "kept" ? "Worth keeping, without losing the thread." : "A safety net before they’re gone for good."}</p></div>
            <div className="capture-actions" ref={captureActionsRef}>
              <button className="camera-button" onClick={() => cameraInput.current?.click()} disabled={busy}><Camera size={16} /> <span>Take photo</span></button>
              <button className="primary-button heading-add" onClick={() => fileInput.current?.click()} disabled={busy}><ImagePlus size={16} /> Add screenshots</button>
            </div>
          </div>

          {activeView === "inbox" && <div className="inbox-tip"><Sparkles size={15} /><span><b>Quick capture, thoughtful later.</b> Drop screenshots here and decide what matters when you’re ready.</span><button aria-label="Dismiss tip" onClick={(event) => event.currentTarget.parentElement?.remove()}><X size={15} /></button></div>}
          {activeView === "trash" && <p className="trash-retention-note">Items are permanently deleted 30 days after they’re moved here.</p>}

          <div className="list-toolbar">
            <div className="result-count"><span>{visibleItems.length.toString().padStart(2, "0")}</span> {visibleItems.length === 1 ? "ITEM" : "ITEMS"}{query && <span className="searching-label">MATCHING SEARCH</span>}</div>
            <label className="search-box"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search screenshots…" aria-label="Search screenshot text" />{query && <button onClick={() => setQuery("")} aria-label="Clear search"><X size={14} /></button>}<kbd>⌘ K</kbd></label>
            <button className="sort-button">Recently added <ChevronDown size={14} /></button>
            {activeView === "trash" && count("trash") > 0 && <button className="clear-trash-button" onClick={() => void clearTrash()}><Trash2 size={14} /> Clear trash</button>}
            <button ref={selectButtonRef} className={selectionMode ? "select-mode-button active" : "select-mode-button"} onClick={() => { setSelectionMode((active) => !active); setSelectedIds([]); }}>{selectionMode ? "Cancel" : "Select"}</button>
          </div>

          {busy && <div className="progress-banner"><span className="spinner" />{progress || "Saving screenshots…"}</div>}
          {notice && <div className="notice-banner">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss"><X size={15} /></button></div>}

          {visibleItems.length > 0 ? <div className="screenshot-grid">
            {visibleItems.map((item, index) => <ScreenshotCard key={item.id} item={item} index={index} ocrProgress={ocrProgressById[item.id]} selected={selectedIds.includes(item.id)} selectionMode={selectionMode} onToggleSelection={() => toggleSelection(item.id)} onLongPress={() => { setSelectionMode(true); setSelectedIds([item.id]); }} onClick={() => { setSelected(item.id); setReminder(item.reminderAt ? localInputDate(new Date(item.reminderAt)) : ""); setDescriptionDraft(item.description ?? ""); }} />)}
            <button className="add-card" onClick={() => fileInput.current?.click()}><span><ImagePlus size={19} /></span><b>Add another</b><small>Drop it here or browse</small></button>
           </div> : <div className="empty-state">
            {query ? <><span className="empty-icon"><Search size={24} /></span><h2>No matches yet</h2><p>Try a different word or search phrase.</p><button className="text-button" onClick={() => setQuery("")}>Clear search</button></>
               : <><span className="empty-icon"><FileImage size={25} /></span><h2>{activeView === "inbox" ? "A little breathing room." : `Nothing in ${views.find((view) => view.id === activeView)?.label.toLowerCase()} yet.`}</h2><p>{activeView === "inbox" ? "Add a screenshot you want to remember. Its text will be searchable, right here on your device." : "When you move a screenshot here, you’ll find it waiting."}</p>{activeView === "inbox" && <button className="primary-button" onClick={() => fileInput.current?.click()}><ImagePlus size={16} /> Add your first screenshot</button>}</>}
           </div>}
          {selectionMode && <div className="bulk-toolbar">
            <div className="bulk-selection-copy"><b>{selectedIds.length} selected</b><button className="text-button" onClick={toggleSelectAll}>{visibleItems.length > 0 && visibleItems.every((item) => selectedIds.includes(item.id)) ? "Deselect all" : "Select all"}</button></div>
            <div className="bulk-controls">
              <label htmlFor="bulk-state">Move to</label>
              <select id="bulk-state" value={bulkTarget} onChange={(event) => setBulkTarget(event.target.value as InboxItem["status"])}>
                <option value="inbox">Inbox</option>
                <option value="action">Ready to act</option>
                <option value="later">Remind me</option>
                <option value="kept">Saved</option>
                <option value="trash">Recently deleted</option>
              </select>
              {bulkTarget === "later" && <input aria-label="Reminder time for selected screenshots" type="datetime-local" min={localInputDate(new Date())} value={bulkReminderAt} onChange={(event) => setBulkReminderAt(event.target.value)} />}
              <button className="primary-button bulk-apply" onClick={() => void applyBulkState()} disabled={selectedIds.length === 0}>Apply</button>
              {activeView === "trash" && <button className="decision-delete bulk-delete" onClick={() => void permanentlyDeleteSelected()} disabled={selectedIds.length === 0}><Trash2 size={14} /> Delete forever</button>}
            </div>
          </div>}
          <footer className="inbox-footer"><span>MADE FOR THE THINGS YOU MEANT TO REMEMBER</span><span><ShieldCheck size={13} /> STORED ON THIS DEVICE</span></footer>
        </section>
      </main>

      {dragging && <div className="drop-overlay"><div><Upload size={34} /><b>Drop your screenshots here</b><span>Images are stored only on this device</span></div></div>}
      <input ref={fileInput} className="visually-hidden" type="file" accept="image/*" multiple onChange={(event) => { if (event.target.files) stageFiles(event.target.files); event.target.value = ""; }} />
      <input ref={cameraInput} className="visually-hidden" type="file" accept="image/*" capture="environment" onChange={(event) => { if (event.target.files) stageFiles(event.target.files); event.target.value = ""; }} />
      <input ref={backupInput} className="visually-hidden" type="file" accept="application/json,.json" onChange={(event) => void importBackup(event.target.files?.[0])} />

      {pendingImages.length > 0 && <div className="detail-backdrop import-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setPendingImages([]); }}>
        <section className="import-panel" role="dialog" aria-modal="true" aria-label="Add screenshot descriptions">
          <header className="import-header"><div><p className="eyebrow">ONE SMALL NOTE, FOR LATER</p><h2>Add a description</h2></div><button className="icon-button" onClick={() => setPendingImages([])} disabled={busy} aria-label="Cancel"><X size={18} /></button></header>
          <p className="import-intro">Add a reminder about why you saved each image. You can search these notes later.</p>
          <div className="pending-list">{pendingImages.map((pending) => <div className="pending-item" key={pending.id}>
            <PendingPreview file={pending.file} />
            <div className="pending-fields"><b title={pending.file.name}>{pending.file.name}</b><label htmlFor={`description-${pending.id}`}>DESCRIPTION <span>OPTIONAL</span></label>
              <textarea id={`description-${pending.id}`} rows={3} placeholder="What do you want to remember about this?" value={pending.description} onChange={(event) => setPendingImages((currentFiles) => currentFiles.map((entry) => entry.id === pending.id ? { ...entry, description: event.target.value } : entry))} />
            </div>
          </div>)}</div>
          <footer className="import-footer"><button className="text-button" onClick={() => setPendingImages([])} disabled={busy}>Cancel</button><button className="primary-button" onClick={() => void savePendingImages()} disabled={busy}><ImagePlus size={15} /> {busy ? progress || "Saving…" : `Save ${pendingImages.length} screenshot${pendingImages.length === 1 ? "" : "s"}`}</button></footer>
        </section>
      </div>}

      {current && <div className="detail-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelected(null); }}>
        <section className="detail-panel" role="dialog" aria-modal="true" aria-label="Screenshot details">
          <header className="detail-header"><button className="icon-button back-button" onClick={() => setSelected(null)}><ArrowLeft size={17} /> <span>Back to {views.find((view) => view.id === activeView)?.label}</span></button><button className="icon-button" onClick={() => setSelected(null)} aria-label="Close"><X size={18} /></button></header>
          <div className="detail-image"><img src={URL.createObjectURL(current.image)} alt={current.name} /></div>
          <div className="detail-body">
            <div className="detail-meta"><span>{current.type.split("/")[1]?.toUpperCase() || "IMAGE"}</span><span>ADDED {formatDate(current.addedAt).toUpperCase()}</span></div>
            <h2>{current.name}</h2>
            <p className="detail-caption">Saved to your private inbox · on this device only</p>
            <div className="detail-divider" />
            <div className="description-editor"><label htmlFor="saved-description">YOUR DESCRIPTION</label><textarea id="saved-description" rows={3} placeholder="Add a note about why you saved this…" value={descriptionDraft} onChange={(event) => setDescriptionDraft(event.target.value)} /><button className="text-button" disabled={descriptionDraft === (current.description ?? "")} onClick={() => void update(current, { description: descriptionDraft.trim() })}>Save description</button></div>
            <h3><Search size={15} /> TEXT FOUND IN IMAGE <span>ON-DEVICE OCR</span></h3>
            {current.text ? <p className="ocr-text">{current.text}</p> : current.ocrStatus === "pending" ? <p className="ocr-empty">Reading text in the background. You can keep using the inbox.</p> : current.ocrStatus === "failed" ? <p className="ocr-empty">Text reading didn’t finish. Your screenshot and description are still saved.</p> : <p className="ocr-empty">No text found in this image.</p>}
            {current.text && <button className="text-button clear-ocr" onClick={() => void update(current, { text: "" })}>Clear extracted text</button>}
            {current.status === "inbox" && <div className="decision-block">
              <p className="eyebrow">WHAT WOULD YOU LIKE TO DO?</p>
              <button className="decision-button act" onClick={() => void update(current, { status: "action" })}><span className="decision-icon"><CheckCheck size={17} /></span><span><b>Ready to act</b><small>Move it to your action list</small></span><ArrowLeft className="decision-arrow" size={15} /></button>
              <button className="decision-button" onClick={() => { const suggested = new Date(Date.now() + 86_400_000); setReminder(localInputDate(suggested)); }}><span className="decision-icon"><Bell size={17} /></span><span><b>Remind me</b><small>{reminder ? "Choose a time below" : "Bring it back later"}</small></span></button>
              {reminder && <div className="reminder-picker"><label htmlFor="reminder-at">REMIND ME ON</label><input id="reminder-at" type="datetime-local" min={localInputDate(new Date())} value={reminder} onChange={(event) => setReminder(event.target.value)} /><button className="primary-button" onClick={() => void update(current, { status: "later", reminderAt: new Date(reminder).getTime() })} disabled={!reminder || new Date(reminder).getTime() < Date.now()}><Clock3 size={15} /> Set reminder</button></div>}
              <button className="decision-button" onClick={() => void update(current, { status: "kept" })}><span className="decision-icon"><Archive size={17} /></span><span><b>Keep for reference</b><small>Save it without a reminder</small></span></button>
              <button className="decision-delete" onClick={() => void update(current, { status: "trash" })}><Trash2 size={15} /> Move to recently deleted</button>
            </div>}
            {current.status !== "inbox" && <div className="detail-actions">{current.status === "later" && current.reminderAt && <p className="reminder-set"><Bell size={15} /> Remind me {new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(current.reminderAt)}</p>}
              <button className="primary-button" onClick={() => void update(current, { status: "inbox", reminderAt: undefined })}><Inbox size={15} /> Move back to inbox</button>{current.status === "trash" ? <button className="decision-delete" onClick={() => void removeItem(current.id).then(() => { setSelected(null); return refresh(); })}><Trash2 size={15} /> Delete permanently</button> : <button className="decision-delete" onClick={() => void update(current, { status: "trash" })}><Trash2 size={15} /> Move to recently deleted</button>}</div>}
          </div>
        </section>
      </div>}
    </div>
  );
}

function ScreenshotCard({ item, index, ocrProgress, selected, selectionMode, onToggleSelection, onLongPress, onClick }: { item: InboxItem; index: number; ocrProgress?: number; selected: boolean; selectionMode: boolean; onToggleSelection: () => void; onLongPress: () => void; onClick: () => void }) {
  const [src, setSrc] = useState("");
  const longPressTimer = useRef<number | null>(null);
  const pointerStart = useRef<{ x: number; y: number } | null>(null);
  const longPressTriggered = useRef(false);
  useEffect(() => {
    const url = URL.createObjectURL(item.image);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [item.image]);
  const cancelLongPress = () => {
    if (longPressTimer.current !== null) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  };
  return <button
    className={selected ? "screenshot-card selected" : "screenshot-card"}
    onPointerDown={(event) => {
      if (selectionMode || event.button !== 0) return;
      pointerStart.current = { x: event.clientX, y: event.clientY };
      longPressTriggered.current = false;
      cancelLongPress();
      longPressTimer.current = window.setTimeout(() => {
        longPressTriggered.current = true;
        onLongPress();
        longPressTimer.current = null;
      }, 450);
    }}
    onPointerMove={(event) => {
      if (!pointerStart.current) return;
      if (Math.abs(event.clientX - pointerStart.current.x) > 10 || Math.abs(event.clientY - pointerStart.current.y) > 10) cancelLongPress();
    }}
    onPointerUp={() => { cancelLongPress(); pointerStart.current = null; }}
    onPointerLeave={() => { cancelLongPress(); pointerStart.current = null; }}
    onPointerCancel={() => { cancelLongPress(); pointerStart.current = null; }}
    onContextMenu={(event) => event.preventDefault()}
    onClick={(event) => {
      if (longPressTriggered.current) {
        longPressTriggered.current = false;
        event.preventDefault();
        return;
      }
      if (selectionMode) onToggleSelection();
      else onClick();
    }}
    aria-label={selectionMode ? `${selected ? "Deselect" : "Select"} ${item.name}` : `Open ${item.name}`}
    aria-pressed={selectionMode ? selected : undefined}
    style={{ animationDelay: `${Math.min(index * 45, 360)}ms` }}
  >
    <span className="card-image-wrap">{src && <img src={src} alt="" loading="lazy" />}{selectionMode && <span className={selected ? "card-selection-check checked" : "card-selection-check"}>{selected && <Check size={13} strokeWidth={3} />}</span>}<span className="card-open"><ArrowLeft size={14} /></span>{item.status === "later" && item.reminderAt && <span className="card-reminder"><Bell size={12} /> {formatDate(item.reminderAt)}</span>}{item.ocrStatus === "pending" && <span className="card-ocr-progress"><span>{ocrProgress === undefined ? "Waiting for text" : `Reading text · ${Math.round(ocrProgress)}%`}</span><span className="ocr-progress-track" role="progressbar" aria-label="Reading text" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ocrProgress ?? 0)}><i style={{ width: `${ocrProgress ?? 0}%` }} /></span></span>}</span>
    <span className="card-info"><b>{item.name}</b><small>{formatDate(item.addedAt)}{item.ocrStatus !== "pending" && <span>{item.text ? `${item.text.split(/\s+/).length} words found` : item.ocrStatus === "failed" ? "Text reading failed" : "No text found"}</span>}</small></span>
    {item.description && <span className="card-description">{item.description}</span>}
    {item.text && <span className="card-ocr">{item.text.slice(0, 140)}</span>}
  </button>;
}

function PendingPreview({ file }: { file: File }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <div className="pending-preview">{src && <img src={src} alt="" />}</div>;
}
