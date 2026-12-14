from collections.abc import Callable
from typing import Any

from pydantic import BaseModel, Field


class ToolPermissionError(PermissionError):
    """Raised when an AI workflow attempts to invoke a non-allowlisted or forbidden tool."""


class LCUCP600CheckInput(BaseModel):
    lc_field_45a: str = Field(..., min_length=1, max_length=4000)
    invoice_description: str = Field(..., min_length=1, max_length=4000)
    lc_latest_shipment_date: str | None = Field(default=None, max_length=64)
    bl_shipment_date: str | None = Field(default=None, max_length=64)
    packing_list_gross_weight_kg: float | None = Field(default=None, ge=0)
    bl_gross_weight_kg: float | None = Field(default=None, ge=0)


class HSTariffLookupInput(BaseModel):
    product_description: str = Field(..., min_length=2, max_length=1000)
    declared_hs_code: str | None = Field(default=None, pattern=r"^\d{4}\.\d{2}\.\d{2}$")


class PortDemurrageForecastInput(BaseModel):
    port: str = Field(..., pattern=r"^(Chattogram|Mongla|Dhaka Airport)$")
    eta_day: int = Field(..., ge=1, le=31)
    yard_congestion_teu: int = Field(..., ge=0, le=200_000)
    free_storage_days: int = Field(..., ge=1, le=30)
    lc_latest_shipment_day: int = Field(..., ge=1, le=31)


class CostOptimizationInput(BaseModel):
    shipment_id: str = Field(..., min_length=2, max_length=64)
    demurrage_probability: float = Field(..., ge=0.0, le=1.0)
    lc_amendment_fee_usd: float = Field(default=120.0, ge=0.0, le=50_000.0)


FORBIDDEN_TOOL_NAMES = frozenset(
    {
        "execute_sql",
        "run_sql",
        "raw_sql",
        "shell",
        "bash",
        "exec",
        "subprocess",
        "os_command",
        "modify_permissions",
        "grant_role",
    }
)


def _run_ucp600_check(args: LCUCP600CheckInput) -> dict[str, Any]:
    discrepancies: list[dict[str, str]] = []
    if args.lc_field_45a.strip().lower() != args.invoice_description.strip().lower():
        discrepancies.append(
            {
                "rule": "UCP 600 Art. 18(c)",
                "severity": "high",
                "detail": "Commercial Invoice description does not strictly match L/C Field 45A.",
            }
        )
    if (
        args.packing_list_gross_weight_kg is not None
        and args.bl_gross_weight_kg is not None
        and abs(args.packing_list_gross_weight_kg - args.bl_gross_weight_kg) > 0.01
    ):
        discrepancies.append(
            {
                "rule": "UCP 600 Art. 14(d)",
                "severity": "high",
                "detail": (
                    f"Gross weight mismatch: Packing List {args.packing_list_gross_weight_kg} kg "
                    f"vs Bill of Lading {args.bl_gross_weight_kg} kg."
                ),
            }
        )
    if (
        args.lc_latest_shipment_date
        and args.bl_shipment_date
        and args.bl_shipment_date > args.lc_latest_shipment_date
    ):
        discrepancies.append(
            {
                "rule": "UCP 600 Art. 20",
                "severity": "medium",
                "detail": (
                    f"B/L shipment date {args.bl_shipment_date} exceeds L/C Field 44C "
                    f"latest shipment date {args.lc_latest_shipment_date}."
                ),
            }
        )
    return {"discrepancy_count": len(discrepancies), "discrepancies": discrepancies}


def _run_hs_lookup(args: HSTariffLookupInput) -> dict[str, Any]:
    desc = args.product_description.lower()
    if "polo" in desc and ("knit" in desc or "cotton" in desc):
        suggested = "6105.10.00"
        status = "reclassify" if args.declared_hs_code != suggested else "ok"
        return {
            "declared_hs_code": args.declared_hs_code,
            "suggested_hs_code": suggested,
            "status": status,
            "authority": "NBR Tariff Ruling 2024/117 (Men's knitted polo shirts with collar)",
        }
    if "leather" in desc and "wallet" in desc:
        return {
            "declared_hs_code": args.declared_hs_code,
            "suggested_hs_code": "4202.31.00",
            "status": "ok" if args.declared_hs_code == "4202.31.00" else "review",
            "authority": "Bangladesh Customs Tariff Chapter 42",
        }
    return {
        "declared_hs_code": args.declared_hs_code,
        "suggested_hs_code": args.declared_hs_code or "9999.00.00",
        "status": "review",
        "authority": "Requires manual NBR schedule verification",
    }


def _run_port_forecast(args: PortDemurrageForecastInput) -> dict[str, Any]:
    base_dwell = {"Chattogram": 2.0, "Mongla": 1.5, "Dhaka Airport": 1.0}[args.port]
    congestion_factor = max(0.0, (args.yard_congestion_teu - 30_000) / 10_000) * 1.4
    expected_dwell = round(base_dwell + congestion_factor, 1)
    buffer_days = args.free_storage_days - expected_dwell
    prob = min(0.98, max(0.05, round(0.50 - (buffer_days * 0.16), 2)))
    risk = "high" if prob >= 0.7 else ("medium" if prob >= 0.4 else "low")
    return {
        "port": args.port,
        "expected_dwell_days": expected_dwell,
        "free_storage_days": args.free_storage_days,
        "demurrage_probability": prob,
        "risk_level": risk,
        "expected_gate_out_day": args.eta_day + round(expected_dwell),
        "free_time_ends_day": args.eta_day + args.free_storage_days,
    }


def _run_cost_optimizer(args: CostOptimizationInput) -> dict[str, Any]:
    options = [
        {"option": "Expedited covered-van to Chattogram ICD", "cost_usd": 640, "delay_days": 0},
        {
            "option": "L/C amendment + 4-day delay",
            "cost_usd": int(args.lc_amendment_fee_usd + 720),
            "delay_days": 4,
        },
        {"option": "Consolidate with partial shipment", "cost_usd": 910, "delay_days": 3},
        {"option": "Re-route via Mongla Port", "cost_usd": 1150, "delay_days": 2},
    ]
    options.sort(key=lambda o: (o["cost_usd"], o["delay_days"]))
    return {"shipment_id": args.shipment_id, "recommended": options[0], "all_options": options}


ALLOWLISTED_TOOLS: dict[str, tuple[type[BaseModel], Callable[[Any], dict[str, Any]]]] = {
    "lc_ucp600_check": (LCUCP600CheckInput, _run_ucp600_check),
    "hs_tariff_lookup": (HSTariffLookupInput, _run_hs_lookup),
    "port_demurrage_forecast": (PortDemurrageForecastInput, _run_port_forecast),
    "cost_optimization": (CostOptimizationInput, _run_cost_optimizer),
}


def execute_allowlisted_tool(tool_name: str, raw_args: dict[str, Any]) -> dict[str, Any]:
    """Execute only allowlisted tools after strict Pydantic schema validation."""
    normalized = tool_name.strip().lower()
    if normalized in FORBIDDEN_TOOL_NAMES or normalized not in ALLOWLISTED_TOOLS:
        raise ToolPermissionError(
            f"Tool '{tool_name}' is not allowlisted. Unrestricted SQL and system commands are prohibited."
        )
    schema_cls, handler = ALLOWLISTED_TOOLS[normalized]
    validated = schema_cls.model_validate(raw_args)
    return handler(validated)
