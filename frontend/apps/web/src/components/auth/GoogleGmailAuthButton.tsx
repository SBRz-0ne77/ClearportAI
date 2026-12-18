"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import {
  googleGmailLoginSchema,
  type GoogleGmailLoginInput,
  type SessionUser,
} from "@clearport/contracts";
import { API_BASE_URL, apiRequest } from "@/lib/api-client";
import { useSessionStore } from "@/stores/use-session-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

function GoogleGIcon() {
  return (
    <svg className="size-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function GoogleGmailAuthButton({
  mode = "login",
  onAvailabilityChange,
}: {
  mode?: "login" | "register";
  onAvailabilityChange?: (available: boolean) => void;
}) {
  const router = useRouter();
  const setUser = useSessionStore((s) => s.setUser);
  const [providerState, setProviderState] = useState<{
    checked: boolean;
    oauthConfigured: boolean;
    devFallbackEnabled: boolean;
  }>({ checked: false, oauthConfigured: false, devFallbackEnabled: false });
  const [showGmailForm, setShowGmailForm] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest<{ googleOAuthConfigured: boolean; googleDevFallbackEnabled?: boolean }>(
      "/auth/providers",
    )
      .then((res) => {
        if (!active) return;
        const oauth = Boolean(res.googleOAuthConfigured);
        const devFallback = Boolean(res.googleDevFallbackEnabled);
        setProviderState({ checked: true, oauthConfigured: oauth, devFallbackEnabled: devFallback });
        onAvailabilityChange?.(oauth || devFallback);
      })
      .catch(() => {
        if (!active) return;
        setProviderState({ checked: true, oauthConfigured: false, devFallbackEnabled: false });
        onAvailabilityChange?.(false);
      });
    return () => {
      active = false;
    };
  }, [onAvailabilityChange]);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<GoogleGmailLoginInput>({
    resolver: zodResolver(googleGmailLoginSchema),
    defaultValues: { email: "" },
  });

  // Hide cleanly when Google OAuth is not configured and dev fallback is disabled (production)
  if (!providerState.checked || (!providerState.oauthConfigured && !providerState.devFallbackEnabled)) {
    return null;
  }

  const handlePrimaryClick = () => {
    if (providerState.oauthConfigured) {
      window.location.href = `${API_BASE_URL}/auth/google`;
      return;
    }
    setShowGmailForm((prev) => !prev);
  };

  const onGmailSubmit = async (values: GoogleGmailLoginInput) => {
    try {
      const { user } = await apiRequest<{ user: SessionUser }>("/auth/google/dev", {
        method: "POST",
        body: JSON.stringify(values),
      });
      setUser(user);
      toast.success(`Signed in with Google (${user.email})`);
      router.push("/dashboard");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Google Gmail sign-in failed.");
    }
  };

  return (
    <div className="space-y-3">
      <Button
        type="button"
        variant="outline"
        className="w-full gap-2.5 bg-background font-medium hover:border-accent hover:bg-muted/60 hover:text-foreground"
        onClick={handlePrimaryClick}
      >
        <GoogleGIcon />
        <span>{mode === "register" ? "Sign up with Google (Gmail)" : "Continue with Google (Gmail)"}</span>
      </Button>

      {showGmailForm && !providerState.oauthConfigured && providerState.devFallbackEnabled && (
        <form
          noValidate
          onSubmit={handleSubmit(onGmailSubmit)}
          className="space-y-3 rounded-lg border border-accent/40 bg-muted/40 p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="gmail-address" className="text-xs font-medium">
              Enter your Gmail address
            </Label>
            <span className="rounded bg-accent/15 px-1.5 py-0.5 font-mono text-[10px] text-accent">
              Local Dev Mode
            </span>
          </div>
          <div>
            <Input
              id="gmail-address"
              type="email"
              autoComplete="email"
              placeholder="yourname@gmail.com"
              className="h-9 bg-background text-sm"
              {...register("email")}
            />
            {errors.email && <p className="mt-1 text-xs text-destructive">{errors.email.message}</p>}
          </div>
          <Button type="submit" size="sm" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? "Connecting Gmail…" : "Continue with this Gmail"}
          </Button>
        </form>
      )}
    </div>
  );
}
