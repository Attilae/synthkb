from synthkb import tracing
from synthkb.api import create_app
from synthkb.openrouter import openrouter_from_env

tracing.start_from_env("api")

# A 150-page manual took the default model up to 21 seconds.
app = create_app(openrouter_from_env, timeout=90)
