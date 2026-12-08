import os
import urllib.request

from .data_parser import DataParser
from .safe_loader import secure_load
from . import synthetic

ORDER_BOOK_REPO = "https://huggingface.co/datasets/guydegnol/psc-market-making/resolve/main"
ORDER_BOOK_CACHE = os.path.expanduser("~/.cache/bulkhours/psc-market-making")
ORDER_BOOK_CARD = "https://huggingface.co/datasets/guydegnol/psc-market-making"
SYNTHETIC_SETTINGS = set(synthetic.Market.__dataclass_fields__)


def get_encrypted_file(name, password, refresh=False, token=None):
    local = os.path.join(ORDER_BOOK_CACHE, name)
    if refresh or not os.path.exists(local):
        os.makedirs(os.path.dirname(local), exist_ok=True)
        request = urllib.request.Request(f"{ORDER_BOOK_REPO}/{urllib.request.quote(name)}")
        if token := token or os.environ.get("HF_TOKEN"):
            request.add_header("Authorization", f"Bearer {token}")
        with urllib.request.urlopen(request) as response, open(local + ".part", "wb") as partial:
            partial.write(response.read())
        os.replace(local + ".part", local)
    return secure_load(local, password)


def access(info):
    return dict(password=info["password"], refresh=info.get("refresh", False), token=info.get("token"))


@DataParser.register_dataset(
    label="micro.orderbook",
    summary="Order book of one stock on one day, event by event, prices in ticks [stock='Y', day=291, password]",
    category="Economics",
    ref_site=ORDER_BOOK_CARD,
    columns_info=ORDER_BOOK_CARD,
)
def get_order_book(self):
    info = self.data_info
    name = f"{info.get('part', 'core')}/stock={info.get('stock', 'Y')}/day={int(info.get('day', 291)):04d}.parquet.enc"
    return get_encrypted_file(name, **access(info))


@DataParser.register_dataset(
    label="micro.manifest",
    summary="Order-book files available: stock, day, rows [password]",
    category="Economics",
    ref_site=ORDER_BOOK_CARD,
)
def get_order_book_manifest(self):
    return get_encrypted_file("manifest.csv.enc", **access(self.data_info))


@DataParser.register_dataset(
    label="micro.stocks",
    summary="Tick size of each stock, in basis points of the price [password]",
    category="Economics",
    ref_site=ORDER_BOOK_CARD,
)
def get_order_book_stocks(self):
    return get_encrypted_file("stocks.csv.enc", **access(self.data_info))


@DataParser.register_dataset(
    label="micro.synthetic",
    summary="Synthetic trading day, generated [market='random walk', seed=0, any setting] or stored [password]",
    category="Economics",
    ref_site=ORDER_BOOK_CARD,
    enrich_data="https://github.com/gtherin/bulkhours/blob/main/bulkhours/data/synthetic.py",
    columns_info=ORDER_BOOK_CARD,
)
def get_synthetic_order_book(self):
    info = self.data_info
    market, seed = info.get("market", "random walk"), int(info.get("seed", 0))
    if "password" in info:
        name = f"synthetic/market={market.replace(' ', '_')}/seed={seed:04d}.parquet.enc"
        return get_encrypted_file(name, **access(info))
    return synthetic.day(market, seed, **{k: v for k, v in info.items() if k in SYNTHETIC_SETTINGS})


@DataParser.register_dataset(
    label="micro.markets",
    summary="Settings of the nine synthetic markets",
    category="Economics",
    ref_site=ORDER_BOOK_CARD,
    enrich_data="https://github.com/gtherin/bulkhours/blob/main/bulkhours/data/synthetic.py",
)
def get_synthetic_markets(self):
    import pandas as pd

    return pd.DataFrame({name: vars(market) for name, market in synthetic.MARKETS.items()}).T
