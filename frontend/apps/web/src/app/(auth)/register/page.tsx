"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Anchor } from "lucide-react";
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

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
  });

  const onSubmit = async (values: RegisterInput) => {
    try {
      const { user } = await apiRequest<{ user: SessionUser }>("/auth/register", {
        method: "POST",
        body: JSON.stringify(values),
      });
      setUser(user);
      toast.success(`Welcome to ClearPort AI, ${user.name}!`);
      router.push("/dashboard");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Registration failed.");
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
          <GoogleGmailAuthButton mode="register" />
        </div>

        <div className="my-5 flex items-center gap-3 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          <span className="font-mono uppercase tracking-wider">or work email</span>
          <span className="h-px flex-1 bg-border" />
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <Label htmlFor="name">Full name</Label>
            <Input id="name" className="mt-1" placeholder="Rahim Uddin" {...register("name")} />
            {errors.name && <p className="mt-1 text-xs text-destructive">{errors.name.message}</p>}
          </div>
          <div>
            <Label htmlFor="organizationName">Company / Organization</Label>
            <Input id="organizationName" className="mt-1" placeholder="Meghna Apparels Ltd." {...register("organizationName")} />
            {errors.organizationName && (
              <p className="mt-1 text-xs text-destructive">{errors.organizationName.message}</p>
            )}
          </div>
          <div>
            <Label htmlFor="email">Work email</Label>
            <Input id="email" type="email" className="mt-1" placeholder="you@company.com" {...register("email")} />
            {errors.email && <p className="mt-1 text-xs text-destructive">{errors.email.message}</p>}
          </div>
          <div>
            <Label htmlFor="password">Password</Label>
            <Input id="password" type="password" className="mt-1" placeholder="Min. 8 characters" {...register("password")} />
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
