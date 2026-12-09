from dataclasses import dataclass, replace

import numpy as np
import pandas as pd

SESSION = 23_400                # seconds in a trading day
BUSY_SHARE, BUSY_SPELL, CALM_SPELL = 0.2, 30, 120
JUMP_EVERY = 600                # seconds between two jumps, on average


@dataclass(frozen=True)
class Market:
    sigma: float = 4.5          # ticks per √second: how much the mid moves in one second
    A: float = 0.23             # market orders per second, on each side
    k: float = 0.11             # per tick: each tick further from the mid is reached by this share fewer orders
    half_spread: float = 0.5    # ticks: the displayed best bid and ask sit this far from the mid
    rho: float = 0.0            # autocorrelation of the moves of the mid from one second to the next (> 0 trend, < 0 mean reversion)
    xi: float = 0.0             # ticks: every market order moves the mid this far in its own direction
    mu: float = 0.0             # ticks per second: a constant drift
    kappa: float = 0.0          # per second: how strongly the mid is drawn back to its opening level
    clock: float = 0.0          # 0: the same all day; 1: volatility, activity and spread double at the open and close
    stay: float = 0.5           # probability that an order is on the same side as the previous one
    burst: float = 1.0          # activity during a busy spell, relative to the average (1: no bursts)
    jump_share: float = 0.0     # share of the variance of the mid that comes from rare jumps


MARKETS = {
    "static": Market(sigma=0.0),
    "random walk": Market(),
    "trend": Market(rho=0.4),
    "mean reversion": Market(rho=-0.4),
    "informed flow": Market(xi=6.0),
    "clock": Market(clock=1.0),
    "runs": Market(stay=0.8),
    "bursts": Market(burst=4.0),
    "jumps": Market(jump_share=0.5),
}


def time_of_day(market, seconds):
    return 1 + market.clock * (1.5 * (2 * seconds / SESSION - 1) ** 2 - 0.5)


def spells(market, rng):
    if market.burst == 1:
        return np.ones(SESSION)
    busy, state = np.zeros(SESSION, bool), rng.random() < BUSY_SHARE
    switch = rng.random(SESSION)
    for second in range(SESSION):
        busy[second] = state
        if switch[second] < (1 / BUSY_SPELL if state else 1 / CALM_SPELL):
            state = not state
    return np.where(busy, market.burst, (1 - BUSY_SHARE * market.burst) / (1 - BUSY_SHARE))


def diffusion(market, rng, scale):
    noise = rng.standard_normal(SESSION)
    if market.rho:
        fresh = np.sqrt(1 - market.rho ** 2) * noise
        for second in range(1, SESSION):
            noise[second] = market.rho * noise[second - 1] + fresh[second]
    steps = market.sigma * np.sqrt(1 - market.jump_share) * scale * noise
    if market.jump_share:
        size = market.sigma * np.sqrt(market.jump_share * JUMP_EVERY)
        steps += size * rng.standard_normal(SESSION) * (rng.random(SESSION) < 1 / JUMP_EVERY)
    steps += market.mu
    if not market.kappa:
        return np.concatenate([[0.0], np.cumsum(steps)])
    level = np.zeros(SESSION + 1)
    for second in range(SESSION):
        level[second + 1] = level[second] * (1 - market.kappa) + steps[second]
    return level


def orders(market="random walk", seed=0, **changes):
    market = replace(MARKETS[market] if isinstance(market, str) else market, **changes)
    rng = np.random.default_rng(seed)
    second = np.arange(SESSION)
    scale = time_of_day(market, second + 0.5)
    count = rng.poisson(2 * market.A * scale * spells(market, rng))
    when = np.sort(np.repeat(second, count) + rng.random(count.sum()))
    slot = when.astype(int)
    sign = rng.choice([-1, 1]) * np.cumprod(np.where(rng.random(len(when)) < market.stay, 1, -1))
    reach = market.half_spread * scale[slot] + rng.exponential(scale[slot] / market.k)
    level = diffusion(market, rng, scale)
    pushed = market.xi * np.concatenate([[0], np.cumsum(sign)])
    clock = np.arange(SESSION + 1)
    return {"market": market, "time": when, "sign": sign, "reach": reach, "mid": level[slot] + pushed[:-1],
            "half_spread": market.half_spread * scale[slot], "clock": clock,
            "clock_mid": level + pushed[np.searchsorted(when, clock)],
            "clock_half_spread": market.half_spread * time_of_day(market, np.minimum(clock + 0.5, SESSION))}


def day(market="random walk", seed=0, **changes):
    o = orders(market, seed, **changes)
    trades = pd.DataFrame({"t_us": (o["time"] * 1e6).astype("int64"), "action": "T", "side": np.where(o["sign"] > 0, "B", "A"),
                           "price": o["mid"] + o["sign"] * o["reach"], "size": 1, "mid": o["mid"], "half": o["half_spread"]})
    quotes = pd.DataFrame({"t_us": (o["clock"] * 1e6).astype("int64"), "action": "A", "side": "N", "price": np.nan, "size": 0,
                           "mid": o["clock_mid"], "half": o["clock_half_spread"]})
    tape = pd.concat([quotes, trades]).sort_values("t_us", kind="stable", ignore_index=True)
    tape["bid_px_00"], tape["ask_px_00"] = tape.mid - tape.half, tape.mid + tape.half
    return tape.drop(columns="half")
