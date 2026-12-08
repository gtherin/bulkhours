import http.server
import threading
import urllib.parse

import pandas as pd
import pytest

import bulkhours
from bulkhours.data import orderbook
from bulkhours.data.safe_loader import secure_save

PASSWORD, TOKEN = "the dataset password", "d1.1.psc-market-making.1814399999.0123456789abcdef0123456789abcdef"


class KeyService(http.server.BaseHTTPRequestHandler):
    calls = 0

    def do_POST(self):
        KeyService.calls += 1
        sent = urllib.parse.parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode())
        granted = sent.get("token") == [TOKEN]
        self.send_response(200 if granted else 403)
        if granted:
            self.send_header("X-Token-Until", "2027-06-30")
        self.end_headers()
        self.wfile.write((PASSWORD if granted else "This token was disabled. Contact your tutor.").encode() + b"\n")

    def log_message(self, *args):
        pass


@pytest.fixture
def lake(tmp_path, monkeypatch):
    (tmp_path / "repo").mkdir()
    secure_save(pd.DataFrame({"stock": ["Y"], "day": [291]}), str(tmp_path / "repo/manifest.csv.enc"), PASSWORD)
    server = http.server.HTTPServer(("127.0.0.1", 0), KeyService)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(orderbook, "ORDER_BOOK_REPO", (tmp_path / "repo").as_uri())
    monkeypatch.setattr(orderbook, "ORDER_BOOK_CACHE", str(tmp_path / "cache"))
    monkeypatch.setattr(orderbook, "KEY_SERVICE", f"http://127.0.0.1:{server.server_port}/")
    monkeypatch.setattr(orderbook, "PASSWORDS", {})
    monkeypatch.setattr(orderbook, "SESSION", {})
    secure_save(pd.DataFrame({"t_us": [1, 2]}), str(tmp_path / "repo/seed=0000.parquet.enc"), PASSWORD)
    (tmp_path / "repo/synthetic/market=random_walk").mkdir(parents=True)
    (tmp_path / "repo/seed=0000.parquet.enc").rename(tmp_path / "repo/synthetic/market=random_walk/seed=0000.parquet.enc")
    KeyService.calls = 0
    yield
    server.shutdown()


def test_a_token_reads_the_encrypted_data(lake):
    manifest = bulkhours.get_data("micro.manifest", token=TOKEN, credit=False)
    assert manifest.to_dict("records") == [{"stock": "Y", "day": 291}]


def test_the_password_still_reads_it(lake):
    assert len(bulkhours.get_data("micro.manifest", password=PASSWORD, credit=False)) == 1
    assert KeyService.calls == 0


def test_the_key_is_asked_once_per_session(lake):
    for _ in range(3):
        bulkhours.get_data("micro.manifest", token=TOKEN, credit=False)
    assert KeyService.calls == 1


def test_a_refused_token_says_why_and_does_not_show_the_token(lake):
    with pytest.raises(PermissionError) as refusal:
        bulkhours.get_data("micro.manifest", token="d1.2.psc-market-making.1.bad", credit=False)
    assert "disabled" in str(refusal.value) and "d1.2" not in str(refusal.value)


def test_neither_token_nor_password_is_said_plainly(lake):
    with pytest.raises(PermissionError, match="init_session"):
        bulkhours.get_data("micro.manifest", credit=False)


def test_init_session_once_then_every_read_needs_nothing(lake, capsys):
    bulkhours.init_session(TOKEN)
    assert "2027-06-30" in capsys.readouterr().out
    assert len(bulkhours.get_data("micro.manifest", credit=False)) == 1
    assert bulkhours.get_data("micro.synthetic", market="random walk", stored=True, credit=False).t_us.tolist() == [1, 2]
    assert KeyService.calls == 1


def test_init_session_refuses_at_once_and_leaves_no_token_behind(lake):
    with pytest.raises(PermissionError, match="disabled"):
        bulkhours.init_session("d1.2.psc-market-making.1.bad")
    with pytest.raises(PermissionError, match="init_session"):
        bulkhours.get_data("micro.manifest", credit=False)


def test_a_session_token_does_not_turn_generated_days_into_stored_ones(lake):
    bulkhours.init_session(TOKEN)
    generated = bulkhours.get_data("micro.synthetic", market="random walk", seed=1, credit=False)
    assert len(generated) > 1000


def test_a_session_opened_with_the_password_never_asks_the_server(lake):
    bulkhours.init_session(PASSWORD)
    assert len(bulkhours.get_data("micro.manifest", credit=False)) == 1
    assert KeyService.calls == 0
