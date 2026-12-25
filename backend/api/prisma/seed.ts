import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function seedReferenceData() {
  const hsRules = [
    {
      countryCode: "BD",
      hsCode: "61051000",
      description: "Men's or boys' shirts, knitted or crocheted, of cotton",
      technicalNotes: "NBR Tariff Ruling 2024/117: Collared knitted polo shirts with neck opening classify under Heading 6105, not 6109.",
      scheduleVersion: "NBR-2025-26",
    },
    {
      countryCode: "BD",
      hsCode: "61091000",
      description: "T-shirts, singlets and other vests, knitted or crocheted, of cotton",
      technicalNotes: "Applies to collarless crew-neck or V-neck knitted cotton T-shirts.",
      scheduleVersion: "NBR-2025-26",
    },
    {
      countryCode: "BD",
      hsCode: "42023100",
      description: "Articles of a kind normally carried in the pocket or handbag, with outer surface of leather",
      technicalNotes: "Verify Certificate of Origin leather tannery source for EU GSP/REX compliance.",
      scheduleVersion: "NBR-2025-26",
    },
    {
      countryCode: "BD",
      hsCode: "62034200",
      description: "Men's or boys' trousers, bib and brace overalls, breeches and shorts, of cotton (woven)",
      technicalNotes: "Standard woven denim and chino trousers.",
      scheduleVersion: "NBR-2026-27",
    },
    {
      countryCode: "BD",
      hsCode: "62046200",
      description: "Women's or girls' trousers, bib and brace overalls, breeches and shorts, of cotton (woven)",
      technicalNotes: "Women's woven cotton denim jeans classify under 6204.62.00 (6204.42.00 is women's dresses).",
      scheduleVersion: "NBR-2026-27",
    },
    {
      countryCode: "BD",
      hsCode: "30049099",
      description: "Other medicaments put up in measured doses or in forms/packings for retail sale",
      technicalNotes: "Requires DGDA export NOC and batch Certificate of Analysis.",
      scheduleVersion: "NBR-2025-26",
    },
  ];

  for (const rule of hsRules) {
    const existing = await prisma.hsTariffRule.findFirst({
      where: { countryCode: rule.countryCode, hsCode: rule.hsCode, scheduleVersion: rule.scheduleVersion },
    });
    if (!existing) {
      await prisma.hsTariffRule.create({ data: rule });
    }
  }

  const existingSnapshot = await prisma.portSnapshot.findFirst({
    where: { portName: "Chattogram" },
  });
  if (!existingSnapshot) {
    await prisma.portSnapshot.createMany({
      data: [
        {
          portName: "Chattogram",
          yardOccupancyTeu: 38000,
          yardCapacityTeu: 49000,
          vesselsWaiting: 14,
          freeStorageDays: 4,
          avgTurnaroundDays: 5.2,
        },
        {
          portName: "Mongla",
          yardOccupancyTeu: 9400,
          yardCapacityTeu: 18000,
          vesselsWaiting: 3,
          freeStorageDays: 4,
          avgTurnaroundDays: 2.9,
        },
        {
          portName: "Dhaka Airport",
          yardOccupancyTeu: 1200,
          yardCapacityTeu: 2500,
          vesselsWaiting: 0,
          freeStorageDays: 2,
          avgTurnaroundDays: 1.3,
        },
      ],
    });
  }
}

async function seedDemoTenant() {
  if (process.env.SEED_DEMO_DATA !== "true") {
    return;
  }

  const orgName = "Meghna Apparels Ltd.";
  let org = await prisma.organization.findFirst({ where: { name: orgName } });
  if (!org) {
    org = await prisma.organization.create({ data: { name: orgName } });
  }

  const ownerEmail = "rahim@meghnaapparels.com";
  let owner = await prisma.user.findUnique({ where: { email: ownerEmail } });
  if (!owner) {
    owner = await prisma.user.create({
      data: {
        email: ownerEmail,
        name: "Rahim Uddin",
        passwordHash: await argon2.hash("ClearPort2026!", { type: argon2.argon2id }),
      },
    });
  }

  await prisma.organizationMembership.upsert({
    where: { organizationId_userId: { organizationId: org.id, userId: owner.id } },
    update: {},
    create: { organizationId: org.id, userId: owner.id, role: "owner" },
  });

  const existingShipment = await prisma.shipment.findFirst({
    where: { organizationId: org.id, shipmentReference: "SHP-2411" },
  });
  if (!existingShipment) {
    const relDate = (days: number) =>
      new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-US", {
        month: "short",
        day: "2-digit",
      });
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_org_id', ${org.id}, true)`;
      await tx.shipment.create({
        data: {
          organizationId: org.id,
          shipmentReference: "SHP-2411",
          buyer: "Nordvik Retail AB",
          product: "Men's Cotton Polo Shirts",
          port: "Chattogram",
          eta: relDate(3),
          lcExpiry: relDate(8),
          docsSummary: "3 issues",
          risk: "high",
          demurrageProbability: 78,
          valueUsd: 184500,
          freeStorageDays: 4,
        },
      });
    });
  }
}

async function main() {
  await seedReferenceData();
  await seedDemoTenant();
  console.log("ClearPort AI database seed completed.");
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
