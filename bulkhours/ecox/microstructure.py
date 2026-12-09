import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

from ..core import colors
from .lob import OrderBook

BID, ASK, INK, MUTED = colors.blue, colors.red, colors.purple, "0.55"


def to_lob(book, depth=5):
    """Events of a micro.orderbook day, in the lobster layout read by OrderBook(hdata=...) and plot_ob_bars."""
    lob = pd.DataFrame(index=pd.Index(book["t_us"].to_numpy() / 1e6, name="time"))
    for level in range(depth):
        for side in ("bid", "ask"):
            lob[f"{side}{level + 1}"] = book[f"{side}_px_{level:02d}"].to_numpy(float)
            lob[f"{side}{level + 1}_vol"] = book[f"{side}_sz_{level:02d}"].to_numpy(float)
    traded = (book["action"] == "T").to_numpy()
    lob["trade"] = np.where(traded, book["price"].to_numpy(float), np.nan)
    lob["trade_vol"] = np.where(traded, book["size"].to_numpy(float), 0.0)
    lob["trade_side"] = np.where(traded, book["side"].map({"B": 1, "A": -1}).fillna(0).to_numpy(), 0).astype(int)
    return lob


def plot_session(book, title=None, depth=5, seconds=5, window=5_000):
    import plotly.graph_objects as go
    from plotly.subplots import make_subplots

    lob = to_lob(book, depth)
    grid = lob.groupby((lob.index // seconds) * seconds / 3600).last()
    fig = make_subplots(rows=2, cols=1, shared_xaxes=True, row_heights=[0.7, 0.3], vertical_spacing=0.04)
    for level in reversed(range(depth)):
        for side, color in (("bid", colors.green), ("ask", colors.red)):
            fig.add_trace(go.Scattergl(x=grid.index, y=grid[f"{side}{level + 1}"], mode="lines", line=dict(color=color, width=1),
                                       opacity=0.6 ** level, name=f"{side} {level + 1}", legendgroup=side, showlegend=level == 0,
                                       customdata=grid[f"{side}{level + 1}_vol"], hovertemplate="%{y:.0f} ticks, %{customdata:.0f} shares"), row=1, col=1)
    for sign, label, color in ((1, "buy trades", "#FF5733"), (-1, "sell trades", colors.blue)):
        trades = lob[lob["trade_side"] == sign]
        fig.add_trace(go.Scattergl(x=trades.index / 3600, y=trades["trade"], mode="markers", marker=dict(color=color, size=3, opacity=0.5),
                                   name=label, customdata=trades["trade_vol"], hovertemplate="%{y:.0f} ticks, %{customdata:.0f} shares"), row=1, col=1)
    spread = (lob["ask1"] - lob["bid1"]).rolling(window).mean()
    spread = spread.groupby((spread.index // seconds) * seconds / 3600).last()
    fig.add_trace(go.Scattergl(x=spread.index, y=spread, mode="lines", line=dict(color=colors.blue, width=1), name="spread", showlegend=False,
                               hovertemplate="%{y:.1f} ticks"), row=2, col=1)
    fig.update_yaxes(title_text=f"the {depth} best prices of each side (ticks)", row=1, col=1)
    fig.update_yaxes(title_text="spread (ticks)", row=2, col=1)
    fig.update_xaxes(title_text="hours since the open", row=2, col=1)
    fig.update_layout(title=title, template="plotly_white", height=650, hovermode="x unified", legend=dict(orientation="h", y=1.06),
                      margin=dict(l=60, r=20, t=70, b=50))
    return fig


def animate_book(book, depth=5, frames=60, interval=150, title="The book, {seconds:,.1f} s after the open"):
    from matplotlib.animation import FuncAnimation
    from . import plot_ob_bars

    lob = OrderBook(hdata=to_lob(book, depth))
    steps = np.linspace(0, len(lob.hdata) - 1, frames).astype(int)
    prices = lob.hdata[[f"{side}{level + 1}" for side in ("bid", "ask") for level in range(depth)]].iloc[steps]
    sizes = lob.hdata[[f"{side}{level + 1}_vol" for side in ("bid", "ask") for level in range(depth)]].iloc[steps]
    xlim, ylim = (prices.min().min() - 3, prices.max().max() + 3), (0, sizes.quantile(0.98).max() * 1.1)
    fig, ax = plt.subplots(figsize=(9, 3.5), dpi=70)
    fig.subplots_adjust(bottom=0.17)

    def draw(frame):
        plot_ob_bars(ax, lob.get_ob_slice(iloc=steps[frame], depth=depth), title=title.format(seconds=lob.hdata.index[steps[frame]]), xlim=xlim, ylim=ylim)
        ax.set(xlabel="price (ticks)", ylabel="shares displayed")

    html = FuncAnimation(fig, draw, frames=frames, interval=interval).to_jshtml(default_mode="loop")
    plt.close(fig)
    return html


def market_orders(book, gap=1e-3):
    """Trade prints of one side less than `gap` seconds apart, as one order; reach = distance of its worst price from the mid before it."""
    prints = book[(book["action"] == "T") & book["side"].isin(["A", "B"])]
    time, sign = prints["t_us"].to_numpy() / 1e6, np.where(prints["side"] == "B", 1, -1)
    starts = (np.diff(time, prepend=-1.0) > gap) | (np.diff(sign, prepend=0) != 0)
    mid = ((prints["bid_px_00"] + prints["ask_px_00"]) / 2).to_numpy(float)
    grouped = pd.DataFrame({"time": time, "sign": sign, "mid": mid, "worst": sign * prints["price"].to_numpy(float),
                            "size": prints["size"].to_numpy(float)}).groupby(np.cumsum(starts))
    orders = pd.DataFrame({"time": grouped["time"].first(), "sign": grouped["sign"].first(), "mid": grouped["mid"].first(),
                           "size": grouped["size"].sum(), "reach": grouped["worst"].max()})
    orders["reach"] -= orders["sign"] * orders["mid"]
    return orders.reset_index(drop=True)


def fill_curve(book, session=None):
    """Orders per second and per side that reach at least each distance from the mid."""
    session = session or book["t_us"].max() / 1e6
    reach = np.sort(market_orders(book)["reach"].to_numpy())
    distance = np.arange(0, np.ceil(np.quantile(reach, 0.995)) + 1)
    return pd.Series((len(reach) - np.searchsorted(reach, distance, side="left")) / (2 * session), index=distance, name="rate")


def market_quantities(book, minimum=30):
    """Measured on one day: half_spread (ticks), sigma (ticks per √second), rate A (per second), decay k (per tick)."""
    session = book["t_us"].max() / 1e6
    seconds = np.arange(int(session) + 1)
    row = np.maximum(np.searchsorted(book["t_us"].to_numpy() / 1e6, seconds, side="right") - 1, 0)
    bid, ask = book["bid_px_00"].to_numpy(float)[row], book["ask_px_00"].to_numpy(float)[row]
    mid, half_spread = pd.Series((bid + ask) / 2).ffill().bfill(), np.nanmean(ask - bid) / 2
    curve = fill_curve(book, session)
    fitted = curve[(curve.index >= half_spread) & (curve * 2 * session >= minimum)]
    slope, intercept = np.polyfit(fitted.index, np.log(fitted), 1)
    return pd.Series({"half_spread": half_spread, "sigma": mid.diff().std(), "rate": np.exp(intercept), "decay": -slope,
                      "orders_per_second": curve.iloc[0] * 2, "session": session})


def plot_quantities(book, skew=0.1, inventory=20, minutes=60, title="The quantities of the model, measured on this day"):
    """One loaded day on one picture: prices at one instant, the fill curve and its fit, the mid and an inventory through time."""
    measured = market_quantities(book)
    half_spread, sigma, rate, decay = measured[["half_spread", "sigma", "rate", "decay"]]
    best = 1 / decay
    bid, ask = best + skew * inventory, best - skew * inventory
    fig, axes = plt.subplots(1, 3, figsize=(17, 5), gridspec_kw={"width_ratios": [1.15, 1, 1.25]})

    ax, top = axes[0], max(half_spread, bid)
    for level, label, color, style in [(half_spread, "market's best ask", MUTED, "-"), (-half_spread, "market's best bid", MUTED, "-"),
                                       (0, "mid  S", INK, "--"), (ask, "her ask", ASK, "-"), (-bid, "her bid", BID, "-")]:
        ax.plot([0, 1], [level, level], color=color, ls=style, lw=2.4 if "her" in label else 1.6)
        ax.text(1.03, level, label, va="center", color=color, fontsize=10, fontweight="bold" if "her" in label else "normal")

    def span(x, low, high, label, color):
        ax.annotate("", (x, high), (x, low), arrowprops={"arrowstyle": "<->", "color": color, "lw": 1.4})
        ax.text(x + 0.025, low + 0.7 * (high - low), label, ha="left", va="center", color=color, fontsize=9,
                bbox={"facecolor": "white", "edgecolor": "none", "pad": 1.5})

    span(0.06, -half_spread, half_spread, f"spread = {2 * half_spread:.0f}", MUTED)
    span(0.42, 0, half_spread, f"half-spread = {half_spread:.0f}", MUTED)
    span(0.74, 0, ask, f"δᵃ = {ask:.1f}", ASK)
    span(0.74, -bid, 0, f"δᵇ = {bid:.1f}", BID)
    ax.text(0.5, 1.45 * top, f"her quotes: 1/k = {best:.1f} ticks, shifted by skew × q = {skew} × {inventory:+d} shares", ha="center", fontsize=9, color=INK)
    ax.set(xlim=(0, 1.55), ylim=(-1.4 * top, 1.6 * top), xticks=[], ylabel="price, in ticks from the mid", title="The prices at one instant (day averages)")

    ax, curve = axes[1], fill_curve(book, measured["session"])
    curve = curve[curve.index <= 4 * max(best, half_spread)]
    ax.semilogy(curve.index, curve, "o", ms=3, color=MUTED, label="measured: orders per second and per side reaching δ")
    ax.semilogy(curve.index, rate * np.exp(-decay * curve.index), color=INK, lw=2, label=f"fit beyond the half-spread: A = {rate:.2f} /s, k = {decay:.3f} /tick")
    ax.axvline(half_spread, color=MUTED, ls=":")
    ax.axvline(best, color=ASK, ls=":")
    ax.text(half_spread, curve.min(), " half-spread", color="0.35", fontsize=8.5, va="bottom")
    ax.text(best, curve.min() * 2.2, " 1/k", color=ASK, fontsize=8.5, va="bottom")
    ax.set(xlabel="distance δ of the quote from the mid (ticks)", ylabel="fills per second:  Λ(δ) = A · exp(−k δ)", title="How often a quote is filled")
    ax.legend(frameon=False, fontsize=8, loc="lower left")

    ax, orders = axes[2], market_orders(book)
    seconds = np.arange(60 * minutes + 1)
    row = np.maximum(np.searchsorted(book["t_us"].to_numpy() / 1e6, seconds, side="right") - 1, 0)
    mid = pd.Series(((book["bid_px_00"] + book["ask_px_00"]) / 2).to_numpy(float)[row]).ffill().bfill().to_numpy()
    filled = orders[(orders["reach"] >= best) & (orders["time"] <= 60 * minutes)]
    ax.fill_between(seconds / 60, -sigma * np.sqrt(seconds), sigma * np.sqrt(seconds), color=MUTED, alpha=0.18, lw=0)
    ax.plot(seconds / 60, mid - mid[0], color=INK, lw=1.3)
    ax.set(xlabel="minutes since the open", ylabel=f"mid S, in ticks from its start (grey: ± σ√t, σ = {sigma:.1f} ticks/√s)", title="Through time", xlim=(0, minutes))
    twin = ax.twinx()
    twin.step(np.concatenate([[0], filled["time"] / 60]), np.concatenate([[0], -filled["sign"].cumsum()]), color=BID, lw=1.3, where="post")
    twin.set_ylabel(f"inventory q (shares) of symmetric quotes at 1/k: {len(filled)} fills", color=BID)
    twin.grid(False)
    fig.suptitle(title, fontsize=13, fontweight="bold")
    fig.tight_layout()
    return fig


def skewed_quotes(book, distance, skew=0.0):
    """One share to buy at mid − (distance + skew × inventory) and one to sell at mid + (distance − skew × inventory).
    A quote is filled by every market order that reaches it; she never quotes through the mid.
    Wealth = cash + inventory valued at the mid. skew = 0 is the simplest market maker."""
    orders = market_orders(book)
    after = np.searchsorted(book["t_us"].to_numpy() / 1e6, orders["time"].to_numpy(), side="right").clip(max=len(book) - 1)
    mid_after = ((book["bid_px_00"] + book["ask_px_00"]) / 2).to_numpy(float)[after]      # the mid once the order has traded
    inventory, cash, earned, rows = 0, 0.0, 0.0, []
    for time, sign, mid, reach, marked in zip(orders["time"], orders["sign"], orders["mid"], orders["reach"], mid_after):
        quote = max(distance - sign * skew * inventory, 0.0)        # a buyer (+1) meets her ask, a seller (−1) her bid
        if reach >= quote:
            inventory -= sign
            cash += sign * (mid + sign * quote)
            earned += quote
            rows.append((time, inventory, earned, cash + inventory * marked))
    return pd.DataFrame(rows, columns=["time", "inventory", "earned_at_quotes", "wealth"])


def symmetric_quotes(book, distance):
    return skewed_quotes(book, distance, skew=0.0)


def plot_quotes(book, strategies, title=None):
    """strategies: {label: (distance, skew)}. Wealth (dashed: earned at the quotes) and inventory through the day."""
    fig, (left, right) = plt.subplots(1, 2, figsize=(14, 4))
    for (label, (distance, skew)), color in zip(strategies.items(), [INK, ASK, BID, colors.orange, colors.green]):
        path = skewed_quotes(book, distance, skew)
        left.plot(path["time"] / 3600, path["wealth"], color=color, lw=1.1, label=f"{label}: {len(path):,} fills")
        left.plot(path["time"] / 3600, path["earned_at_quotes"], color=color, lw=0.9, ls="--")
        right.plot(path["time"] / 3600, path["inventory"], color=color, lw=1.1)
    left.axhline(0, color="0.3", lw=0.8)
    left.set(xlabel="hours since the open", ylabel="ticks", title="Wealth (dashed: earned at the quotes)")
    right.set(xlabel="hours since the open", ylabel="shares", title="Inventory")
    left.legend(frameon=False, fontsize=8)
    if title:
        fig.suptitle(title, fontsize=12, fontweight="bold")
    fig.tight_layout()
    return fig


def plot_symmetric_quotes(book, distances, title=None):
    return plot_quotes(book, {f"quotes at {distance:.1f} ticks": (distance, 0.0) for distance in distances}, title)
