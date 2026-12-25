import ipywidgets
import pytest

from bulkhours.core import buttons


def crashes(widget, output):
    raise RuntimeError("lost")


@pytest.mark.parametrize("sends, last", [(lambda w, o: True, "Réponse envoyée"), (lambda w, o: None, "Réponse envoyée"),
                                         (lambda w, o: False, "✖ Erreur"), (crashes, "✖ Erreur")])
def test_the_button_says_sent_only_when_it_was(monkeypatch, sends, last):
    monkeypatch.setattr(buttons.time, "sleep", lambda _: None)
    button = buttons.get_buttons_list("a", language="fr", user="t@x.org")["s"]
    seen = []
    button.b.observe(lambda change: seen.append(change["new"]), "description")
    buttons.update_button(button.b, button, ipywidgets.Output(), None, sends)
    said = {text for text in ("Réponse envoyée", "✖ Erreur") if any(text in label for label in seen)}
    assert said == {last} and button.b.description == "Envoyer au correcteur" and button.is_on
