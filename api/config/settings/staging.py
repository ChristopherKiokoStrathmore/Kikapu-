from .base import env
from .production import *

SENTRY_ENVIRONMENT = env("SENTRY_ENVIRONMENT", "staging")
