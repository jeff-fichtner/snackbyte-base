"""The environment baked into this copy of the server.

In the source it is the local identity. ``build.py`` writes this module afresh into the build it
makes, holding the entry of environments.json that APP_ENV_NAME names.
"""

from api.environment import Environment

ENVIRONMENT = Environment(name="local", is_public_face=False, noindex=True)
