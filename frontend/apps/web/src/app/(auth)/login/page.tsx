"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Anchor, Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";
import { loginSchema, type LoginInput, type SessionUser } from "@clearport/contracts";
import { apiRequest } from "@/lib/api-client";
import { useSessionStore } from "@/stores/use-session-store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function LoginPage() {
  const router = useRouter();
  const setUser = useSessionStore((s) => s.setUser);
  const [formError, setFormError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const onSubmit = async (values: LoginInput) => {
    setFormError(null);
    try {
      const { user } = await apiRequest<{ user: SessionUser }>("/auth/login", {
        method: "POST",
        body: JSON.stringify(values),
      });
      setUser(user);
      toast.success(`Signed in as ${user.name}`);
      router.push("/dashboard");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Invalid email or password.";
      setFormError(message);
      toast.error(message);
    }
  };

  const handleDemoLogin = async () => {
    setFormError(null);
    try {
      const { user } = await apiRequest<{ user: SessionUser }>("/auth/demo-login", {
        method: "POST",
      });
      setUser(user);
      toast.success(`Signed in as ${user.name} (${user.organizationName})`);
      router.push("/dashboard");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Demo sign-in failed.";
      setFormError(message);
      toast.error(message);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 shadow-sm">
        <div className="mb-6 flex items-center gap-2 font-display text-lg font-semibold">
          <Anchor className="size-5 text-accent" /> ClearPort AI
        </div>
        <h1 className="text-2xl font-semibold">Sign in to your workspace</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Access your shipments, L/C audits, and port congestion forecasts.
        </p>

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
            <Label htmlFor="email">Work email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="name@company.com"
              className="mt-1"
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
                autoComplete="current-password"
                placeholder="Enter your password"
                className="pr-10"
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
            {isSubmitting ? "Signing in…" : "Sign in"}
          </Button>
        </form>

        <div className="mt-4 border-t pt-4">
          <Button type="button" variant="outline" className="w-full" onClick={() => void handleDemoLogin()}>
            One-click demo sign in (Meghna Apparels Ltd.)
          </Button>
          <p className="mt-4 text-center text-xs text-muted-foreground">
            New organization?{" "}
            <Link href="/register" className="font-medium text-accent hover:underline">
              Create workspace
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
