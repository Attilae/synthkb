from synthkb.api import create_app
from synthkb.claude import claude_from_env

app = create_app(claude_from_env)
