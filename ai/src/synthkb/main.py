import logging

from synthkb import tracing
from synthkb.api import create_app
from synthkb.openrouter import openrouter_from_env

logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s")
# One line for each tool that an assistant used, without what it asked.
logging.getLogger("synthkb.assistants").setLevel(logging.INFO)
tracing.start_from_env("api")

# A 150-page manual took the default model up to 21 seconds.
app = create_app(openrouter_from_env, timeout=90)
