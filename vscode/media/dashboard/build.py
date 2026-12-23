"""Build <folder name>.html beside this file: one page, no server.

Run it again whenever the data changes; an open page redraws by itself.
"""
import json
import random
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
PLOTLY = "https://cdn.jsdelivr.net/npm/plotly.js-dist-min@2.35.2/plotly.min.js"


def data() -> dict:
    """What the page shows: made-up examples to replace. Aggregates only when the source is licensed."""
    rng = random.Random(1)
    days = [date(2026, 1, 1) + timedelta(days=n) for n in range(90)]
    line = [100.0]
    for _ in days[1:]:
        line.append(round(line[-1] + rng.gauss(0.2, 1.5), 2))
    x = [rng.gauss(0, 1) for _ in range(150)]
    groups = ["Mon", "Tue", "Wed", "Thu", "Fri"]
    return {
        "kpis": [
            {"label": "Latest", "value": f"{line[-1]:.1f}", "detail": "example data"},
            {"label": "Change", "value": f"{line[-1] - line[0]:+.1f}", "detail": "over 90 days"},
            {"label": "Points", "value": len(x), "detail": "in the scatter"},
        ],
        "line": {"date": days, "value": line},
        "bars": [{"name": n, "value": v} for n, v in [("North", 42), ("South", 31), ("East", 55), ("West", 18), ("Centre", 27)]],
        "scatter": {"x": x, "y": [0.6 * v + rng.gauss(0, 0.6) for v in x]},
        "box": {g: [rng.gauss(n, 1 + n / 4) for _ in range(40)] for n, g in enumerate(groups)},
        "heatmap": {"x": groups, "y": ["9h", "12h", "15h", "18h"], "z": [[rng.randint(0, 20) for _ in groups] for _ in range(4)]},
    }


def plotly() -> str:
    """Inside the page when the project has plotly, so it opens offline; else a link."""
    try:
        from plotly.offline import get_plotlyjs
    except ImportError:
        return f'<script src="{PLOTLY}"></script>'
    return f"<script>{get_plotlyjs()}</script>"


def main() -> None:
    page = (HERE / "page.html").read_text(encoding="utf-8")
    values = json.dumps(data(), default=str).replace("</", "<\\/")
    page = page.replace("/*DATA*/null", values, 1).replace("<!--PLOTLY-->", plotly(), 1)
    out = HERE / f"{HERE.name}.html"
    out.write_text(page, encoding="utf-8")
    print(out)


if __name__ == "__main__":
    main()
