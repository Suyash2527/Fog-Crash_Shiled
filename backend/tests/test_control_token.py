from functions.control import app as control


def _event(token):
    return {"requestContext": {"http": {"method": "POST"}}, "rawPath": "/nope", "headers": {"x-demo-token": token}}


def test_clean_token_drops_spaces_quotes_and_backticks():
    assert control.clean_token("  `abc123`\n") == "abc123"
    assert control.clean_token('"abc123"') == "abc123"
    assert control.clean_token(None) == ""


def test_handler_accepts_a_pasted_token_with_backticks(monkeypatch):
    monkeypatch.setenv("DEMO_TOKEN", "abc123")
    monkeypatch.setattr(control, "clients", lambda: {})
    assert control.handler(_event(" `abc123` "))["statusCode"] == 404  # past auth, unknown route
    assert control.handler(_event("abc124"))["statusCode"] == 401
    monkeypatch.setenv("DEMO_TOKEN", "")
    assert control.handler(_event(""))["statusCode"] == 401
