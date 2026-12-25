import crypto from "node:crypto";
import type { AuditLogDto, OrgRole, SessionUser } from "@clearport/contracts";
import { env } from "../config/env.js";
import { isDatabaseEnabled, prisma, withOrgContext } from "../lib/prisma.js";
import { DEMO_ORG_ID, store, type StoredUser } from "./store.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let cachedDemoOrgId: string | null = null;

function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function computeInitials(name: string): string {
  const initials = name
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  return initials || "CP";
}

export interface AuthSessionResult {
  rawToken: string;
  sessionUser: SessionUser;
  sessionId: string;
}

export interface OrgMemberDto {
  id: string;
  name: string;
  email: string;
  role: OrgRole;
  createdAt: string;
}

export const authRepo = {
  async resolveDemoOrgId(): Promise<string | null> {
    if (!isDatabaseEnabled()) return DEMO_ORG_ID;
    if (cachedDemoOrgId) return cachedDemoOrgId;
    const org =
      (await prisma.organization.findFirst({
        where: { name: "Meghna Apparels Ltd." },
        select: { id: true },
      })) ?? (await prisma.organization.findFirst({ orderBy: { createdAt: "asc" }, select: { id: true } }));
    if (org) cachedDemoOrgId = org.id;
    return org?.id ?? null;
  },

  async resolveSessionByRawToken(rawToken: string): Promise<SessionUser | null> {
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const session = store.getSessionByRawToken(rawToken);
      if (!session) return null;
      const user = store.usersById.get(session.userId);
      const org = store.organizations.get(session.organizationId);
      if (!user || !org) return null;
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        organizationId: org.id,
        organizationName: org.name,
        role: user.role,
        initials: computeInitials(org.name),
        csrfToken: session.csrfToken,
      };
    }

    const tokenHash = hashToken(rawToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (!session || session.expiresAt.getTime() < Date.now()) {
      if (session) {
        await prisma.session.delete({ where: { id: session.id } }).catch(() => {});
      }
      return null;
    }

    const membership = await prisma.organizationMembership.findUnique({
      where: {
        organizationId_userId: {
          organizationId: session.organizationId,
          userId: session.userId,
        },
      },
      include: { organization: true },
    });
    if (!membership || membership.status !== "active") return null;

    return {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      organizationId: membership.organization.id,
      organizationName: membership.organization.name,
      role: membership.role,
      initials: computeInitials(membership.organization.name),
      csrfToken: session.csrfToken,
    };
  },

  async findUserByEmail(email: string): Promise<{
    id: string;
    name: string;
    email: string;
    passwordHash: string;
    organizationId: string;
    organizationName: string;
    role: OrgRole;
  } | null> {
    const normalized = email.toLowerCase();
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const u = store.usersByEmail.get(normalized);
      if (!u) return null;
      const org = store.organizations.get(u.organizationId);
      if (!org) return null;
      return {
        id: u.id,
        name: u.name,
        email: u.email,
        passwordHash: u.passwordHash,
        organizationId: org.id,
        organizationName: org.name,
        role: u.role,
      };
    }

    const user = await prisma.user.findUnique({
      where: { email: normalized },
      include: {
        memberships: {
          where: { status: "active" },
          include: { organization: true },
          take: 1,
        },
      },
    });
    const membership = user?.memberships[0];
    if (!user || !membership) return null;

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      passwordHash: user.passwordHash,
      organizationId: membership.organization.id,
      organizationName: membership.organization.name,
      role: membership.role,
    };
  },

  async emailExists(email: string): Promise<boolean> {
    const normalized = email.toLowerCase();
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      return store.usersByEmail.has(normalized);
    }
    const count = await prisma.user.count({ where: { email: normalized } });
    return count > 0;
  },

  async registerOwner(params: {
    name: string;
    organizationName: string;
    email: string;
    passwordHash: string;
  }): Promise<AuthSessionResult> {
    const normalized = params.email.toLowerCase();
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const now = new Date().toISOString();
      const orgId = `org-${crypto.randomUUID().slice(0, 8)}`;
      store.organizations.set(orgId, { id: orgId, name: params.organizationName, createdAt: now });
      const user: StoredUser = {
        id: `user-${crypto.randomUUID().slice(0, 8)}`,
        name: params.name,
        email: normalized,
        passwordHash: params.passwordHash,
        organizationId: orgId,
        role: "owner",
        createdAt: now,
      };
      store.usersByEmail.set(normalized, user);
      store.usersById.set(user.id, user);
      const { rawToken, session } = store.createSession(user, env.SESSION_TTL_HOURS);
      return {
        rawToken,
        sessionId: session.id,
        sessionUser: {
          id: user.id,
          name: user.name,
          email: user.email,
          organizationId: orgId,
          organizationName: params.organizationName,
          role: "owner",
          initials: computeInitials(params.organizationName),
          csrfToken: session.csrfToken,
        },
      };
    }

    const rawToken = crypto.randomBytes(32).toString("base64url");
    const csrfToken = crypto.randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 60 * 60 * 1000);

    return prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: { name: params.organizationName },
      });
      const user = await tx.user.create({
        data: {
          name: params.name,
          email: normalized,
          passwordHash: params.passwordHash,
        },
      });
      await tx.organizationMembership.create({
        data: {
          organizationId: org.id,
          userId: user.id,
          role: "owner",
        },
      });
      const session = await tx.session.create({
        data: {
          tokenHash: hashToken(rawToken),
          csrfToken,
          userId: user.id,
          organizationId: org.id,
          expiresAt,
        },
      });

      return {
        rawToken,
        sessionId: session.id,
        sessionUser: {
          id: user.id,
          name: user.name,
          email: user.email,
          organizationId: org.id,
          organizationName: org.name,
          role: "owner",
          initials: computeInitials(org.name),
          csrfToken,
        },
      };
    });
  },

  async createSessionForUser(params: {
    userId: string;
    name: string;
    email: string;
    organizationId: string;
    organizationName: string;
    role: OrgRole;
  }): Promise<AuthSessionResult> {
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const user = store.usersById.get(params.userId)!;
      const { rawToken, session } = store.createSession(user, env.SESSION_TTL_HOURS);
      return {
        rawToken,
        sessionId: session.id,
        sessionUser: {
          id: params.userId,
          name: params.name,
          email: params.email,
          organizationId: params.organizationId,
          organizationName: params.organizationName,
          role: params.role,
          initials: computeInitials(params.organizationName),
          csrfToken: session.csrfToken,
        },
      };
    }

    const rawToken = crypto.randomBytes(32).toString("base64url");
    const csrfToken = crypto.randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 60 * 60 * 1000);

    const session = await prisma.session.create({
      data: {
        tokenHash: hashToken(rawToken),
        csrfToken,
        userId: params.userId,
        organizationId: params.organizationId,
        expiresAt,
      },
    });

    return {
      rawToken,
      sessionId: session.id,
      sessionUser: {
        id: params.userId,
        name: params.name,
        email: params.email,
        organizationId: params.organizationId,
        organizationName: params.organizationName,
        role: params.role,
        initials: computeInitials(params.organizationName),
        csrfToken,
      },
    };
  },

  async revokeSession(rawToken: string): Promise<void> {
    if (!isDatabaseEnabled()) {
      store.revokeSession(rawToken);
      return;
    }
    await prisma.session.deleteMany({ where: { tokenHash: hashToken(rawToken) } });
  },

  async findOrCreateGoogleUser(params: {
    email: string;
    displayName?: string;
    randomPasswordHash: string;
  }) {
    const existing = await this.findUserByEmail(params.email);
    if (existing) return existing;

    const normalized = params.email.toLowerCase();
    const fallbackName =
      params.displayName?.trim() ||
      normalized
        .split("@")[0]!
        .replace(/[._-]+/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());

    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const org = store.organizations.get(DEMO_ORG_ID)!;
      const user: StoredUser = {
        id: `user-${crypto.randomUUID().slice(0, 8)}`,
        name: fallbackName,
        email: normalized,
        passwordHash: params.randomPasswordHash,
        organizationId: DEMO_ORG_ID,
        role: "operator",
        createdAt: new Date().toISOString(),
      };
      store.usersByEmail.set(normalized, user);
      store.usersById.set(user.id, user);
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        passwordHash: user.passwordHash,
        organizationId: org.id,
        organizationName: org.name,
        role: user.role,
      };
    }

    const orgName = `${fallbackName} Trade`;
    const created = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({ data: { name: orgName } });
      const user = await tx.user.create({
        data: {
          name: fallbackName,
          email: normalized,
          passwordHash: params.randomPasswordHash,
        },
      });
      await tx.organizationMembership.create({
        data: { organizationId: org.id, userId: user.id, role: "owner" },
      });
      return { org, user };
    });

    return {
      id: created.user.id,
      name: created.user.name,
      email: created.user.email,
      passwordHash: created.user.passwordHash,
      organizationId: created.org.id,
      organizationName: created.org.name,
      role: "owner" as OrgRole,
    };
  },

  async getOrganizationWithMembers(orgId: string): Promise<{
    organization: { id: string; name: string; createdAt: string };
    members: OrgMemberDto[];
  } | null> {
    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const org = store.organizations.get(orgId);
      if (!org) return null;
      const members = Array.from(store.usersById.values())
        .filter((u) => u.organizationId === orgId)
        .map((u) => ({
          id: u.id,
          name: u.name,
          email: u.email,
          role: u.role,
          createdAt: u.createdAt,
        }));
      return { organization: org, members };
    }

    if (!UUID_RE.test(orgId)) return null;
    const org = await prisma.organization.findUnique({
      where: { id: orgId },
      include: {
        memberships: {
          include: { user: true },
          orderBy: { createdAt: "asc" },
        },
      },
    });
    if (!org) return null;

    return {
      organization: {
        id: org.id,
        name: org.name,
        createdAt: org.createdAt.toISOString(),
      },
      members: org.memberships.map((m) => ({
        id: m.user.id,
        name: m.user.name,
        email: m.user.email,
        role: m.role,
        createdAt: m.createdAt.toISOString(),
      })),
    };
  },

  async inviteMember(params: {
    organizationId: string;
    email: string;
    role: OrgRole;
    tempPasswordHash: string;
  }): Promise<OrgMemberDto> {
    const normalized = params.email.toLowerCase();
    const displayName = normalized.split("@")[0] ?? "Invited Member";

    if (!isDatabaseEnabled()) {
      await store.ensureSeeded();
      const member: StoredUser = {
        id: `user-${crypto.randomUUID().slice(0, 8)}`,
        name: displayName,
        email: normalized,
        passwordHash: params.tempPasswordHash,
        organizationId: params.organizationId,
        role: params.role,
        createdAt: new Date().toISOString(),
      };
      store.usersByEmail.set(normalized, member);
      store.usersById.set(member.id, member);
      return {
        id: member.id,
        name: member.name,
        email: member.email,
        role: member.role,
        createdAt: member.createdAt,
      };
    }

    return prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          name: displayName,
          email: normalized,
          passwordHash: params.tempPasswordHash,
        },
      });
      const membership = await tx.organizationMembership.create({
        data: {
          organizationId: params.organizationId,
          userId: user.id,
          role: params.role,
        },
      });
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: membership.role,
        createdAt: membership.createdAt.toISOString(),
      };
    });
  },

  async recordAuditLog(entry: {
    organizationId: string;
    actorEmail: string;
    action: string;
    resource: string;
    requestId: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    if (!isDatabaseEnabled()) {
      store.recordAuditLog(entry);
      return;
    }

    await withOrgContext(entry.organizationId, async (tx) => {
      await tx.auditLog.create({
        data: {
          organizationId: entry.organizationId,
          actorEmail: entry.actorEmail,
          action: entry.action,
          resource: entry.resource,
          requestId: entry.requestId,
          metadata: (entry.metadata ?? {}) as object,
        },
      });
    });
  },

  async listAuditLogs(organizationId: string, limit = 100): Promise<AuditLogDto[]> {
    if (!isDatabaseEnabled()) {
      return store.auditLogs.filter((l) => l.organizationId === organizationId).slice(0, limit);
    }

    return withOrgContext(organizationId, async (tx) => {
      const rows = await tx.auditLog.findMany({
        where: { organizationId },
        orderBy: { createdAt: "desc" },
        take: limit,
      });
      return rows.map((r) => ({
        id: r.id,
        organizationId: r.organizationId,
        actorEmail: r.actorEmail,
        action: r.action,
        resource: r.resource,
        requestId: r.requestId,
        createdAt: r.createdAt.toISOString(),
        metadata: (r.metadata as Record<string, unknown>) ?? {},
      }));
    });
  },
};
