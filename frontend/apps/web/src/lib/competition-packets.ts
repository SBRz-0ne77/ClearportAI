export interface CompetitionSampleDoc {
  documentType: string;
  fileName: string;
  extractedText: string;
}

export interface CompetitionPacketPreset {
  id: string;
  label: string;
  badge: string;
  summary: string;
  documents: CompetitionSampleDoc[];
}

export const COMPETITION_PACKET_PRESETS: CompetitionPacketPreset[] = [
  {
    id: "rmg-polo-sweden",
    label: "RMG Knit Polo Shirts → Sweden (Chattogram)",
    badge: "UCP 600 + NBR HS",
    summary: "Field 45A mismatch, 540 kg gross weight discrepancy, and HS 6109.10.00 → 6105.10.00 reclassification.",
    documents: [
      {
        documentType: "SWIFT MT700 Letter of Credit",
        fileName: "LC_MT700_SHP-3001.txt",
        extractedText: [
          "SWIFT MT700 — IRREVOCABLE DOCUMENTARY CREDIT",
          "Shipment Reference: SHP-3001",
          ":20: Documentary Credit Number: LC-SE-2026-88412",
          ":32B: Credit Amount: USD 84,500.00",
          "Applicant: Nordic Knitwear AB, Gothenburg, Sweden",
          "Beneficiary: Meghna Apparels Ltd., Gazipur, Bangladesh",
          "Port of Loading: Chattogram Seaport, Bangladesh",
          ":44C: Latest Date of Shipment: Nov 29, 2026",
          ":45A: Description of Goods: MEN'S 100% COTTON KNITTED POLO SHIRTS, COLLARED WITH 2-BUTTON PLACKET, HS 6105.10.00, 12,000 PCS, FOB CHATTOGRAM",
          ":46A: Documents Required: Signed Commercial Invoice, Packing List, Clean On-Board Bill of Lading, EPB Certificate of Origin.",
        ].join("\n"),
      },
      {
        documentType: "Commercial Invoice",
        fileName: "CI_SHP-3001.txt",
        extractedText: [
          "COMMERCIAL INVOICE — INV-2026-3001",
          "Exporter: Meghna Apparels Ltd., Bangladesh",
          "Buyer: Nordic Knitwear AB, Sweden",
          "Port of Loading: Chattogram",
          "Goods Description: Mens cotton polo shirts, knitted, 12,000 pcs",
          "Declared HS Code: 6109.10.00",
          "Total FOB Value: USD 84,500.00",
        ].join("\n"),
      },
      {
        documentType: "Packing List",
        fileName: "PL_SHP-3001.txt",
        extractedText: [
          "PACKING LIST — PL-2026-3001",
          "Buyer: Nordic Knitwear AB",
          "Total Cartons: 400 Export Cartons (12,000 PCS)",
          "Net Weight: 4,120 kg",
          "Gross Weight: 4,820 kg",
        ].join("\n"),
      },
      {
        documentType: "Bill of Lading",
        fileName: "BL_MAEU_SHP-3001.txt",
        extractedText: [
          "OCEAN BILL OF LADING — B/L NO. MAEU-88213-BD",
          "Consignee: Nordic Knitwear AB",
          "Port of Loading: Chattogram, Bangladesh",
          "Port of Discharge: Gothenburg, Sweden",
          "Shipped on Board Date: Nov 30, 2026",
          "Gross Weight: 4,280 kg",
        ].join("\n"),
      },
      {
        documentType: "Certificate of Origin",
        fileName: "COO_EPB_SHP-3001.txt",
        extractedText: [
          "EXPORT PROMOTION BUREAU (EPB) — CERTIFICATE OF ORIGIN (REX)",
          "Exporter: Meghna Apparels Ltd., Bangladesh",
          "Consignee: Nordic Knitwear AB, Sweden",
          "Origin Criterion: Wholly obtained / manufactured in Bangladesh",
          "HS Heading: 6105.10.00",
        ].join("\n"),
      },
    ],
  },
  {
    id: "denim-germany",
    label: "Denim Trousers → Germany (Chattogram)",
    badge: "Field 44C Late B/L",
    summary: "Exact Field 45A & HS 6203.42.00 match, but Bill of Lading on-board date breaches L/C Field 44C cutoff.",
    documents: [
      {
        documentType: "SWIFT MT700 Letter of Credit",
        fileName: "LC_MT700_SHP-3102.txt",
        extractedText: [
          "SWIFT MT700 — IRREVOCABLE DOCUMENTARY CREDIT",
          "Shipment Reference: SHP-3102",
          ":32B: Credit Amount: USD 118,400.00",
          "Applicant: Hanse Textil GmbH, Hamburg, Germany",
          "Port of Loading: Chattogram, Bangladesh",
          ":44C: Latest Date of Shipment: Nov 25, 2026",
          ":45A: Description of Goods: MEN'S WOVEN COTTON DENIM TROUSERS, 98% COTTON 2% ELASTANE, HS 6203.42.00, 8,000 PCS",
        ].join("\n"),
      },
      {
        documentType: "Commercial Invoice",
        fileName: "CI_SHP-3102.txt",
        extractedText: [
          "COMMERCIAL INVOICE — INV-2026-3102",
          "Buyer: Hanse Textil GmbH, Hamburg, Germany",
          "Goods Description: MEN'S WOVEN COTTON DENIM TROUSERS, 98% COTTON 2% ELASTANE, HS 6203.42.00, 8,000 PCS",
          "Declared HS Code: 6203.42.00",
          "Total FOB Value: USD 118,400.00",
        ].join("\n"),
      },
      {
        documentType: "Packing List",
        fileName: "PL_SHP-3102.txt",
        extractedText: [
          "PACKING LIST — PL-2026-3102",
          "Total Cartons: 320 Cartons (8,000 PCS)",
          "Gross Weight: 6,150 kg",
        ].join("\n"),
      },
      {
        documentType: "Bill of Lading",
        fileName: "BL_HLXU_SHP-3102.txt",
        extractedText: [
          "OCEAN BILL OF LADING — HLXU-902144",
          "Port of Loading: Chattogram, Bangladesh",
          "Shipped on Board Date: Nov 28, 2026",
          "Gross Weight: 6,150 kg",
        ].join("\n"),
      },
      {
        documentType: "Certificate of Origin",
        fileName: "COO_EPB_SHP-3102.txt",
        extractedText: [
          "EPB CERTIFICATE OF ORIGIN — BD-EU-3102",
          "Consignee: Hanse Textil GmbH, Germany",
          "HS Code: 6203.42.00 — Bangladesh Origin Verified",
        ].join("\n"),
      },
    ],
  },
  {
    id: "leather-wallets-japan",
    label: "Cowhide Leather Wallets → Japan (Dhaka Airport)",
    badge: "Clean Air Freight",
    summary: "High-value cowhide leather goods exported via Dhaka Airport (HSIA) under HS 4202.31.00 with clean UCP 600 alignment.",
    documents: [
      {
        documentType: "SWIFT MT700 Letter of Credit",
        fileName: "LC_MT700_SHP-3205.txt",
        extractedText: [
          "SWIFT MT700 — IRREVOCABLE DOCUMENTARY CREDIT",
          "Shipment Reference: SHP-3205",
          ":32B: Credit Amount: USD 64,200.00",
          "Applicant: Osaka Living KK, Osaka, Japan",
          "Port of Loading: Dhaka Airport (HSIA), Bangladesh",
          ":44C: Latest Date of Shipment: Nov 29, 2026",
          ":45A: Description of Goods: FULL-GRAIN COWHIDE LEATHER WALLETS, HAND-STITCHED, HS 4202.31.00, 4,500 PCS",
        ].join("\n"),
      },
      {
        documentType: "Commercial Invoice",
        fileName: "CI_SHP-3205.txt",
        extractedText: [
          "COMMERCIAL INVOICE — INV-2026-3205",
          "Buyer: Osaka Living KK, Japan",
          "Goods Description: FULL-GRAIN COWHIDE LEATHER WALLETS, HAND-STITCHED, HS 4202.31.00, 4,500 PCS",
          "Declared HS Code: 4202.31.00",
          "Total FOB Value: USD 64,200.00",
        ].join("\n"),
      },
      {
        documentType: "Packing List",
        fileName: "PL_SHP-3205.txt",
        extractedText: [
          "PACKING LIST — PL-2026-3205",
          "Total Cartons: 90 Air-Freight Cartons (4,500 PCS)",
          "Gross Weight: 780 kg",
        ].join("\n"),
      },
      {
        documentType: "Bill of Lading",
        fileName: "AWB_SHP-3205.txt",
        extractedText: [
          "AIR WAYBILL — AWB-176-5541092",
          "Port of Loading: Dhaka Airport (HSIA), Bangladesh",
          "Shipped on Board Date: Nov 26, 2026",
          "Gross Weight: 780 kg",
        ].join("\n"),
      },
      {
        documentType: "Certificate of Origin",
        fileName: "COO_EPB_SHP-3205.txt",
        extractedText: [
          "EPB CERTIFICATE OF ORIGIN — BD-JP-3205",
          "Consignee: Osaka Living KK, Japan",
          "HS Code: 4202.31.00 — Genuine Cowhide Leather Processed in Savar Tannery Estate, Bangladesh",
        ].join("\n"),
      },
    ],
  },
];
