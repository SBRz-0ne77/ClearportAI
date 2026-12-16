"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Anchor, Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";
import { registerSchema, type RegisterInput, type SessionUser } from "@clearport/contracts";
import { apiRequest } from "@/lib/api-client";
import { GoogleGmailAuthButton } from "@/components/auth/GoogleGmailAuthButton";
import { useSessionStore } from "@/stores/use-session-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function RegisterPage() {
  const router = useRouter();
  const setUser = useSessionStore((s) => s.setUser);
  const [formError, setFormError] = useState<string | null>(null);
  const [googleAvailable, setGoogleAvailable] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
  });

  const onSubmit = async (values: RegisterInput) => {
    setFormError(null);
    try {
      const { user } = await apiRequest<{ user: SessionUser }>("/auth/register", {
        method: "POST",
        body: JSON.stringify(values),
      });
      setUser(user);
      toast.success(`Welcome to ClearPort AI, ${user.name}!`);
      router.push("/dashboard");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Registration failed.";
      setFormError(msg);
      toast.error(msg);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 shadow-sm">
        <div className="mb-6 flex items-center gap-2 font-display text-lg font-semibold">
          <Anchor className="size-5 text-accent" /> ClearPort AI
        </div>
        <h1 className="text-2xl font-semibold">Create your trade workspace</h1>
        <p className="mt-1 text-sm text-muted-foreground">Tenant-isolated organization with RBAC controls.</p>

        <div className="mt-6">
          <GoogleGmailAuthButton mode="register" onAvailabilityChange={setGoogleAvailable} />
        </div>

        {googleAvailable && (
          <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            <span className="font-mono uppercase tracking-wider">or work email</span>
            <span className="h-px flex-1 bg-border" />
          </div>
        )}

        {formError && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {formError}
          </div>
        )}

        <form noValidate onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-4">
          <div>
            <Label htmlFor="name">Full name</Label>
            <Input
              id="name"
              autoComplete="name"
              className="mt-1"
              placeholder="Your full name"
              {...register("name")}
            />
            {errors.name && <p className="mt-1 text-xs text-destructive">{errors.name.message}</p>}
          </div>
          <div>
            <Label htmlFor="organizationName">Company / Organization</Label>
            <Input
              id="organizationName"
              autoComplete="organization"
              className="mt-1"
              placeholder="Your company name"
              {...register("organizationName")}
            />
            {errors.organizationName && (
              <p className="mt-1 text-xs text-destructive">{errors.organizationName.message}</p>
            )}
          </div>
          <div>
            <Label htmlFor="email">Work email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              className="mt-1"
              placeholder="you@company.com"
              {...register("email")}
            />
            {errors.email && <p className="mt-1 text-xs text-destructive">{errors.email.message}</p>}
          </div>
          <div>
            <Label htmlFor="password">Password</Label>
            <div className="relative mt-1">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                className="pr-10"
                placeholder="Min. 8 characters"
                {...register("password")}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                title={showPassword ? "Hide password" : "Show password"}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground transition-colors hover:text-foreground"
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
            {errors.password && <p className="mt-1 text-xs text-destructive">{errors.password.message}</p>}
          </div>
          <Button type="submit" className="w-full" disabled={isSubmitting}>
            {isSubmitting ? "Creating workspace…" : "Create workspace"}
          </Button>
        </form>

        <p className="mt-4 text-center text-xs text-muted-foreground">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-accent hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
