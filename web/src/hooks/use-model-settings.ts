"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { modelProvidersSchema, modelSettingsSchema, type ModelControl, type ModelProvider } from "@/lib/chat-shape";

type ModelOption = {
  id: string;
  name: string;
  alias?: string;
  providerId: string;
  providerName: string;
  value: string;
};

function modelOptionValue(providerId: string, modelId: string): string {
  return `${providerId}:${modelId}`;
}

function listProviderModels(providers: ModelProvider[]): ModelOption[] {
  return providers.flatMap((provider) => {
    if (!provider.enabled) return [];
    const savedModels = provider.models;
    const legacyModelIds = Object.keys(provider.model_controls);
    const availableModels = savedModels.length > 0
      ? savedModels
      : [...new Set([...legacyModelIds, provider.model_id])]
          .filter(Boolean)
          .map((id) => ({ id, name: id }));

    return availableModels.map((model) => ({
      ...model,
      providerId: provider.id,
      providerName: provider.name,
      value: modelOptionValue(provider.id, model.id),
    }));
  });
}

async function responseMessage(response: Response, fallback: string): Promise<string> {
  try {
    const payload: unknown = await response.json();
    if (
      typeof payload === "object" &&
      payload !== null &&
      "detail" in payload &&
      typeof payload.detail === "string"
    ) {
      return payload.detail;
    }
  } catch {
    // Use the caller's fallback for non-JSON responses.
  }
  return fallback;
}

