"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { handleTabListKeyDown } from "@/lib/tab-keyboard";
import { randomUUID } from "@/lib/uuid";

type Item = { id: string; name: string; description: string; content: string; enabled: boolean; built_in: boolean };
type Library = { skills: Item[]; personas: Item[] };
const emptyLibrary: Library = { skills: [], personas: [] };

export function AgentLibrarySettings() {
  const [library, setLibrary] = useState<Library>(emptyLibrary);
  const [kind, setKind] = useState<"skills" | "personas">("skills");
  const [editing, setEditing] = useState<Item | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Item | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch("/api/agent-library", { cache: "no-store" });
        if (!response.ok) throw new Error("Could not load plugin settings.");
        const result = await response.json();
        if (active) { setLibrary(result); setLoaded(true); setError(""); }
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load settings.");
      } finally { if (active) setBusy(false); }
    })();
    return () => { active = false; };
  }, [loadAttempt]);

  function retryLoad() {
    setError("");
    setBusy(true);
    setLoadAttempt((attempt) => attempt + 1);
  }

  async function save(next: Library) {
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/agent-library", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.detail === "string" ? result.detail : "Could not save settings.");
      setLibrary(result); setEditing(null);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Could not save settings."); }
    finally { setBusy(false); }
  }

  function update(item: Item) {
    const entries = library[kind];
    const nextEntries = entries.some((e) => e.id === item.id)
      ? entries.map((e) => e.id === item.id ? item : e)
      : [...entries, item];
    void save({ ...library, [kind]: nextEntries });
  }

  function remove(item: Item) {
    void save({ ...library, [kind]: library[kind].filter((e) => e.id !== item.id) });
  }

  function openAdd() {
    setUploadedFileName(null);
    setEditing({ id: "", name: "", description: "", content: "", enabled: true, built_in: false });
  }

  function openEdit(item: Item) {
    setUploadedFileName(null);
    setEditing(item);
  }

  function handleFileUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploadedFileName(file.name);
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result as string;
      setEditing((prev) => {
        if (!prev) return prev;
        const autoName = prev.name.trim() ? prev.name : file.name.replace(/\.(md|txt)$/i, "");
        return { ...prev, content: text, name: autoName };
      });
    };
    reader.readAsText(file);
    // reset so the same file can be re-uploaded if needed
    event.target.value = "";
  }

  const isSkill = kind === "skills";
  const kindLabel = isSkill ? "skill" : "persona";
  const entries = library[kind];
  const canSave = !busy && !!editing?.name.trim() && !!editing?.content.trim();

  return (
    <section className="flex flex-col gap-6" aria-labelledby="agent-library-heading">
      <header className="[&_h3]:m-0 [&_h3]:text-[13px] [&_h3]:font-[550] [&_p]:m-[4px_0_0] flex flex-wrap justify-between [&_h2]:m-0 [&_h3]:text-foreground [&_h2]:text-foreground [&_h2]:text-[19px] [&_h2]:font-semibold [&_h2]:tracking-tight [&_p]:max-w-155 [&_p]:text-muted-foreground [&_p]:text-[13px] [&_p]:leading-[1.6] items-end gap-4.5 mb-1.5 max-[560px]:items-start max-[560px]:flex-col max-[560px]:*:data-[slot=button]:w-full">
        <div>
          <h2 id="agent-library-heading">Plugin</h2>
          <p>Choose what the agent can use, and add your own entries. Changes save automatically. Built-in entries can be disabled but not removed.</p>
        </div>
        <Button
          type="button"
          className="settings-primary [.provider-dialog_[data-slot=button]&]:border-border [.provider-dialog_[data-slot=button]&]:bg-primary [.provider-dialog_[data-slot=button]&]:text-primary-foreground [.user-settings-page_[data-slot=button]&]:border-border [.user-settings-page_[data-slot=button]&]:bg-primary [.user-settings-page_[data-slot=button]&]:text-primary-foreground [.provider-dialog_[data-slot=button]&:hover]:bg-primary [.user-settings-page_[data-slot=button]&:hover]:bg-primary"
          onClick={openAdd}
        >
          ＋ Add {kindLabel}
        </Button>
      </header>

      <div
        className="flex gap-1.5 border-b border-border [&_button]:p-[8px_12px] [&_button]:border-0 [&_button]:border-b-2 [&_button]:border-b-transparent [&_button]:bg-transparent [&_button]:cursor-pointer [&_button]:font-[inherit] [&_button]:text-[12px] [&_button]:text-muted-foreground [&_button[aria-selected=true]]:border-border [&_button[aria-selected=true]]:text-foreground"
        role="tablist"
        aria-label="Agent library type"
        onKeyDown={handleTabListKeyDown}
      >
        <button id="library-skills-tab" aria-controls="library-items-panel" tabIndex={kind === "skills" ? 0 : -1} type="button" role="tab" aria-selected={kind === "skills"} onClick={() => { setKind("skills"); setEditing(null); }}>
          Skills ({library.skills.length})
        </button>
        <button id="library-personas-tab" aria-controls="library-items-panel" tabIndex={kind === "personas" ? 0 : -1} type="button" role="tab" aria-selected={kind === "personas"} onClick={() => { setKind("personas"); setEditing(null); }}>
          Persona ({library.personas.length})
        </button>
      </div>

      <div role="tabpanel" id="library-items-panel" aria-labelledby={kind === "skills" ? "library-skills-tab" : "library-personas-tab"} tabIndex={0}>
        {error && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[12px] text-destructive" role="alert">{error}</p>
            {!loaded && <Button type="button" variant="outline" onClick={retryLoad}>Retry Plugin settings</Button>}
          </div>
        )}

        {!loaded && !error ? (
          <p className="p-[18px_0] text-[11px] text-muted-foreground" role="status" aria-label="Loading Plugin settings">Loading Plugin settings…</p>
        ) : loaded ? entries.map((item) => (
          <article
            className={`provider-row flex items-center justify-between gap-5 min-h-16.5 p-[12px_0] border-b border-border max-[760px]:items-start max-[760px]:flex-col max-[760px]:gap-2.5 min-h-19.5 border-border${!item.enabled ? " is-disabled" : ""}`}
            key={item.id}
          >
            <div className="[.provider-row.is-disabled_&]:opacity-[.55] grid min-w-0 gap-1 [&_>_span]:overflow-hidden [&_>_span]:text-ellipsis [&_>_span]:whitespace-nowrap [&_strong]:text-foreground [&_strong]:text-[13px] [&_strong]:font-semibold [&_>_span]:text-muted-foreground [&_>_span]:text-[12px] [&_small]:text-muted-foreground [&_small]:text-[11px]">
              <strong>{item.name} {item.built_in && <small>Built in</small>}</strong>
              <span>{item.description || item.id}</span>
            </div>
            <div className="flex flex-[0_0_auto] items-center gap-2 max-[760px]:w-full max-[760px]:flex-wrap">
              <label className="relative inline-flex w-8.5 h-5 items-center [&_input]:absolute [&_input]:w-full [&_input]:h-full [&_input]:m-0 [&_input]:opacity-[0] [&_input]:cursor-pointer [&_>_span]:w-8.5 [&_>_span]:h-4.5 [&_>_span]:rounded-full [&_>_span]:transition-[background_.15s] [&_>_span::after]:block [&_>_span::after]:w-3 [&_>_span::after]:h-3 [&_>_span::after]:m-0.75 [&_>_span::after]:rounded-full [&_>_span::after]:content-[''] [&_>_span::after]:transition-[transform_.15s,background_.15s] [&_input:checked+span::after]:transform-[translateX(16px)] [&_input:focus-visible+span]:outline-2 outline-ring [&_input:focus-visible+span]:outline-offset-2 [&_input:disabled]:cursor-wait [&_>_span]:bg-muted-foreground [&_>_span::after]:bg-background [&_input:checked+span]:bg-muted-foreground [&_input:checked+span::after]:bg-background [&_input:focus-visible+span]:outline-ring">
                <input type="checkbox" role="switch" checked={item.enabled} disabled={busy} onChange={() => update({ ...item, enabled: !item.enabled })} aria-label={`${item.enabled ? "Disable" : "Enable"} ${item.name}`} />
                <span aria-hidden="true" />
              </label>
              {!item.built_in && (
                <>
                  <Button type="button" variant="ghost" aria-label={`Edit ${kindLabel} ${item.name}`} className="min-h-7 p-[0_8px] text-[11px] text-muted-foreground [&:hover]:bg-accent [&:hover]:text-foreground" disabled={busy} onClick={() => openEdit(item)}>Edit</Button>
                  <Button type="button" variant="ghost" aria-label={`Delete ${kindLabel} ${item.name}`} className="danger min-h-7 p-[0_8px] text-[11px] text-muted-foreground [&:hover]:bg-accent [&:hover]:text-foreground [&.danger]:text-destructive [&.danger:hover]:text-destructive" disabled={busy} onClick={() => setDeleteTarget(item)}>Delete</Button>
                </>
              )}
            </div>
          </article>
        )) : null}
      </div>

      {/* ── Add / Edit modal ── */}
      <Dialog
        open={editing !== null}
        onOpenChange={(open) => { if (!open) { setEditing(null); setUploadedFileName(null); } }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing?.id ? `Edit ${kindLabel}` : `Add ${kindLabel}`}</DialogTitle>
          </DialogHeader>

          <form
            id="library-edit-form"
            className="flex flex-col gap-4 py-1"
            onSubmit={(e) => {
              e.preventDefault();
              if (editing) update({ ...editing, id: editing.id || `${kindLabel}-${randomUUID()}` });
            }}
          >
            <Field>
              <FieldLabel htmlFor="library-name">Name</FieldLabel>
              <Input
                id="library-name"
                required
                maxLength={80}
                placeholder={isSkill ? "e.g. product-expert" : "e.g. returning-customer"}
                value={editing?.name ?? ""}
                onChange={(e) => setEditing((prev) => prev ? { ...prev, name: e.target.value } : prev)}
              />
            </Field>

            {!isSkill && (
              <Field>
                <FieldLabel htmlFor="library-description">Description</FieldLabel>
                <Input
                  id="library-description"
                  maxLength={500}
                  value={editing?.description ?? ""}
                  onChange={(e) => setEditing((prev) => prev ? { ...prev, description: e.target.value } : prev)}
                />
              </Field>
            )}

            <Field>
              <div className="flex items-center justify-between gap-2 mb-1">
                <FieldLabel htmlFor="library-content" className="mb-0">
                  {isSkill ? "Skill instructions (Markdown)" : "Persona prompt"}
                </FieldLabel>
                {isSkill && (
                  <div className="flex items-center gap-2">
                    {uploadedFileName && (
                      <span className="text-[11px] text-muted-foreground truncate max-w-36" title={uploadedFileName}>
                        {uploadedFileName}
                      </span>
                    )}
                    <button
                      type="button"
                      className="text-[11px] text-muted-foreground border border-border rounded-md px-2.5 py-1 hover:bg-accent hover:text-foreground transition-colors cursor-pointer"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {uploadedFileName ? "Replace file" : "Upload SKILL.md"}
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".md,.txt"
                      className="sr-only"
                      onChange={handleFileUpload}
                      aria-label="Upload skill markdown file"
                      tabIndex={-1}
                    />
                  </div>
                )}
              </div>
              <textarea
                id="library-content"
                required
                maxLength={100000}
                rows={12}
                placeholder={isSkill ? "Paste your SKILL.md content here…" : "Describe the persona the agent should adopt…"}
                value={editing?.content ?? ""}
                onChange={(e) => setEditing((prev) => prev ? { ...prev, content: e.target.value } : prev)}
                className="w-full p-[9px_10px] border border-border rounded-md font-mono text-[12px] resize-y bg-background text-foreground leading-relaxed focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-0 min-h-48"
              />
            </Field>
          </form>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="[.provider-dialog_[data-slot=button]&]:border-border [.user-settings-page_[data-slot=button]&]:border-border [.user-settings-page_[data-slot=button]&]:bg-background [.user-settings-page_[data-slot=button]&]:text-muted-foreground [.user-settings-page_[data-slot=button]&:hover]:bg-accent"
              onClick={() => { setEditing(null); setUploadedFileName(null); }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="library-edit-form"
              className="settings-primary [.provider-dialog_[data-slot=button]&]:border-border [.provider-dialog_[data-slot=button]&]:bg-primary [.provider-dialog_[data-slot=button]&]:text-primary-foreground [.user-settings-page_[data-slot=button]&]:border-border [.user-settings-page_[data-slot=button]&]:bg-primary [.user-settings-page_[data-slot=button]&]:text-primary-foreground [.provider-dialog_[data-slot=button]&:hover]:bg-primary [.user-settings-page_[data-slot=button]&:hover]:bg-primary"
              disabled={!canSave}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Delete confirm ── */}
      <AlertDialog open={deleteTarget !== null} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this {kindLabel}?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes &ldquo;{deleteTarget?.name ?? ""}&rdquo; from your {kind === "skills" ? "skills" : "personas"}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => { if (deleteTarget) remove(deleteTarget); setDeleteTarget(null); }}>Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
