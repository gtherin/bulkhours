import functools
import json
import os
import time
import urllib.error
import urllib.request
import uuid
from urllib.parse import quote

from .tools import REF_USER

URL = "https://bulkhours.fr/api/notebooks"
ATTEMPTS, PAUSE, TIMEOUT = 3, 2, 30
WHY = {
    "pass": ("L'accès de ce notebook n'est plus valable: rouvrez-le depuis bulkhours.fr",
             "This notebook's access is no longer valid: open it again from bulkhours.fr"),
    "not-yours": ("Vous n'êtes plus inscrit dans cette classe: contactez le professeur",
                  "You are no longer enrolled in this classroom: contact the teacher"),
    "locked": ("Les réponses ne peuvent plus être soumises pour ce notebook",
               "The answers can not be submitted anymore for this notebook"),
    "published": ("La réponse ne peut être soumise: la solution a déjà été publiée",
                  "The answer can not be submitted: the solution has already been published"),
    "unknown-exercise": ("Cet exercice n'existe pas dans ce notebook", "This exercise does not exist in this notebook"),
    "too-large": ("La réponse est trop longue", "The answer is too long"),
    "too-fast": ("Trop d'envois: attendez une minute", "Too many submissions: wait a minute"),
    "empty": ("La réponse est vide", "The answer is empty"),
    "teacher-only": ("Réservé au professeur", "For the teacher only"),
    "other-place": ("Ce notebook n'ouvre que sa propre classe", "This notebook only opens its own classroom"),
    "not-here": ("Cette action se fait sur bulkhours.fr", "This action is done on bulkhours.fr"),
    "unreachable": ("bulkhours.fr ne répond pas: réessayez dans un instant", "bulkhours.fr does not answer: try again in a moment"),
}


class Refused(Exception):
    def __init__(self, reason):
        self.reason = reason
        super().__init__(" / ".join(WHY.get(reason, (reason,))))

    def message(self, language="fr"):
        return WHY.get(self.reason, (self.reason, self.reason))[0 if language == "fr" else 1]


def told(function):
    @functools.wraps(function)
    def run(cinfo, *args, **kwargs):
        try:
            return function(cinfo, *args, **kwargs)
        except Refused as refused:
            print(f"⚠️\x1b[31m\x1b[1m{refused.message(getattr(cinfo, 'language', None) or 'fr')}\x1b[m")
    return run


def reason_of(error):
    try:
        return json.loads(error.read())["refused"]
    except (ValueError, KeyError, TypeError):
        return "unreachable"


class Session:
    current = None

    def __init__(self, token):
        self.token, self.refused = token, None
        try:
            self.sheet = self.call("GET", "/sheet")
        except Refused as refused:
            self.refused = refused
            return
        self.place = "_".join(self.sheet[k] for k in ("course", "classroom", "sheet")) + "_"

    def call(self, method, path, body=None):
        data = None if method in ("GET", "DELETE") else json.dumps(body or {}).encode()
        headers = {"Authorization": f"Bearer {self.token}", "Content-Type": "application/json", "User-Agent": "bulkhours"}
        for attempt in range(ATTEMPTS):
            if attempt:
                time.sleep(PAUSE * attempt)
            try:
                request = urllib.request.Request(URL + path, data=data, method=method, headers=headers)
                with urllib.request.urlopen(request, timeout=TIMEOUT) as answer:
                    return json.loads(answer.read())
            except urllib.error.HTTPError as error:
                if error.code < 500:
                    raise Refused(reason_of(error)) from None
            except OSError:
                pass
        raise Refused("unreachable")

    def collection(self, question_id):
        if self.refused:
            raise self.refused
        return Collection(self, question_id)

    def settings(self):
        people = self.sheet.get("people", [self.sheet["email"]])
        room = self.sheet["classroom"]
        return {
            "global": {"admins": self.sheet["email"] if self.sheet["teacher"] else "-", "chatgpt": False, "norm20": True,
                       "language": "fr", "restricted": False, "virtual_rooms": room, room: ";".join([*people, REF_USER])},
            self.sheet["sheet"]: {"exercices": ";".join(self.sheet["exercises"]),
                                  "is_locked": f";{room}" if self.sheet["locked"] else ""},
        }


class Document:
    def __init__(self, collection, user, data=None):
        self.collection, self.user, self.data = collection, user, data

    @property
    def id(self):
        return self.user

    def get(self):
        return self

    def to_dict(self):
        return self.data if self.data is not None else self.collection.read(self.user)

    def set(self, data):
        self.collection.write(self.user, data)

    update = set

    def delete(self):
        self.collection.delete(self.user)


class Collection:
    def __init__(self, session, question_id):
        self.session, self.question_id = session, question_id
        self.me = session.sheet["email"]
        self.is_info = question_id == session.sheet["course"].replace("/", "_") + "_info"
        self.is_log = question_id.endswith("_log")

    @property
    def path(self):
        if not self.question_id.startswith(self.session.place):
            raise Refused("other-place")
        return "/exercises/" + quote(self.question_id[len(self.session.place):], safe="")

    def document(self, user):
        return Document(self, user)

    def stream(self):
        return [Document(self, user, data) for user, data in self.session.call("GET", self.path + "/answers").items()]

    def read(self, user):
        if self.is_info:
            return self.session.settings().get(user)
        if user in (self.me, REF_USER):
            return self.session.call("GET", self.path)["answer" if user == self.me else "correction"]
        return self.session.call("GET", self.path + "/answers").get(user)

    def write(self, user, data):
        if self.is_log:  # the server writes it with the answer
            return
        if self.is_info:
            raise Refused("not-here")
        if user == REF_USER:
            fields = {k: v for k, v in data.items() if isinstance(v, str)}
            self.session.call("PUT", self.path + "/correction", {"fields": fields, "visible": data.get("visible", True)})
        elif graders := [k[6:] for k in data if k in ("grade_man", "grade_ana", "grade_bot")]:
            self.grade(user, data, graders)
        elif user == self.me:
            self.session.call("POST", self.path + "/answer", {
                "request": uuid.uuid4().hex, "fields": {k: v for k, v in data.items() if isinstance(v, str)},
                "ip": os.environ.get("IPADDRESS", ""), "host": os.environ.get("HOSTNAME", "")})
        else:
            raise Refused("not-here")

    def grade(self, user, data, graders):
        for g in graders:
            self.session.call("POST", self.path + "/grade", {"grader": g, "email": user, "score": float(data[f"grade_{g}"]),
                                                             "comment": str(data.get(f"grade_{g}_comment", ""))})

    def delete(self, user):
        if self.is_log:
            return
        if user != REF_USER:
            raise Refused("not-here")
        self.session.call("DELETE", self.path + "/correction")