export function useModelSettings() {
  const router = useRouter();
  const [models, setModels] = useState<ModelOption[]>([]);
  const [providers, setProviders] = useState<ModelProvider[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string | null>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [modelId, setModelId] = useState("");
  const [effort, setEffort] = useState("default");
  const [modelControls, setModelControls] = useState<ModelControl[]>([]);
  const [controlSelections, setControlSelections] = useState<Record<string, string>>({});
  const [apiKeyConfigured, setApiKeyConfigured] = useState(false);
  const [configured, setConfigured] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [selectionSaving, setSelectionSaving] = useState(false);
  const controlSelectionsRef = useRef(controlSelections);
  const selectionDraft = useRef({ modelId, effort, providerId: activeProviderId });
  const selectionSaveQueue = useRef<Promise<void>>(Promise.resolve());
  const selectionRevision = useRef(0);
  const controlRevisions = useRef(new Map<string, number>());
  const controlSaveQueues = useRef(new Map<string, Promise<void>>());
  const confirmedControls = useRef(controlSelections);
  const confirmedSelection = useRef({ modelId: "", effort: "default", providerId: null as string | null });
  const requestSettings = useRef({
    modelId: null as string | null,
    effort: "default",
    modelControls: {} as Record<string, string | null>,
  });

  const refresh = useCallback(async () => {
    try {
      const [response, providersResponse] = await Promise.all([
        fetch("/api/model-settings", { cache: "no-store" }),
        fetch("/api/model-providers", { cache: "no-store" }),
      ]);
      if (response.status === 401) {
        router.replace("/signin");
        return;
      }
      if (!response.ok) throw new Error("Could not load model settings.");
      const result = modelSettingsSchema.safeParse(await response.json());
      if (!result.success) throw new Error("Could not read model settings.");
      const settings = result.data;
      if (!providersResponse.ok) throw new Error("Could not load your providers.");
      const providerResult = modelProvidersSchema.safeParse(await providersResponse.json());
      if (!providerResult.success) throw new Error("Could not read your providers.");
      setProviders(providerResult.data.providers);
      setActiveProviderId(providerResult.data.active_provider_id);
      setModels(listProviderModels(providerResult.data.providers));
      setConfigured(settings.configured);
      setBaseUrl(settings.base_url);
      setModelId(settings.model_id);
      setEffort(settings.reasoning_effort);
      setModelControls(settings.model_controls);
      setControlSelections(settings.model_control_selections);
      confirmedControls.current = settings.model_control_selections;
      setApiKeyConfigured(settings.api_key_configured);
      confirmedSelection.current = {
        modelId: settings.model_id,
        effort: settings.reasoning_effort,
        providerId: providerResult.data.active_provider_id,
      };
      selectionDraft.current = confirmedSelection.current;
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load model settings.");
    } finally {
      setLoaded(true);
    }
  }, [router]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  useEffect(() => {
    controlSelectionsRef.current = controlSelections;
    selectionDraft.current = { modelId, effort, providerId: activeProviderId };
    requestSettings.current = {
      modelId: modelId || null,
      effort,
      modelControls: controlSelections,
    };
  }, [activeProviderId, controlSelections, effort, modelId]);

  const saveSelection = useCallback(
    (nextModelId: string, nextEffort: string, nextProviderId = activeProviderId) => {
      if (!nextProviderId) return;
      const revision = ++selectionRevision.current;
      setSelectionSaving(true);
      selectionDraft.current = { modelId: nextModelId, effort: nextEffort, providerId: nextProviderId };
      setModelId(nextModelId);
      setEffort(nextEffort);
      setActiveProviderId(nextProviderId);
      requestSettings.current = {
        modelId: nextModelId || null,
        effort: nextEffort,
        modelControls: controlSelectionsRef.current,
      };
      setError("");

      const save = async () => {
        const previous = confirmedSelection.current;
        let providerSwitched = false;
        try {
          if (nextProviderId !== previous.providerId) {
            const providerResponse = await fetch("/api/model-providers", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ provider_id: nextProviderId }),
            });
            if (!providerResponse.ok) {
              throw new Error(await responseMessage(providerResponse, "Could not switch model connection."));
            }
            providerSwitched = true;
          }

          const response = await fetch("/api/model-settings", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model_id: nextModelId, reasoning_effort: nextEffort }),
          });
          if (!response.ok) throw new Error(await responseMessage(response, "Could not save model selection."));
          confirmedSelection.current = { modelId: nextModelId, effort: nextEffort, providerId: nextProviderId };
          if (revision === selectionRevision.current) await refresh();
        } catch (reason) {
          if (providerSwitched && previous.providerId) {
            await fetch("/api/model-providers", {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ provider_id: previous.providerId }),
            }).catch(() => undefined);
          }
          if (revision === selectionRevision.current) {
            const failureMessage = reason instanceof Error ? reason.message : "Could not save model selection.";
            setModelId(previous.modelId);
            setEffort(previous.effort);
            setActiveProviderId(previous.providerId);
            selectionDraft.current = previous;
            requestSettings.current = {
              modelId: previous.modelId || null,
              effort: previous.effort,
              modelControls: controlSelectionsRef.current,
            };
            setError(failureMessage);
            await refresh();
            setError(failureMessage);
          }
        } finally {
          if (revision === selectionRevision.current) setSelectionSaving(false);
        }
      };

      selectionSaveQueue.current = selectionSaveQueue.current.then(save, save);
    },
    [activeProviderId, refresh],
  );

  const selectModel = useCallback(
    (value: string) => {
      const separator = value.indexOf(":");
      if (separator < 1) return;
      const providerId = value.slice(0, separator);
      const nextModelId = value.slice(separator + 1);
      if (!nextModelId) return;
      void saveSelection(nextModelId, selectionDraft.current.effort, providerId);
    },
    [saveSelection],
  );
  const selectEffort = useCallback(
    (nextEffort: string) => void saveSelection(selectionDraft.current.modelId, nextEffort, selectionDraft.current.providerId ?? activeProviderId),
    [activeProviderId, saveSelection],
  );

  const selectModelControl = useCallback(
    async (controlId: string, value: string | null) => {
      const previous = controlSelectionsRef.current;
      const next = { ...previous };
      if (value === null) delete next[controlId];
      else next[controlId] = value;
      controlSelectionsRef.current = next;
      setControlSelections(next);
      requestSettings.current = {
        modelId: modelId || null,
        effort,
        modelControls: next,
      };
      const revision = (controlRevisions.current.get(controlId) ?? 0) + 1;
      controlRevisions.current.set(controlId, revision);
      setError("");
      const save = async () => {
        try {
          const response = await fetch("/api/model-settings/controls", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model_id: modelId, control_id: controlId, value }),
          });
          if (!response.ok) throw new Error("Could not save this model control.");
          const confirmed = { ...confirmedControls.current };
          if (value === null) delete confirmed[controlId];
          else confirmed[controlId] = value;
          confirmedControls.current = confirmed;
        } catch (reason) {
          if (controlRevisions.current.get(controlId) === revision) {
            const current = { ...controlSelectionsRef.current };
            if (confirmedControls.current[controlId] === undefined) delete current[controlId];
            else current[controlId] = confirmedControls.current[controlId];
            controlSelectionsRef.current = current;
            setControlSelections(current);
            requestSettings.current = { modelId: modelId || null, effort, modelControls: current };
            setError(reason instanceof Error ? reason.message : "Could not save this model control.");
          }
        }
      };
      const previousSave = controlSaveQueues.current.get(controlId) ?? Promise.resolve();
      const queuedSave = previousSave.then(save, save);
      controlSaveQueues.current.set(controlId, queuedSave);
      await queuedSave;
    },
    [effort, modelId],
  );

  return {
    models,
    providers,
    activeProviderId,
    baseUrl,
    modelId,
    selectedModelValue: activeProviderId
      ? modelOptionValue(activeProviderId, modelId)
      : "",
    effort,
    modelControls,
    controlSelections,
    apiKeyConfigured,
    configured,
    loaded,
    error,
    selectionSaving,
    requestSettings,
    refresh,
    selectModel,
    selectEffort,
    selectModelControl,
  };
}
