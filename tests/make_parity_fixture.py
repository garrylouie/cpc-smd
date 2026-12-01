"""Writes laytime_cases.json from the desktop engine: the twelve 2026 shipments plus demurrage/expiry cases.
Run from the CPC_SMD folder with the 2026 workbooks available (see tests/test_migrate2026.py)."""
import json, os, sys
from datetime import datetime, timedelta
from pathlib import Path
sys.path.insert(0, ".")
os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
from sqlalchemy import select
from app import db, laytime as lt, migrate2026, services as sv
from app.models import AppUser, Nomination

FOLDER = Path(os.environ.get("CPC_SMD_2026", "/mnt/user-data/uploads/AI Access/CPC Dinagat/2026/Shipment/2026 Vessels"))
out = []
tmp = Path(sys.argv[1])
db.init_db(tmp / "parity.sqlite", demo=True)
with db.session() as s:
    db.ctx.user = s.scalar(select(AppUser).where(AppUser.role == "om"))
migrate2026.run(FOLDER)


def case(name, evs, allowed, start, end, dem, pct):
    r = lt.compute(evs, allowed, start, end, dem, pct)
    out.append({"name": name, "allowed": allowed, "start": start.isoformat(), "end": end.isoformat(), "dem": dem,
                "pct": pct, "events": [{"t": e.time.isoformat(), "f": e.factor, "c": e.category} for e in evs],
                "used": r.used_days, "despatch": r.despatch_usd, "demurrage": r.demurrage_usd,
                "expiry": r.expiry_time.isoformat() if r.expiry_time else None, "n_intervals": len(r.intervals),
                "hours_by_cat": r.hours_by_category})


with db.session() as s:
    for n in s.scalars(select(Nomination).order_by(Nomination.shipment_no)):
        events = sv.events_for(s, n.id)
        start, end = sv.laytime_window(n, events)
        evs = [lt.Ev(e.event_time, e.factor, e.category.code, e.description, e.milestone) for e in events]
        case(n.shipment_no, evs, lt.allowed_days(n.cargo_qty(), n.cp_load_rate_wmt_day), start, end,
             n.dem_rate_usd_day, n.despatch_pct)
        # same events, half the laytime -> demurrage, expiry split, no deductions after expiry
        case(n.shipment_no + "-half", evs, lt.allowed_days(n.cargo_qty(), n.cp_load_rate_wmt_day) / 2, start, end,
             n.dem_rate_usd_day, n.despatch_pct)
t0 = datetime(2027, 4, 10, 0, 0)
case("zero-allowed", [lt.Ev(t0, 0.0, "rain")], 0.0, t0, t0 + timedelta(hours=30), 20000, 0.5)
case("crane", [lt.Ev(t0, lt.crane_factor(4, 1), "crane_breakdown"), lt.Ev(t0 + timedelta(hours=5), 1.0, "loading")],
     1.0, t0, t0 + timedelta(hours=40), 18000, 0.5)
json.dump(out, open(Path(__file__).with_name("laytime_cases.json"), "w"), indent=0)
print(len(out), "cases")
