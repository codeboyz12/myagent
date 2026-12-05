"use client";

import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { UserSettingsPage } from "@/components/workspace/user-settings-page";
import { useModelSettings } from "@/hooks/use-model-settings";

function SettingsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const modelSettings = useModelSettings();
  const editProvider = searchParams.get("editProvider") ?? undefined;

  async function signOut() {
    await fetch("/api/auth/signout", { method: "POST" });
    router.replace("/signin");
  }

  return (
    <UserSettingsPage
      providers={modelSettings.providers}
      activeProviderId={modelSettings.activeProviderId}
      models={modelSettings.models}
      settingsLoaded={modelSettings.loaded}
      settingsError={modelSettings.error}
      onSaved={modelSettings.refresh}
      onSignOut={() => void signOut()}
      initialEditProviderId={editProvider}
    />
  );
}

export default function SettingsRoute() {
  return (
    <Suspense>
      <SettingsContent />
    </Suspense>
  );
}
