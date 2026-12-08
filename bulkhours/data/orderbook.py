import os
import urllib.request

from .safe_loader import secure_load

ORDER_BOOK_REPO = "https://huggingface.co/datasets/guydegnol/psc-market-making/resolve/main"
ORDER_BOOK_CACHE = os.path.expanduser("~/.cache/bulkhours/psc-market-making")


def get_encrypted_file(name, password, refresh=False):
    local = os.path.join(ORDER_BOOK_CACHE, name)
    if refresh or not os.path.exists(local):
        os.makedirs(os.path.dirname(local), exist_ok=True)
        request = urllib.request.Request(f"{ORDER_BOOK_REPO}/{urllib.request.quote(name)}")
        if token := os.environ.get("HF_TOKEN"):
            request.add_header("Authorization", f"Bearer {token}")
        with urllib.request.urlopen(request) as response, open(local + ".part", "wb") as partial:
            partial.write(response.read())
        os.replace(local + ".part", local)
    return secure_load(local, password)


def get_order_book(stock, day, password, part="core", refresh=False):
    return get_encrypted_file(f"{part}/stock={stock}/day={day:04d}.parquet.enc", password, refresh)


def get_order_book_manifest(password, refresh=False):
    return get_encrypted_file("manifest.csv.enc", password, refresh)


def get_order_book_stocks(password, refresh=False):
    return get_encrypted_file("stocks.csv.enc", password, refresh)
