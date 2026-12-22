import time

import jwt

from synthkb.auth import AUDIENCE

SECRET = "s" * 32


def auth(role="user", sub="user_1", secret=SECRET, **claims) -> dict[str, str]:
    payload = {
        "sub": sub,
        "role": role,
        "aud": AUDIENCE,
        "exp": time.time() + 60,
        **claims,
    }
    payload = {key: value for key, value in payload.items() if value is not None}
    return {"Authorization": f"Bearer {jwt.encode(payload, secret, 'HS256')}"}
