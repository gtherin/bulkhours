import io
import json
import urllib.error
from argparse import Namespace

import pytest

from bulkhours.core import firebase, gateka, tools

SHEET = {"email": "bob@x.org", "course": "hpc", "classroom": "toy", "sheet": "71Kernel", "exercises": ["a", "b"], "locked": False, "teacher": False}


class Web:
    def __init__(self, *answers):
        self.answers, self.asked = list(answers), []

    def __call__(self, request, timeout):
        self.asked.append((request.get_method(), request.full_url[len(gateka.URL):], json.loads(request.data) if request.data else None))
        answer = self.answers.pop(0)
        if isinstance(answer, int):
            raise urllib.error.HTTPError(request.full_url, answer, "", {}, io.BytesIO(b"<html>"))
        if isinstance(answer, tuple):
            raise urllib.error.HTTPError(request.full_url, answer[0], "", {}, io.BytesIO(json.dumps({"refused": answer[1]}).encode()))
        if isinstance(answer, Exception):
            raise answer
        return io.BytesIO(json.dumps(answer).encode())


@pytest.fixture
def start(monkeypatch, tmp_path):
    monkeypatch.setattr(tools, "safe", lambda ext=False: str(tmp_path / "safe"))
    monkeypatch.setattr(gateka.time, "sleep", lambda _: None)

    def go(*answers, first=None, **sheet):
        web = Web(first or {**SHEET, **sheet}, *answers)
        monkeypatch.setattr(gateka.urllib.request, "urlopen", web)
        return web, firebase.init_database({"pass": "bk_x", "database": "old", "language": "en"})
    yield go
    gateka.Session.current = None


def start_refused(start):
    start(first=(401, "pass"))


def cell(**more):
    return Namespace(**{"cell_id": "a", "subject": "hpc", "virtual_room": "toy", "notebook_id": "71Kernel", "user": "bob@x.org",
                        "language": "en", "help": False, **more})


def test_the_pass_fills_the_config(start):
    _, cfg = start(locked=True)
    assert (cfg["email"], cfg["subject"], cfg["virtual_room"], cfg["notebook_id"]) == ("bob@x.org", "hpc", "toy", "71Kernel")
    assert cfg["71Kernel"]["is_locked"] == ";toy;" and cfg["exercices"] == "a;b" and not tools.is_admin(cfg)


def test_a_teacher_is_an_admin_with_the_classroom(start):
    _, cfg = start(teacher=True, people=["bob@x.org", "zoe@x.org"])
    assert tools.is_admin(cfg) and "zoe@x.org" in cfg["global"]["toy"]


def test_a_retry_keeps_the_same_request(start, capsys):
    web, _ = start({"answer": None, "correction": None}, {"answer": None, "correction": None}, OSError(), 502, {"update_time": "t"})
    assert firebase.send_answer_to_corrector(cell(), user="bob@x.org", answer="1", main_execution="1", atype="bkcode") is not False
    posts = [body for method, _, body in web.asked if method == "POST"]
    assert len(posts) == 3 and len({body["request"] for body in posts}) == 1 and posts[0]["fields"]["answer"] == "1"
    assert "submited" in capsys.readouterr().out


@pytest.mark.parametrize("answer, said", [((422, "empty"), "run the cell"), ((409, "locked"), "anymore"), ((409, "published"), "published"), ((404, "unknown-exercise"), "does not exist"),
                                          (413, "does not answer")])
def test_a_refusal_is_said_and_nothing_else(start, capsys, answer, said):
    start({"answer": None, "correction": None}, {"answer": None, "correction": None}, answer)
    assert firebase.send_answer_to_corrector(cell(), user="bob@x.org", answer="1") is False
    out = capsys.readouterr().out
    assert said in out and "submited" not in out


def test_an_unreachable_server_is_said(start, capsys):
    start(OSError(), OSError(), OSError())
    firebase.send_answer_to_corrector(cell(), user="bob@x.org", answer="1")
    assert "does not answer" in capsys.readouterr().out


def test_another_place_is_refused(start):
    start()
    with pytest.raises(gateka.Refused, match="classroom"):
        firebase.get_solution_from_corrector("a", cinfo=cell(virtual_room="other"))


def test_a_refused_pass_never_falls_back(start):
    with pytest.raises(gateka.Refused):
        start_refused(start)
    with pytest.raises(gateka.Refused, match="no longer valid"):
        firebase.get_solution_from_corrector("a", cinfo=cell())


def test_the_pass_is_not_kept_in_the_config(start):
    _, cfg = start()
    assert "pass" not in cfg and "bk_x" not in open(tools.safe()).read()


ROOMS = {"toy": ["zoe@x.org"], "new": ["bob@x.org"]}


def test_people_are_not_changed_from_a_notebook(start, capsys):
    web, cfg = start(teacher=True, classrooms=ROOMS)
    firebase.save_config("global", cfg)
    assert "bulkhours.fr" in capsys.readouterr().out and len(web.asked) == 1


def test_a_teacher_switches_classroom_with_one_pass(start):
    web, cfg = start({"zoe@x.org": {"answer": "1"}}, {"cleared": 1}, teacher=True, classrooms=ROOMS)
    assert cfg["global"]["virtual_rooms"] == "toy;new" and "bob@x.org" in cfg["global"]["new"]
    firebase.get_collection("a", cinfo=cell(virtual_room="new")).stream()
    assert firebase.get_collection("a", cinfo=cell()).clear_grades() == 1
    assert [asked[:2] for asked in web.asked[1:]] == [("GET", "/exercises/a/answers?classroom=new"), ("DELETE", "/exercises/a/grades")]


def test_a_lock_changed_in_the_dashboard_is_sent(start):
    web, cfg = start({}, {}, teacher=True, classrooms=ROOMS, locked_in=["new"])
    assert cfg["71Kernel"]["is_locked"] == ";new;"
    cfg["71Kernel"]["is_locked"] = ";toy;"
    firebase.save_config("71Kernel", cfg)
    assert [asked[:2] for asked in web.asked[1:]] == [("PUT", "/sheet/lock?classroom=toy"), ("DELETE", "/sheet/lock?classroom=new")]


def test_the_summary_reads_and_writes_its_notes(start):
    web, _ = start({"zoe@x.org": 12}, {"kept": 1}, teacher=True, classrooms=ROOMS)
    assert firebase.get_document(question_id="hpc_new_72Two_info", user="grades").get().to_dict() == {"zoe@x.org": 12}
    firebase.get_document(question="info", user="grades", cinfo=cell()).set({"zoe@x.org": 12, "bob@x.org": float("nan")})
    assert web.asked[1][1] == "/notes/grades?sheet=72Two&classroom=new" and web.asked[2] == ("PUT", "/notes/grades?sheet=71Kernel&classroom=toy", {"zoe@x.org": 12})


def test_without_a_pass_the_old_way_is_used(monkeypatch):
    gateka.Session.current = "left over"
    monkeypatch.setattr("bulkhours.core.installer.get_tokens", lambda *a, **k: {})
    assert firebase.init_database({"database": "x::y"}) is None and gateka.Session.current is None


def opened(monkeypatch, tmp_path, answer):
    import bulkhours
    from bulkhours.core import installer, logins

    asked = []
    monkeypatch.setattr(tools, "safe", lambda ext=False: str(tmp_path / "safe"))
    monkeypatch.setattr(gateka.urllib.request, "urlopen", Web(answer))
    monkeypatch.setattr(installer, "install_dependencies", lambda packages, *_: asked.append(packages))
    monkeypatch.setattr(logins.contexts, "generate_empty_context", lambda _: None)
    for name in ("BULK_PACKAGES_STATUS", "IPADDRESS", "BULK_ROOT_DIR", "BULK_GLOBAL_STATUS"):
        monkeypatch.setenv(name, "")
        monkeypatch.delenv(name)
    assert bulkhours.open("bk_x") is None
    return asked


def test_a_notebook_opens_with_its_token_alone(monkeypatch, tmp_path):
    assert opened(monkeypatch, tmp_path, {**SHEET, "packages": "numpy", "link": "https://x"}) == ["numpy"]
    assert gateka.Session.current.sheet["email"] == "bob@x.org" and tools.get_config()["notebook_id"] == "71Kernel"
    gateka.Session.current = None


@pytest.mark.parametrize("reason, said", [("cancelled", "coupé"), ("expired", "terminée"), ("pass", "plus valable")])
def test_a_closed_token_says_why(monkeypatch, tmp_path, capsys, reason, said):
    opened(monkeypatch, tmp_path, (403, reason))
    assert said in capsys.readouterr().out
    gateka.Session.current = None
